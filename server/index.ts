/**
 * Founding — local build.
 *
 * Hono routes over Bun + SQLite (data/app.db): auth, profile, the ranked people
 * list, draft composition, sending through SMTP with a test-inbox guardrail,
 * tracking (open pixel, click redirect, unsubscribe) and CSV import/export.
 *
 * The hosted Worker implements the same routes and shapes; keep the two in
 * step whenever a response changes.
 */
import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  db,
  getProfile,
  getSettings,
  logEvent,
  saveProfile,
  saveSettings,
  type Profile,
  type Settings,
  type User,
  type Campaign,
  DEFAULT_TEMPLATE,
  DEFAULT_FOLLOWUP,
  getCampaign,
  latestCampaign,
  createCampaign,
} from "./db.ts";
import {
  hashPassword,
  verifyPassword,
  createSession,
  sessionCookie,
  clearCookie,
  userFromCookie,
  userCount,
} from "./auth.ts";
import { parseCsv, mapLeads } from "./csv.ts";
import { seedDatabase } from "./seed.ts";
import { rankAll, scorePerson, type PersonRow, type StartupRow } from "./match.ts";
import { buildDraft, checkEmail, aiLine, buildContext, groundLine, renderTemplate } from "./compose.ts";
import { emailCandidates, verifyEmail, EMAIL_COST_MODEL } from "./emailfind.ts";
import { discoverDomain, matchFoundToPeople, type DiscoveryReport } from "../shared/discover.ts";
import { sendMail, pixel } from "./mailer.ts";
import { parseCv, extractTextFromUpload } from "./extract.ts";

const seeded = seedDatabase();
const DATASET_META = JSON.parse(readFileSync(new URL("../data/startups.json", import.meta.url), "utf8")).meta;
console.log(`[founding] dataset ${seeded.version}: ${seeded.startups} startups, ${seeded.people} founders`);

type AppEnv = { Variables: { user: User } };

const app = new Hono<AppEnv>();

/* ------------------------------------------------------------- utilities */

const startupMap = () =>
  new Map(
    (db.query("SELECT * FROM startups").all() as StartupRow[]).map((s) => [s.id, s]),
  );

const safeSettings = (s: Settings) => ({
  ...s,
  smtp: { ...s.smtp, pass: s.smtp.pass ? "••••••••" : "" },
  hasPass: Boolean(s.smtp.pass),
});

function mergeSettings(incoming: Partial<Settings>, current: Settings): Settings {
  const next: Settings = {
    ...current,
    ...incoming,
    guardrails: { ...current.guardrails, ...(incoming.guardrails ?? {}) },
    smtp: { ...current.smtp, ...(incoming.smtp ?? {}) },
    ai: { ...current.ai, ...(incoming.ai ?? {}) },
    template: incoming.template === undefined ? current.template : incoming.template,
  };
  if (next.smtp.pass === "••••••••") next.smtp.pass = current.smtp.pass;
  return next;
}

function requireProfile(): Profile {
  const p = getProfile();
  if (!p) throw new Error("No profile yet. Add your background first.");
  return p;
}

function personWithStartup(id: string) {
  const person = db.query("SELECT * FROM people WHERE id = ?").get(id) as PersonRow | null;
  if (!person) return null;
  const startup = db.query("SELECT * FROM startups WHERE id = ?").get(person.startup_id) as StartupRow | null;
  if (!startup) return null;
  return { person, startup };
}

function personCard(person: PersonRow, startup: StartupRow, profile: Profile) {
  const { score, reasons } = scorePerson(profile, person, startup);
  const draft = db.query("SELECT id, status FROM drafts WHERE person_id = ? ORDER BY created_at DESC LIMIT 1").get(
    person.id,
  ) as { id: string; status: string } | null;
  const contact = db
    .query("SELECT id, status, sent_at FROM contacts WHERE person_id = ? ORDER BY sent_at DESC LIMIT 1")
    .get(person.id) as { id: string; status: string; sent_at: string } | null;
  return {
    id: person.id,
    name: person.name,
    role: person.role,
    email: person.email,
    emailStatus: person.email_status,
    emailSourceUrl: person.email_source_url ?? null,
    emailVia: person.email_via ?? null,
    source: person.source ?? "dataset",
    score,
    reasons,
    // What we can actually say about this person: their current role, the
    // company facts around it, and — when the company's own page introduces
    // them — that sentence and the URL it came from. Nothing is composed.
    background: {
      mention: person.mention ?? "",
      mentionUrl: person.mention_url ?? "",
      source: startup.source_url
        ? {
            url: startup.source_url,
            title: startup.source_title,
            status: startup.source_status,
            fetchedAt: startup.source_fetched_at,
          }
        : null,
    },
    startup: {
      id: startup.id,
      name: startup.name,
      domain: startup.domain,
      city: startup.city,
      sector: startup.sector,
      stage: startup.stage,
      size: startup.size,
      founded: startup.founded,
      hiring: Boolean(startup.hiring),
      tags: JSON.parse(startup.tags || "[]"),
      about: startup.about,
      hook: startup.hook,
    },
    draft,
    contact,
  };
}

/** Contacts that are due a follow-up: sent, no reply, no follow-up yet, template ready. */
function dueFollowups() {
  return db
    .query(
      `SELECT c.id AS contact_id, c.sent_at, c.intended_to, p.name AS person_name,
              COALESCE(p.email, c.intended_to) AS person_email,
              s.name AS startup_name, camp.name AS campaign_name, camp.followup_days,
              CAST(julianday('now') - julianday(c.sent_at) AS INTEGER) AS days_since
       FROM contacts c
       JOIN people p ON p.id = c.person_id
       JOIN startups s ON s.id = p.startup_id
       JOIN campaigns camp ON camp.id = c.campaign_id
       WHERE c.step = 0
         AND c.status IN ('sent', 'opened', 'clicked')
         AND camp.followup_days > 0
         AND camp.followup_body IS NOT NULL
         AND COALESCE(p.email, c.intended_to) IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM contacts c2 WHERE c2.person_id = c.person_id AND c2.step > 0)
         AND NOT EXISTS (SELECT 1 FROM contacts c3 WHERE c3.person_id = c.person_id AND c3.status = 'replied')
         AND NOT EXISTS (SELECT 1 FROM suppression sp WHERE sp.email IN (p.email, c.intended_to))
         AND julianday('now') - julianday(c.sent_at) >= camp.followup_days
       ORDER BY c.sent_at ASC`,
    )
    .all() as {
    contact_id: string;
    sent_at: string;
    intended_to: string;
    person_name: string;
    person_email: string | null;
    startup_name: string;
    campaign_name: string;
    followup_days: number;
    days_since: number;
  }[];
}

/* ------------------------------------------------------------------ routes */

/* Accounts: any number per install, one shared workspace, behind a session cookie. */

app.get("/api/auth/status", (c) => {
  const user = userFromCookie(c.req.header("cookie"));
  return c.json({ hasUsers: userCount() > 0, user });
});

app.post("/api/auth/register", async (c) => {
  const body = (await c.req.json()) as { name?: string; email?: string; password?: string };
  const name = (body.name ?? "").trim();
  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  if (!name) return c.json({ error: "Name is required" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "A valid email is required" }, 400);
  if (password.length < 8) return c.json({ error: "Use at least 8 characters for the password" }, 400);
  const taken = db.query("SELECT id FROM users WHERE email = ?").get(email) as { id: string } | null;
  if (taken) return c.json({ error: "That email already has an account. Sign in instead." }, 409);

  const total = userCount();
  const { hash, salt } = hashPassword(password);
  const id = randomUUID();
  db.query("INSERT INTO users (id, name, email, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    id,
    name,
    email,
    hash,
    salt,
    new Date().toISOString(),
  );

  /* Only the first account on an install takes over the seeded sample profile;
     accounts created later must not rename the profile everyone shares. */
  const profile = getProfile();
  if (total === 0 && profile && (!profile.name || profile.name === "Poorna")) {
    saveProfile({ ...profile, name, email });
  }

  const { token, expires } = createSession(id);
  c.header("Set-Cookie", sessionCookie(token, expires));
  logEvent("account", `${name} created an account`);
  return c.json({ user: { id, name, email, created_at: new Date().toISOString() } });
});

/* The signed-out screen offers a sample login. A workspace that already has an
   account gets that sample account on first use, so the shortcut never points at
   a user that does not exist on this install. */
const SAMPLE_ACCOUNT = { name: "Poorna", email: "poorna@example.com", password: "password123" };

type Account = { id: string; name: string; email: string; pass_hash: string; salt: string; created_at: string };

app.post("/api/auth/login", async (c) => {
  const body = (await c.req.json()) as { email?: string; password?: string };
  const email = (body.email ?? "").trim().toLowerCase();
  let row = db.query("SELECT * FROM users WHERE email = ?").get(email) as Account | null;

  if (
    !row &&
    email === SAMPLE_ACCOUNT.email &&
    (body.password ?? "") === SAMPLE_ACCOUNT.password &&
    userCount() > 0
  ) {
    const { hash, salt } = hashPassword(SAMPLE_ACCOUNT.password);
    db.query("INSERT INTO users (id, name, email, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      randomUUID(),
      SAMPLE_ACCOUNT.name,
      email,
      hash,
      salt,
      new Date().toISOString(),
    );
    logEvent("account", "Sample account created for the demo sign-in");
    row = db.query("SELECT * FROM users WHERE email = ?").get(email) as Account;
  }

  if (!row || !verifyPassword(body.password ?? "", row.salt, row.pass_hash)) {
    return c.json({ error: "Email or password is wrong" }, 401);
  }
  const { token, expires } = createSession(row.id);
  c.header("Set-Cookie", sessionCookie(token, expires));
  return c.json({ user: { id: row.id, name: row.name, email: row.email, created_at: row.created_at } });
});

app.post("/api/auth/logout", (c) => {
  const token = (c.req.header("cookie") ?? "").split(";").map((p) => p.trim()).find((p) => p.startsWith("founding_session="))?.split("=")[1];
  if (token) db.query("DELETE FROM sessions WHERE token = ?").run(token);
  c.header("Set-Cookie", clearCookie());
  return c.json({ ok: true });
});

/* Everything else under /api needs a session. */
app.use("/api/*", async (c, next) => {
  if (c.req.path.startsWith("/api/auth/")) return next();
  const user = userFromCookie(c.req.header("cookie"));
  if (!user) return c.json({ error: "Sign in to continue", authRequired: true }, 401);
  c.set("user", user);
  return next();
});

app.get("/api/bootstrap", (c) => {
  const profile = getProfile();
  const settings = getSettings();
  const startups = db.query("SELECT COUNT(*) AS n FROM startups").get() as { n: number };
  const founders = db.query("SELECT COUNT(*) AS n FROM people").get() as { n: number };
  const drafts = db.query("SELECT COUNT(*) AS n FROM drafts WHERE status = 'draft'").get() as { n: number };
  const sent = db.query("SELECT COUNT(*) AS n FROM contacts").get() as { n: number };

  const meta = DATASET_META;

  return c.json({
    user: c.get("user"),
    profile,
    settings: safeSettings(settings),
    campaign: latestCampaign(),
    campaigns: db.query("SELECT * FROM campaigns ORDER BY created_at DESC").all() as Campaign[],
    taxonomy: {
      sectors: (db.query("SELECT DISTINCT sector FROM startups ORDER BY sector").all() as { sector: string }[]).map(
        (r) => r.sector,
      ),
      cities: (db.query("SELECT DISTINCT city FROM startups ORDER BY city").all() as { city: string }[]).map(
        (r) => r.city,
      ),
      stages: (
        db.query("SELECT DISTINCT stage FROM startups ORDER BY stage").all() as { stage: string }[]
      ).map((r) => r.stage),
    },
    dataset: {
      startups: startups.n,
      founders: founders.n,
      version: meta.version,
      notes: meta.caveats,
      sourcing: meta.sourcing,
    },
    counts: { drafts: drafts.n, sent: sent.n },
  });
});

app.post("/api/profile", async (c) => {
  const body = (await c.req.json()) as Partial<Profile>;
  const current = getProfile();
  const next = { ...(current ?? {}), ...body, sample: false } as Profile;

  // Keep list fields well formed.
  for (const key of ["skills", "interests", "languages", "sectors", "cities", "stages"] as const) {
    next[key] = Array.isArray(next[key]) ? next[key].map((s) => String(s).trim()).filter(Boolean) : [];
  }
  next.education = Array.isArray(next.education) ? next.education : [];
  next.experience = Array.isArray(next.experience) ? next.experience : [];
  const links = next.links ?? { linkedin: "", github: "", portfolio: "" };
  next.links = {
    linkedin: links.linkedin ?? "",
    github: links.github ?? "",
    portfolio: links.portfolio ?? "",
  };

  saveProfile(next);

  // Keep the sender identity in step with the profile until it is set by hand.
  const settings = getSettings();
  if (!settings.senderName) {
    saveSettings({ ...settings, senderName: next.name, senderEmail: settings.senderEmail || next.email });
  }
  logEvent("profile", `Updated profile: ${next.name}`);
  return c.json({ profile: next });
});

app.post("/api/profile/parse", async (c) => {
  const contentType = c.req.header("content-type") ?? "";
  let text = "";
  let filename = "pasted.txt";

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.formData();
    const file = form.get("file");
    if (file && typeof file !== "string") {
      filename = file.name || filename;
      text = await extractTextFromUpload(filename, new Uint8Array(await file.arrayBuffer()));
    } else {
      text = String(form.get("text") ?? "");
    }
  } else {
    const body = (await c.req.json()) as { text?: string };
    text = body.text ?? "";
  }

  if (!text.trim()) {
    return c.json({ error: "Nothing to read. Upload a PDF/DOCX or paste the text." }, 400);
  }

  const { profile, notes } = parseCv(text);
  return c.json({ filename, chars: text.length, extracted: profile, notes });
});

app.get("/api/people", (c) => {
  const profile = requireProfile();
  const q = (c.req.query("q") ?? "").toLowerCase();
  const sector = c.req.query("sector");
  const city = c.req.query("city");
  const stage = c.req.query("stage");
  const hiring = c.req.query("hiring");
  const minScore = Number(c.req.query("minScore") ?? "0");

  const people = db.query("SELECT * FROM people").all() as PersonRow[];
  const startups = startupMap();
  let ranked = rankAll(profile, people, startups);

  ranked = ranked.filter(({ person, startup, score }) => {
    if (score < minScore) return false;
    if (sector && startup.sector !== sector) return false;
    if (city && startup.city !== city) return false;
    if (stage && startup.stage !== stage) return false;
    if (hiring === "1" && !startup.hiring) return false;
    if (q) {
      const hay = `${person.name} ${person.role} ${startup.name} ${startup.city} ${startup.sector}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return c.json({
    total: ranked.length,
    people: ranked.map(({ person, startup }) => personCard(person, startup, profile)),
  });
});

app.get("/api/people/:id", (c) => {
  const profile = requireProfile();
  const found = personWithStartup(c.req.param("id"));
  if (!found) return c.json({ error: "Not found" }, 404);
  const { person, startup } = found;
  const card = personCard(person, startup, profile);
  const drafts = db.query("SELECT * FROM drafts WHERE person_id = ? ORDER BY created_at DESC").all(person.id);
  const contacts = db.query("SELECT * FROM contacts WHERE person_id = ? ORDER BY sent_at DESC").all(person.id);
  // Whatever the last Discover pass read for this company, so the drawer can
  // show found addresses next to the pattern guesses without re-fetching.
  const cached = startup.discovery ? (JSON.parse(startup.discovery) as DiscoveryReport) : null;

  return c.json({
    ...card,
    drafts,
    contacts,
    candidates: emailCandidates(person.name, startup.domain),
    found: cached?.found ?? [],
    discovery: cached
      ? {
          checkedAt: cached.checkedAt,
          pages: cached.pages.length,
          pagesOk: cached.pages.filter((p) => p.status >= 200 && p.status < 300).length,
          github: cached.github,
        }
      : null,
    reasonDetail: card.reasons,
    groundLine: groundLine(profile, person, startup, card.reasons),
  });
});

/**
 * The free Discover pass for one founder: read their company's own contact,
 * about, team, privacy and press pages plus security.txt, and the author field
 * of public GitHub commits when the site links an org. Every address keeps the
 * URL it came from. A name match fills a blank email; it never overwrites one
 * the user already picked.
 */
app.post("/api/people/:id/discover", async (c) => {
  const found = personWithStartup(c.req.param("id"));
  if (!found) return c.json({ error: "Not found" }, 404);
  const { person, startup } = found;
  const team = db.query("SELECT id, name FROM people WHERE startup_id = ?").all(startup.id) as {
    id: string;
    name: string;
  }[];

  const report = await discoverDomain(startup.domain, { people: team, founded: startup.founded });
  db.query("UPDATE startups SET discovery = ?, discovery_at = ? WHERE id = ?").run(
    JSON.stringify(report),
    report.checkedAt,
    startup.id,
  );

  const match = matchFoundToPeople(report.found, team).find((m) => m.personId === person.id) ?? null;
  let saved: string | null = null;
  if (match && !person.email) {
    saved = match.hit.address;
    db.query(
      "UPDATE people SET email = ?, email_status = 'found', email_pattern = ?, email_source_url = ?, email_via = ?, email_checked_at = ? WHERE id = ?",
    ).run(match.hit.address, match.confidence, match.hit.sourceUrl, match.hit.via, report.checkedAt, person.id);
  }

  return c.json({
    found: report.found,
    pages: report.pages,
    github: report.github,
    checkedAt: report.checkedAt,
    match: match ? { address: match.hit.address, sourceUrl: match.hit.sourceUrl, via: match.hit.via, confidence: match.confidence, saved: Boolean(saved) } : null,
  });
});

app.post("/api/people/:id/email", async (c) => {
  const body = (await c.req.json()) as { email: string; status?: string; pattern?: string; sourceUrl?: string };
  const email = (body.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return c.json({ error: "Not a valid email" }, 400);
  db.query(
    "UPDATE people SET email = ?, email_status = ?, email_pattern = ?, email_source_url = COALESCE(?, email_source_url), email_checked_at = ? WHERE id = ?",
  ).run(
    email,
    body.status ?? "unknown",
    body.pattern ?? "manual",
    body.sourceUrl ?? null,
    new Date().toISOString(),
    c.req.param("id"),
  );
  return c.json({ ok: true, email });
});

app.post("/api/verify", async (c) => {
  const body = (await c.req.json()) as { address: string; smtp?: boolean };
  if (!body.address) return c.json({ error: "address required" }, 400);
  const result = await verifyEmail(body.address, { smtp: Boolean(body.smtp) });
  return c.json({ ...result, costModel: EMAIL_COST_MODEL });
});

app.get("/api/cost-model", (c) => c.json({ rows: EMAIL_COST_MODEL }));

/* Campaigns: a named template (and one follow-up) that drafts belong to. */

app.get("/api/campaigns", (c) => {
  return c.json({
    campaigns: db.query("SELECT * FROM campaigns ORDER BY created_at DESC").all() as Campaign[],
    active: latestCampaign(),
  });
});

app.post("/api/campaigns", async (c) => {
  const body = (await c.req.json()) as { name?: string; subject?: string; body?: string };
  const name = (body.name ?? "").trim() || `Outreach ${new Date().toLocaleDateString("en-IN")}`;
  const campaign = createCampaign(name, body.subject ?? null, body.body ?? null);
  logEvent("campaign", `Created campaign “${campaign.name}”`);
  return c.json({ campaign });
});

app.patch("/api/campaigns/:id", async (c) => {
  const existing = getCampaign(c.req.param("id"));
  if (!existing) return c.json({ error: "Campaign not found" }, 404);
  const body = (await c.req.json()) as Partial<Campaign>;
  const next = { ...existing, ...body, id: existing.id };
  db.query(
    `UPDATE campaigns SET name = ?, subject = ?, body = ?, followup_days = ?, followup_subject = ?, followup_body = ? WHERE id = ?`,
  ).run(
    next.name,
    next.subject ?? null,
    next.body ?? null,
    Number(next.followup_days) || 0,
    next.followup_subject ?? DEFAULT_FOLLOWUP.subject,
    next.followup_body ?? DEFAULT_FOLLOWUP.body,
    existing.id,
  );
  return c.json({ campaign: getCampaign(existing.id) });
});

/* Import your own leads — the pool is the dataset plus whatever you bring. */

app.get("/api/leads/template.csv", () => {
  const csv = [
    "name,email,company,role,domain,city,sector",
    "Aarav Sharma,aarav@example.com,Northwind Labs,Founder & CEO,northwindlabs.in,Bengaluru,AI/ML",
    "Diya Iyer,diya@example.com,Paper Plane,Co-founder,paperplane.co,Mumbai,SaaS",
  ].join("\n");
  return new Response(csv, {
    headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="leads-template.csv"' },
  });
});

app.post("/api/leads/import", async (c) => {
  const contentType = c.req.header("content-type") ?? "";
  let text = "";
  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.formData();
    const file = form.get("file");
    if (file && typeof file !== "string") text = await file.text();
    else text = String(form.get("csv") ?? "");
  } else {
    text = ((await c.req.json()) as { csv?: string }).csv ?? "";
  }
  if (!text.trim()) return c.json({ error: "Paste a CSV or choose a file first." }, 400);

  const rows = parseCsv(text);
  if (rows.length < 2) return c.json({ error: "Need a header row and at least one lead." }, 400);
  const { leads, unmapped } = mapLeads(rows);
  if (!leads.length) return c.json({ error: "No rows with a name or email were found." }, 400);

  const slug = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 48);
  const existing = db.query("SELECT * FROM startups").all() as { id: string; name: string; domain: string }[];
  const byName = new Map(existing.map((s) => [s.name.toLowerCase(), s.id]));
  const byDomain = new Map(existing.filter((s) => s.domain).map((s) => [s.domain.toLowerCase(), s.id]));

  let added = 0;
  let updated = 0;
  const problems: string[] = [];

  for (const lead of leads) {
    const domain = (lead.domain || lead.email.split("@")[1] || "")
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/\/.*$/, "")
      .trim();

    let startupId = byName.get(lead.company.toLowerCase()) ?? (domain ? byDomain.get(domain) : undefined);

    if (!startupId) {
      startupId = `csv:${slug(lead.company || domain || lead.name)}`;
      db.query(
        `INSERT INTO startups (id, name, domain, city, sector, stage, founded, size, hiring, tags, about, hook)
         VALUES (?, ?, ?, ?, ?, 'Imported', 0, 'Unknown', 0, '[]', ?, '')
         ON CONFLICT(id) DO NOTHING`,
      ).run(
        startupId,
        lead.company || domain || "Unknown company",
        domain,
        lead.city || "",
        lead.sector || "Imported",
        "Imported from your CSV.",
      );
      byName.set((lead.company || domain || lead.name).toLowerCase(), startupId);
      if (domain) byDomain.set(domain, startupId);
    }

    const personId = `csv:${slug(lead.name)}:${slug(lead.company || domain || "lead")}`;
    const exists = db.query("SELECT id FROM people WHERE id = ?").get(personId);
    db.query(
      `INSERT INTO people (id, startup_id, name, role, email, email_status, source)
       VALUES (?, ?, ?, ?, ?, ?, 'csv')
       ON CONFLICT(id) DO UPDATE SET
         startup_id = excluded.startup_id,
         name = excluded.name,
         role = COALESCE(NULLIF(excluded.role, ''), people.role),
         email = COALESCE(NULLIF(excluded.email, ''), people.email),
         source = 'csv'`,
    ).run(
      personId,
      startupId,
      lead.name,
      lead.role || "",
      lead.email,
      lead.email ? "imported" : "unknown",
    );
    if (exists) updated++;
    else added++;
  }

  logEvent("import", `Imported ${added} leads from CSV (${updated} updated)`);
  return c.json({ added, updated, total: leads.length, unmapped, problems });
});

app.post("/api/drafts", async (c) => {
  const profile = requireProfile();
  const baseSettings = getSettings();
  const body = (await c.req.json()) as { personIds: string[]; useAI?: boolean; campaignId?: string };
  const campaign =
    (body.campaignId ? getCampaign(body.campaignId) : null) ??
    latestCampaign() ??
    createCampaign(`Outreach ${new Date().toLocaleDateString("en-IN")}`);

  const template =
    campaign.subject || campaign.body
      ? { subject: campaign.subject ?? DEFAULT_TEMPLATE.subject, body: campaign.body ?? DEFAULT_TEMPLATE.body }
      : baseSettings.template;
  const settings: Settings = { ...baseSettings, template: template ?? null };
  const created: string[] = [];
  const skipped: string[] = [];

  for (const id of body.personIds ?? []) {
    const found = personWithStartup(id);
    if (!found) {
      skipped.push(id);
      continue;
    }
    // One email per founder: reuse whatever draft already exists for them,
    // sent or not, instead of stacking another copy on every click.
    const existing = db
      .query("SELECT id FROM drafts WHERE person_id = ? ORDER BY created_at DESC")
      .get(id) as { id: string } | null;
    if (existing) {
      created.push(existing.id);
      continue;
    }
    const { score, reasons } = scorePerson(profile, found.person, found.startup);
    // Your own imported leads are always draftable; dataset founders need a real reason.
    if (score === 0 && found.person.source !== "csv") {
      skipped.push(id);
      continue;
    }

    const grounded = groundLine(profile, found.person, found.startup, reasons);
    let connection = grounded.text;
    let source = "rules";
    if (body.useAI) {
      const ai = await aiLine(settings, profile, found.person, found.startup, grounded);
      if (ai) {
        connection = ai.text;
        source = `ai:${ai.model}`;
      }
    }

    const draft = buildDraft(profile, found.person, found.startup, reasons, settings, connection);
    const draftId = randomUUID();
    db.query(
      `INSERT INTO drafts (id, person_id, subject, body, connection_line, grounding, source, status, created_at, updated_at, campaign_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
    ).run(
      draftId,
      found.person.id,
      draft.subject,
      draft.body,
      draft.connection,
      JSON.stringify([...grounded.used, ...(source.startsWith("ai") ? ["ai-authored opener"] : [])]),
      source,
      new Date().toISOString(),
      new Date().toISOString(),
      campaign.id,
    );
    created.push(draftId);
  }

  logEvent("drafts", `Drafted ${created.length} email${created.length === 1 ? "" : "s"}`);
  return c.json({ created, skipped });
});

app.get("/api/drafts", (c) => {
  const profile = requireProfile();
  const settings = getSettings();
  const status = c.req.query("status");
  const rows = (
    status
      ? db.query("SELECT * FROM drafts WHERE status = ? ORDER BY created_at DESC").all(status)
      : db.query("SELECT * FROM drafts ORDER BY created_at DESC").all()
  ) as {
    id: string;
    person_id: string;
    subject: string;
    body: string;
    connection_line: string;
    grounding: string;
    source: string;
    status: string;
    created_at: string;
    campaign_id: string | null;
  }[];

  const out = rows
    .map((d) => {
      const found = personWithStartup(d.person_id);
      if (!found) return null;
      const { score, reasons } = scorePerson(profile, found.person, found.startup);
      return {
        ...d,
        campaign: d.campaign_id ? (getCampaign(d.campaign_id)?.name ?? null) : null,
        grounding: JSON.parse(d.grounding || "[]"),
        person: { id: found.person.id, name: found.person.name, role: found.person.role, email: found.person.email },
        startup: { ...found.startup, tags: JSON.parse(found.startup.tags || "[]") },
        score,
        reasons,
        checks: checkEmail(d.subject, d.body, settings),
      };
    })
    .filter(Boolean);

  return c.json({ drafts: out });
});

app.patch("/api/drafts/:id", async (c) => {
  const body = (await c.req.json()) as { subject?: string; body?: string; status?: string };
  const existing = db.query("SELECT * FROM drafts WHERE id = ?").get(c.req.param("id")) as Record<string, any> | null;
  if (!existing) return c.json({ error: "Not found" }, 404);
  db.query("UPDATE drafts SET subject = ?, body = ?, status = ?, updated_at = ? WHERE id = ?").run(
    body.subject ?? existing.subject,
    body.body ?? existing.body,
    body.status ?? existing.status,
    new Date().toISOString(),
    c.req.param("id"),
  );
  return c.json({ ok: true });
});

app.delete("/api/drafts/:id", (c) => {
  db.query("DELETE FROM drafts WHERE id = ?").run(c.req.param("id"));
  return c.json({ ok: true });
});

app.post("/api/drafts/:id/regenerate", async (c) => {
  const profile = requireProfile();
  const baseSettings = getSettings();
  const draft = db.query("SELECT * FROM drafts WHERE id = ?").get(c.req.param("id")) as
    | { id: string; person_id: string; campaign_id?: string | null }
    | null;
  const campaign = draft?.campaign_id ? getCampaign(draft.campaign_id) : null;
  const settings: Settings = campaign?.subject || campaign?.body
    ? {
        ...baseSettings,
        template: {
          subject: campaign?.subject ?? DEFAULT_TEMPLATE.subject,
          body: campaign?.body ?? DEFAULT_TEMPLATE.body,
        },
      }
    : baseSettings;
  if (!draft) return c.json({ error: "Not found" }, 404);
  const found = personWithStartup(draft.person_id);
  if (!found) return c.json({ error: "Person missing" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { useAI?: boolean };
  const { reasons } = scorePerson(profile, found.person, found.startup);
  const grounded = groundLine(profile, found.person, found.startup, reasons);
  let connection = grounded.text;
  let source = "rules";
  let aiFailed = false;

  if (body.useAI !== false) {
    const ai = await aiLine(settings, profile, found.person, found.startup, grounded);
    if (ai) {
      connection = ai.text;
      source = `ai:${ai.model}`;
    } else aiFailed = true;
  }

  const rebuilt = buildDraft(profile, found.person, found.startup, reasons, settings, connection);
  db.query(
    "UPDATE drafts SET body = ?, subject = ?, connection_line = ?, grounding = ?, source = ?, updated_at = ? WHERE id = ?",
  ).run(
    rebuilt.body,
    rebuilt.subject,
    connection,
    JSON.stringify(grounded.used),
    source,
    new Date().toISOString(),
    draft.id,
  );
  return c.json({ ok: true, connection, source, aiFailed, grounding: grounded.used });
});

app.post("/api/drafts/preview", async (c) => {
  requireProfile();
  const settings = getSettings();
  const body = (await c.req.json()) as { subject?: string; body?: string };
  return c.json(checkEmail(body.subject ?? "", body.body ?? "", settings));
});

app.post("/api/send", async (c) => {
  const settings = getSettings();
  requireProfile();
  const body = (await c.req.json()) as { draftIds: string[]; to?: string };
  const results: { draftId: string; ok: boolean; detail: string; transport?: string }[] = [];

  for (const draftId of body.draftIds ?? []) {
    const draft = db.query("SELECT * FROM drafts WHERE id = ?").get(draftId) as Record<string, any> | null;
    if (!draft) {
      results.push({ draftId, ok: false, detail: "Draft not found" });
      continue;
    }
    const found = personWithStartup(draft.person_id);
    if (!found) {
      results.push({ draftId, ok: false, detail: "Person not found" });
      continue;
    }

    const intendedTo = body.to || found.person.email || emailCandidates(found.person.name, found.startup.domain)[0]?.address;
    if (!intendedTo) {
      results.push({ draftId, ok: false, detail: "No email address — pick a candidate first" });
      continue;
    }

    // Suppression is keyed on the address that would actually receive the mail,
    // not only on a stored founder address that may never have been picked.
    const suppressed = db
      .query("SELECT email FROM suppression WHERE email IN (?, ?)")
      .get(intendedTo, found.person.email ?? "") as { email: string } | null;
    if (suppressed) {
      results.push({ draftId, ok: false, detail: "Recipient unsubscribed" });
      continue;
    }

    const contactId = randomUUID();
    const token = randomUUID().replace(/-/g, "").slice(0, 20);

    try {
      const result = await sendMail({
        settings,
        contactId,
        token,
        intendedTo,
        subject: draft.subject,
        text: draft.body,
      });

      const now = new Date().toISOString();
      db.query(
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?, 0)`,
      ).run(
        contactId,
        found.person.id,
        draftId,
        result.intendedTo,
        result.actualTo,
        draft.subject,
        draft.body,
        result.transport,
        token,
        now,
        draft.campaign_id ?? null,
      );
      db.query("UPDATE drafts SET status = 'sent', updated_at = ? WHERE id = ?").run(now, draftId);
      logEvent("send", `${result.transport} → ${result.actualTo} (${found.person.name})`, contactId);
      results.push({ draftId, ok: true, detail: result.detail, transport: result.transport });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const now = new Date().toISOString();
      db.query(
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', 'none', ?, ?, ?, 0, ?)`,
      ).run(
        contactId,
        found.person.id,
        draftId,
        intendedTo,
        intendedTo,
        draft.subject,
        draft.body,
        token,
        now,
        draft.campaign_id ?? null,
        message,
      );
      logEvent("send_failed", `${found.person.name}: ${message}`, contactId);
      results.push({ draftId, ok: false, detail: message });
    }

    const delay = Number(settings.guardrails.delaySeconds) || 0;
    if (delay > 0) await new Promise((r) => setTimeout(r, Math.min(delay, 10) * 1000));
  }

  return c.json({ results });
});

app.get("/api/followups/due", (c) => c.json({ due: dueFollowups() }));

app.post("/api/followups/run", async (c) => {
  const settings = getSettings();
  const profile = requireProfile();
  const body = (await c.req.json()) as { ids?: string[] };
  const results: { id: string; ok: boolean; detail: string }[] = [];

  for (const id of body.ids ?? []) {
    const contact = db.query("SELECT * FROM contacts WHERE id = ?").get(id) as Record<string, any> | null;
    if (!contact) {
      results.push({ id, ok: false, detail: "Contact not found" });
      continue;
    }
    if (Number(contact.step) > 0) {
      results.push({ id, ok: false, detail: "A follow-up already went out" });
      continue;
    }
    const found = personWithStartup(contact.person_id);
    const campaign = contact.campaign_id ? getCampaign(contact.campaign_id) : latestCampaign();
    if (!found || !campaign?.followup_body) {
      results.push({ id, ok: false, detail: "No follow-up template on this campaign" });
      continue;
    }

    const replied = db
      .query("SELECT COUNT(*) AS n FROM contacts WHERE person_id = ? AND status = 'replied'")
      .get(contact.person_id) as { n: number };
    const already = db
      .query("SELECT COUNT(*) AS n FROM contacts WHERE person_id = ? AND step > 0")
      .get(contact.person_id) as { n: number };
    if (replied.n) {
      results.push({ id, ok: false, detail: `${found.person.name} already replied` });
      continue;
    }
    if (already.n) {
      results.push({ id, ok: false, detail: "Follow-up already sent" });
      continue;
    }

    const to = found.person.email || contact.intended_to;
    const suppressed = to
      ? (db.query("SELECT email FROM suppression WHERE email IN (?, ?)").get(to, contact.intended_to ?? "") as {
          email: string;
        } | null)
      : null;
    if (!to || suppressed) {
      results.push({ id, ok: false, detail: "No usable address, or they unsubscribed" });
      continue;
    }

    const { reasons } = scorePerson(profile, found.person, found.startup);
    const ctx = buildContext(profile, found.person, found.startup, settings);
    ctx.connection = groundLine(profile, found.person, found.startup, reasons).text;
    const subject = renderTemplate(campaign.followup_subject || DEFAULT_FOLLOWUP.subject, ctx, found.person.id + "f");
    const text = renderTemplate(campaign.followup_body, ctx, found.person.id + "f");

    const newId = randomUUID();
    const token = randomUUID().replace(/-/g, "").slice(0, 20);
    try {
      const result = await sendMail({ settings, contactId: newId, token, intendedTo: to, subject, text });
      db.query(
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?, 1)`,
      ).run(
        newId,
        found.person.id,
        contact.draft_id,
        result.intendedTo,
        result.actualTo,
        subject,
        text,
        result.transport,
        token,
        new Date().toISOString(),
        campaign.id,
      );
      logEvent("followup", `Follow-up → ${result.actualTo} (${found.person.name})`, newId);
      results.push({ id, ok: true, detail: result.detail });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      db.query(
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', 'none', ?, ?, ?, 1, ?)`,
      ).run(
        randomUUID(),
        found.person.id,
        contact.draft_id,
        contact.intended_to,
        contact.intended_to,
        contact.subject,
        contact.body,
        randomUUID().replace(/-/g, "").slice(0, 20),
        new Date().toISOString(),
        contact.campaign_id,
        message,
      );
      logEvent("send_failed", `Follow-up to ${found.person.name}: ${message}`);
      results.push({ id, ok: false, detail: message });
    }
  }

  return c.json({ results });
});

app.get("/api/outreach", (c) => {
  const rows = db
    .query(
      `SELECT c.*, p.name AS person_name, p.role AS person_role, s.name AS startup_name, s.city AS startup_city, s.sector,
              camp.name AS campaign_name
       FROM contacts c
       JOIN people p ON p.id = c.person_id
       JOIN startups s ON s.id = p.startup_id
       LEFT JOIN campaigns camp ON camp.id = c.campaign_id
       ORDER BY c.sent_at DESC, c.step DESC`,
    )
    .all() as Record<string, any>[];

  const events = db.query("SELECT * FROM events WHERE contact_id IS NOT NULL ORDER BY at DESC LIMIT 200").all() as {
    contact_id: string;
    kind: string;
    detail: string;
    at: string;
  }[];

  return c.json({
    contacts: rows.map((r) => ({
      ...r,
      events: events.filter((e) => e.contact_id === r.id),
    })),
  });
});

app.post("/api/outreach/:id/mark", async (c) => {
  const body = (await c.req.json()) as { status: "replied" | "bounced" | "sent" };
  const id = c.req.param("id");
  const now = new Date().toISOString();
  const column = body.status === "replied" ? "replied_at" : body.status === "bounced" ? "bounced_at" : null;
  if (column) {
    db.query(`UPDATE contacts SET status = ?, ${column} = ? WHERE id = ?`).run(body.status, now, id);
  } else {
    db.query("UPDATE contacts SET status = ? WHERE id = ?").run(body.status, id);
  }
  logEvent(`marked_${body.status}`, `Contact ${id} marked ${body.status}`, id);
  return c.json({ ok: true });
});

app.get("/api/stats", (c) => {
  const count = (sql: string, ...params: (string | number)[]) =>
    (db.query(sql).get(...(params as any)) as { n: number }).n;

  const sent = count("SELECT COUNT(*) AS n FROM contacts WHERE status != 'failed'");
  const opened = count("SELECT COUNT(*) AS n FROM contacts WHERE opened_at IS NOT NULL");
  const clicked = count("SELECT COUNT(*) AS n FROM contacts WHERE clicked_at IS NOT NULL");
  const replied = count("SELECT COUNT(*) AS n FROM contacts WHERE status = 'replied'");
  const bounced = count("SELECT COUNT(*) AS n FROM contacts WHERE status = 'bounced'");
  const drafts = count("SELECT COUNT(*) AS n FROM drafts WHERE status = 'draft'");
  const failed = count("SELECT COUNT(*) AS n FROM contacts WHERE status = 'failed'");
  const due = dueFollowups().length;

  const activity = db
    .query(
      `SELECT e.*, p.name AS person_name, s.name AS startup_name
       FROM events e
       LEFT JOIN contacts c ON c.id = e.contact_id
       LEFT JOIN people p ON p.id = c.person_id
       LEFT JOIN startups s ON s.id = p.startup_id
       ORDER BY e.at DESC LIMIT 12`,
    )
    .all();

  return c.json({
    sent,
    opened,
    clicked,
    replied,
    bounced,
    drafts,
    failed,
    dueFollowups: due,
    openRate: sent ? Math.round((opened / sent) * 100) : 0,
    replyRate: sent ? Math.round((replied / sent) * 100) : 0,
    activity,
  });
});

app.patch("/api/settings", async (c) => {
  const body = (await c.req.json()) as Partial<Settings>;
  const next = mergeSettings(body, getSettings());
  saveSettings(next);
  return c.json({ settings: safeSettings(next) });
});

app.post("/api/settings/test-smtp", async (c) => {
  const settings = getSettings();
  if (!settings.smtp.host) return c.json({ ok: false, detail: "No SMTP host configured." });
  try {
    const nodemailer = (await import("nodemailer")).default;
    const transport = nodemailer.createTransport({
      host: settings.smtp.host,
      port: Number(settings.smtp.port) || 587,
      secure: Boolean(settings.smtp.secure),
      auth: settings.smtp.user ? { user: settings.smtp.user, pass: settings.smtp.pass } : undefined,
    });
    await transport.verify();
    return c.json({ ok: true, detail: "SMTP connection accepted." });
  } catch (err) {
    return c.json({ ok: false, detail: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/settings/test-ai", async (c) => {
  const settings = getSettings();
  const started = Date.now();
  try {
    const url =
      settings.ai.provider === "openai-compatible"
        ? `${settings.ai.baseUrl.replace(/\/$/, "")}/v1/chat/completions`
        : `${settings.ai.baseUrl.replace(/\/$/, "")}/api/chat`;
    const payload =
      settings.ai.provider === "openai-compatible"
        ? { model: settings.ai.model, messages: [{ role: "user", content: "Reply with the single word: ok" }] }
        : {
            model: settings.ai.model,
            stream: false,
            messages: [{ role: "user", content: "Reply with the single word: ok" }],
          };
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return c.json({ ok: false, detail: `Model endpoint returned ${res.status}` });
    const data = (await res.json()) as any;
    const text = data?.message?.content ?? data?.choices?.[0]?.message?.content ?? "";
    return c.json({
      ok: true,
      detail: `Reachable · ${settings.ai.model}`,
      latencyMs: Date.now() - started,
      sample: String(text).slice(0, 60),
    });
  } catch (err) {
    return c.json({
      ok: false,
      detail: `Could not reach ${settings.ai.baseUrl}. Start Ollama (ollama serve) or paste an OpenAI-compatible URL. Falling back to grounded templates.`,
    });
  }
});

app.post("/api/template/reset", (c) => {
  const settings = getSettings();
  saveSettings({ ...settings, template: null });
  return c.json({ template: DEFAULT_TEMPLATE });
});

app.get("/api/export.csv", () => {
  const rows = db
    .query(
      `SELECT p.name, p.role, s.name AS startup, s.city, p.email, c.status, c.sent_at, c.opened_at, c.replied_at
       FROM contacts c JOIN people p ON p.id = c.person_id JOIN startups s ON s.id = p.startup_id ORDER BY c.sent_at DESC`,
    )
    .all() as Record<string, string>[];
  const header = ["name", "role", "startup", "city", "email", "status", "sent_at", "opened_at", "replied_at"];
  const body = rows
    .map((r) => header.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");
  return new Response(`${header.join(",")}\n${body}`, {
    headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="outreach.csv"' },
  });
});

app.post("/api/reset", (c) => {
  db.exec("DELETE FROM events; DELETE FROM contacts; DELETE FROM drafts; DELETE FROM suppression;");
  logEvent("reset", "Cleared drafts, sends and events");
  return c.json({ ok: true });
});

/* ------------------------------------------------------------- tracking */

app.get("/t/o/:file", (c) => {
  const token = c.req.param("file").replace(/\.gif$/, "");
  const contact = db.query("SELECT id, opened_at FROM contacts WHERE token = ?").get(token) as
    | { id: string; opened_at: string | null }
    | null;
  if (contact && !contact.opened_at) {
    const now = new Date().toISOString();
    db.query("UPDATE contacts SET opened_at = ? WHERE id = ?").run(now, contact.id);
    logEvent("open", "Email opened (tracking pixel)", contact.id);
  }
  return pixel();
});

app.get("/t/c/:token", (c) => {
  const token = c.req.param("token");
  const target = c.req.query("u") ?? "http://127.0.0.1:3001";
  const contact = db.query("SELECT id, clicked_at FROM contacts WHERE token = ?").get(token) as
    | { id: string; clicked_at: string | null }
    | null;
  if (contact) {
    const now = new Date().toISOString();
    db.query("UPDATE contacts SET clicked_at = ? WHERE id = ?").run(now, contact.id);
    logEvent("click", `Clicked ${target}`, contact.id);
  }
  return c.redirect(target, 302);
});

const unsubscribePage = (token: string, message?: string) => `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Unsubscribe</title>
<style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#faf8f4;color:#1a1c20;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:420px;padding:36px;background:#fff;border:1px solid #e8e3d9;border-radius:16px}
button{background:#1c3b2e;color:#fff;border:0;border-radius:9px;padding:11px 18px;font-size:15px;cursor:pointer}
p{line-height:1.6;color:#4c5158}</style></head>
<body><main><h2 style="font-family:Georgia,serif;font-weight:400;margin:0 0 8px">Unsubscribe</h2>
<p>${message ?? "Stop receiving cold emails from this sender?"}</p>
<form method="POST" action="/api/unsubscribe/${token}"><button type="submit">Yes, remove me</button></form>
</main></body></html>`;

app.get("/u/:token", (c) => {
  return c.html(unsubscribePage(c.req.param("token")));
});

app.post("/api/unsubscribe/:token", (c) => {
  const token = c.req.param("token");
  const contact = db.query("SELECT id, intended_to FROM contacts WHERE token = ?").get(token) as
    | { id: string; intended_to: string }
    | null;
  if (contact) {
    db.query("INSERT OR REPLACE INTO suppression (email, reason, at) VALUES (?, 'unsubscribed', ?)").run(
      contact.intended_to,
      new Date().toISOString(),
    );
    db.query("UPDATE contacts SET status = 'unsubscribed' WHERE id = ?").run(contact.id);
    logEvent("unsubscribe", `${contact.intended_to} unsubscribed`, contact.id);
  }
  return c.html(unsubscribePage(token, "You have been removed. You will not get another email from this sender."));
});

/* ------------------------------------------------------------- static app */

const builtApp = existsSync("./dist/index.html");
if (process.env.NODE_ENV === "production" || builtApp) {
  app.get("*", async (c) => {
    const path = c.req.path === "/" ? "/index.html" : c.req.path;
    const file = Bun.file(`./dist${path}`);
    if (await file.exists()) return new Response(file);
    return new Response(Bun.file("./dist/index.html"));
  });
}

app.onError((err, c) => {
  console.error("[api]", err);
  return c.json({ error: err instanceof Error ? err.message : "Something went wrong" }, 500);
});

// FOUNDING_PORT, not PORT: some local runners export PORT for their own use.
const port = Number(process.env.FOUNDING_PORT ?? 3001);
const hostname = process.env.HOST ?? "127.0.0.1";
console.log(`[founding] api on http://${hostname}:${port}`);

export default { port, hostname, fetch: app.fetch, idleTimeout: 60 };
