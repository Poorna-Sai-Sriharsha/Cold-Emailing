/**
 * Founding — hosted build.
 *
 * This is the same product as `server/index.ts`, running on Cloudflare Workers
 * with D1 instead of Bun + SQLite. Every route, request body and response shape
 * is kept identical, so the React app in `src/` is byte-for-byte the same build.
 *
 * What differs, and only because the edge has no filesystem or raw sockets:
 *   · state lives in D1 (SQLite) instead of data/app.db
 *   · a send is captured to the `outbox` table (downloadable .eml) instead of
 *     being written to data/outbox/ — the hosted build has no SMTP transport
 *   · MX checks use DNS-over-HTTPS instead of node:dns
 */
import { Hono } from "hono";
import dataset from "../data/startups.json";
import { rankAll, scorePerson, type PersonRow, type StartupRow } from "../server/match.ts";
import { buildDraft, checkEmail, groundLine, aiLine, buildContext, renderTemplate } from "../server/compose.ts";
import { parseCsv, mapLeads } from "../server/csv.ts";
import { parseCv } from "../server/extract.ts";
import { emailCandidates, verifyEmail, EMAIL_COST_MODEL } from "./emailfind.ts";
import { discoverDomain, matchFoundToPeople, type DiscoveryReport } from "../shared/discover.ts";

/* ------------------------------------------------------------------ types */

type Bindings = { DB: D1Database; ASSETS: Fetcher };
type Env = { Bindings: Bindings; Variables: { user: User } };

export type User = { id: string; name: string; email: string; created_at: string };

export type Profile = {
  name: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  education: { school: string; degree: string; field: string; years: string }[];
  experience: { company: string; role: string; years: string; note: string }[];
  skills: string[];
  interests: string[];
  languages: string[];
  sectors: string[];
  cities: string[];
  stages: string[];
  looking_for: string;
  links: { linkedin: string; github: string; portfolio: string };
  tone: string;
  sample?: boolean;
};

export type Settings = {
  senderName: string;
  senderEmail: string;
  signature: string;
  appUrl: string;
  testInbox: string;
  guardrails: { redirectAll: boolean; dailyCap: number; delaySeconds: number };
  smtp: { host: string; port: number; secure: boolean; user: string; pass: string; fromName: string; fromEmail: string };
  ai: { enabled: boolean; provider: "ollama" | "openai-compatible"; baseUrl: string; model: string };
  template: { subject: string; body: string } | null;
};

export type Campaign = {
  id: string;
  name: string;
  subject: string | null;
  body: string | null;
  followup_days: number;
  followup_subject: string | null;
  followup_body: string | null;
  created_at: string;
};

const DEFAULT_TEMPLATE = {
  subject: "{{firstName}} — a question about {{startup}}",
  body: `Hi {{firstName}},

{{connection}}

I'm {{myName}}{{#if headline}}, {{headline}}{{/if}}. {{#if proof}}{{proof}} {{/if}}I'm trying to learn how teams like {{startup}} are actually run, and I'd rather ask you than guess.

Would you have 15 minutes in the next couple of weeks? I'll work around whatever your calendar looks like.

{{signature}}`,
};

const DEFAULT_FOLLOWUP = {
  subject: "Re: {{startup}} — following up once",
  body: `Hi {{firstName}},

Following up once in case my last note got buried. I'm not chasing a reply, but if you have one sentence on what {{startup}} looks for in an engineer right now, that would be worth more to me than a call.

{{signature}}`,
};

const DEFAULT_SETTINGS: Settings = {
  senderName: "",
  senderEmail: "",
  signature: "",
  appUrl: "",
  testInbox: "",
  guardrails: { redirectAll: true, dailyCap: 25, delaySeconds: 45 },
  smtp: { host: "", port: 587, secure: false, user: "", pass: "", fromName: "", fromEmail: "" },
  ai: { enabled: true, provider: "ollama", baseUrl: "http://127.0.0.1:11434", model: "qwen2.5:7b-instruct" },
  template: null,
};

const SAMPLE_PROFILE: Profile = {
  name: "Poorna",
  headline: "final-year CS student, Bengaluru",
  email: "poorna@example.com",
  phone: "",
  location: "Bengaluru",
  summary:
    "Final-year CS student at BMS College of Engineering. I build web apps (React, TypeScript, Python) and have shipped two side projects used by a few thousand students. Looking for a founding-engineer style role at an early-stage Indian startup.",
  education: [{ school: "BMS College of Engineering", degree: "B.E.", field: "Computer Science", years: "2022–2026" }],
  experience: [
    { company: "Zoho", role: "SDE Intern", years: "Summer 2025", note: "Internal tooling in TypeScript" },
    { company: "Freelance", role: "Full-stack developer", years: "2024–now", note: "Shipped 6 client web apps" },
  ],
  skills: ["TypeScript", "React", "Node.js", "Python", "Postgres", "Go"],
  interests: ["payments", "developer tools", "AI agents", "consumer apps"],
  languages: ["English", "Hindi", "Kannada"],
  sectors: ["Fintech", "DevTools", "AI/ML", "SaaS"],
  cities: ["Bengaluru"],
  stages: ["Seed / Series A", "Growth"],
  looking_for: "Founding engineer / full-stack intern",
  links: { linkedin: "https://linkedin.com/in/example", github: "https://github.com/example", portfolio: "https://example.dev" },
  tone: "warm, direct, no flattery",
  sample: true,
};

/* --------------------------------------------------------------- database */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS startups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, domain TEXT NOT NULL, city TEXT, sector TEXT,
  stage TEXT, founded INTEGER,   size TEXT, hiring INTEGER DEFAULT 0, tags TEXT DEFAULT '[]',
  about TEXT, hook TEXT, source_url TEXT, source_title TEXT, source_status INTEGER, source_fetched_at TEXT,
  discovery TEXT, discovery_at TEXT
);
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY, startup_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT, email TEXT,
  email_status TEXT DEFAULT 'unknown', email_pattern TEXT, email_checked_at TEXT,
  source TEXT DEFAULT 'dataset', mention TEXT, mention_url TEXT,
  email_source_url TEXT, email_via TEXT
);
CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT, body TEXT, followup_days INTEGER DEFAULT 0,
  followup_subject TEXT, followup_body TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  connection_line TEXT, grounding TEXT DEFAULT '[]', source TEXT DEFAULT 'rules', status TEXT DEFAULT 'draft',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, campaign_id TEXT
);
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL, draft_id TEXT, intended_to TEXT, actual_to TEXT,
  subject TEXT, body TEXT, status TEXT DEFAULT 'sent', transport TEXT DEFAULT 'captured', token TEXT NOT NULL,
  sent_at TEXT, opened_at TEXT, clicked_at TEXT, replied_at TEXT, bounced_at TEXT,
  campaign_id TEXT, step INTEGER DEFAULT 0, error TEXT
);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, contact_id TEXT, kind TEXT NOT NULL, detail TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS suppression (email TEXT PRIMARY KEY, reason TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, to_addr TEXT, subject TEXT, html TEXT, created_at TEXT NOT NULL);
`;

const clean = (params: unknown[]) =>
  params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p));

const row = async <T>(env: Bindings, sql: string, ...params: unknown[]) =>
  ((await env.DB.prepare(sql).bind(...clean(params)).first()) ?? null) as T | null;

const rows = async <T>(env: Bindings, sql: string, ...params: unknown[]) =>
  ((await env.DB.prepare(sql).bind(...clean(params)).all()).results ?? []) as T[];

const run = async (env: Bindings, sql: string, ...params: unknown[]) =>
  env.DB.prepare(sql).bind(...clean(params)).run();

let ready: Promise<void> | null = null;

function slug(s: string) {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

/** Create the schema once and load the curated dataset on first boot. */
async function ensureReady(env: Bindings) {
  if (!ready) {
    ready = (async () => {
      // D1's exec() splits on newlines, so multi-line CREATE TABLEs have to go
      // through prepare() one statement at a time.
      for (const statement of SCHEMA.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) {
        await env.DB.prepare(statement).run();
      }
      // CREATE TABLE IF NOT EXISTS leaves an existing table alone, so columns
      // added later are applied one at a time.
      for (const [table, column, ddl] of [
        ["people", "email_source_url", "TEXT"],
        ["people", "email_via", "TEXT"],
        ["startups", "discovery", "TEXT"],
        ["startups", "discovery_at", "TEXT"],
      ] as const) {
        const cols = await rows<{ name: string }>(env, `PRAGMA table_info(${table})`);
        if (!cols.some((x) => x.name === column)) await run(env, `ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
      }
      const version = String((dataset as any).meta?.version ?? "2026.12");
      const seeded = await row<{ value: string }>(env, "SELECT value FROM app_meta WHERE key = 'dataset_version'");
      if (seeded?.value === version) return;

      const statements: D1PreparedStatement[] = [];
      for (const s of (dataset as any).startups as {
        id: string; name: string; domain: string; city: string; sector: string; stage: string; founded: number;
        size: string; hiring: boolean; tags: string[]; about: string; hook: string;
        source?: { url: string; status: number; title: string; fetchedAt: string };
        discovery?: unknown;
        discoveryAt?: string;
        people: {
          name: string; role: string; mention?: string; mentionUrl?: string;
          email?: string; emailSource?: { url: string; via: string; at: string };
        }[];
      }[]) {
        statements.push(
          env.DB.prepare(
            `INSERT INTO startups (id, name, domain, city, sector, stage, founded, size, hiring, tags, about, hook,
                                   source_url, source_title, source_status, source_fetched_at, discovery, discovery_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name, domain = excluded.domain, city = excluded.city, sector = excluded.sector,
               stage = excluded.stage, founded = excluded.founded, size = excluded.size, hiring = excluded.hiring,
               tags = excluded.tags, about = excluded.about, hook = excluded.hook,
               source_url = excluded.source_url, source_title = excluded.source_title,
               source_status = excluded.source_status, source_fetched_at = excluded.source_fetched_at,
               discovery = COALESCE(excluded.discovery, startups.discovery),
               discovery_at = COALESCE(excluded.discovery_at, startups.discovery_at)`,
          ).bind(
            s.id, s.name, s.domain, s.city, s.sector, s.stage, s.founded, s.size, s.hiring ? 1 : 0,
            JSON.stringify(s.tags ?? []), s.about, s.hook,
            s.source?.url ?? null, s.source?.title ?? null, s.source?.status ?? null, s.source?.fetchedAt ?? null,
            s.discovery ? JSON.stringify(s.discovery) : null, s.discoveryAt ?? null,
          ),
        );
        for (const p of s.people) {
          statements.push(
            env.DB.prepare(
              `INSERT INTO people (id, startup_id, name, role, mention, mention_url, email, email_status, email_source_url, email_via)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET startup_id = excluded.startup_id, name = excluded.name,
                 role = excluded.role, mention = excluded.mention, mention_url = excluded.mention_url,
                 email = COALESCE(people.email, excluded.email),
                 email_status = CASE WHEN people.email IS NULL THEN excluded.email_status ELSE people.email_status END,
                 email_source_url = COALESCE(people.email_source_url, excluded.email_source_url),
                 email_via = COALESCE(people.email_via, excluded.email_via)`,
            ).bind(
              `${s.id}:${slug(p.name)}`, s.id, p.name, p.role, p.mention ?? null, p.mentionUrl ?? null,
              p.email ?? null, p.email ? "found" : "unknown", p.emailSource?.url ?? null, p.emailSource?.via ?? null,
            ),
          );
        }
      }

      for (let i = 0; i < statements.length; i += 40) {
        await env.DB.batch(statements.slice(i, i + 40));
      }

      const existingProfile = await row<{ data: string }>(env, "SELECT data FROM profile WHERE id = 1");
      if (!existingProfile) {
        await run(env, "INSERT INTO profile (id, data, updated_at) VALUES (1, ?, ?)", JSON.stringify(SAMPLE_PROFILE), new Date().toISOString());
      }
      const existingSettings = await row<{ data: string }>(env, "SELECT data FROM settings WHERE id = 1");
      if (!existingSettings) {
        await run(
          env,
          "INSERT INTO settings (id, data) VALUES (1, ?)",
          JSON.stringify({
            ...DEFAULT_SETTINGS,
            senderName: SAMPLE_PROFILE.name,
            senderEmail: SAMPLE_PROFILE.email,
            testInbox: SAMPLE_PROFILE.email,
            signature: `${SAMPLE_PROFILE.name}\n${SAMPLE_PROFILE.links.portfolio}`,
          }),
        );
      }
      await run(
        env,
        "INSERT INTO app_meta (key, value) VALUES ('dataset_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        version,
      );
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

async function getSettings(env: Bindings, origin: string): Promise<Settings> {
  const found = await row<{ data: string }>(env, "SELECT data FROM settings WHERE id = 1");
  const merged = { ...DEFAULT_SETTINGS, ...(found ? JSON.parse(found.data) : {}) } as Settings;
  const local = !merged.appUrl || /127\.0\.0\.1|localhost/.test(merged.appUrl);
  return { ...merged, appUrl: local ? origin : merged.appUrl };
}

async function saveSettings(env: Bindings, next: Settings) {
  await run(
    env,
    "INSERT INTO settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    JSON.stringify(next),
  );
}

async function getProfile(env: Bindings): Promise<Profile | null> {
  const found = await row<{ data: string }>(env, "SELECT data FROM profile WHERE id = 1");
  return found ? (JSON.parse(found.data) as Profile) : null;
}

async function saveProfile(env: Bindings, p: Profile) {
  await run(
    env,
    "INSERT INTO profile (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
    JSON.stringify(p),
    new Date().toISOString(),
  );
}

async function logEvent(env: Bindings, kind: string, detail: string, contactId: string | null = null) {
  await run(env, "INSERT INTO events (contact_id, kind, detail, at) VALUES (?, ?, ?, ?)", contactId, kind, detail, new Date().toISOString());
}

async function getCampaign(env: Bindings, id: string): Promise<Campaign | null> {
  return row<Campaign>(env, "SELECT * FROM campaigns WHERE id = ?", id);
}

async function latestCampaign(env: Bindings): Promise<Campaign | null> {
  return row<Campaign>(env, "SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 1");
}

async function createCampaign(env: Bindings, name: string, subject?: string | null, body?: string | null): Promise<Campaign> {
  const campaign: Campaign = {
    id: crypto.randomUUID(),
    name,
    subject: subject ?? null,
    body: body ?? null,
    followup_days: 3,
    followup_subject: DEFAULT_FOLLOWUP.subject,
    followup_body: DEFAULT_FOLLOWUP.body,
    created_at: new Date().toISOString(),
  };
  await run(
    env,
    `INSERT INTO campaigns (id, name, subject, body, followup_days, followup_subject, followup_body, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    campaign.id, campaign.name, campaign.subject, campaign.body, campaign.followup_days,
    campaign.followup_subject, campaign.followup_body, campaign.created_at,
  );
  return campaign;
}

/* ------------------------------------------------------------------- auth */

const COOKIE = "founding_session";
const DAYS = 30;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/.{1,2}/g) ?? []).map((b) => parseInt(b, 16)));

async function hashPassword(password: string, saltHex?: string) {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  // 100k is the platform ceiling for PBKDF2-SHA256 on Workers.
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256);
  return { hash: hex(bits), salt: [...salt].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

async function verifyPassword(password: string, salt: string, expected: string) {
  const { hash } = await hashPassword(password, salt);
  return hash === expected;
}

async function createSession(env: Bindings, userId: string) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const now = new Date();
  const expires = new Date(now.getTime() + DAYS * 24 * 60 * 60 * 1000);
  await run(env, "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", token, userId, now.toISOString(), expires.toISOString());
  return { token, expires };
}

// `Secure` on the deployed https origin; dropped for a plain-http localhost run
// so the same cookie works in `wrangler dev`.
const sessionCookie = (token: string, expires: Date, secure: boolean) =>
  `${COOKIE}=${token}; Path=/; HttpOnly;${secure ? " Secure;" : ""} SameSite=Lax; Expires=${expires.toUTCString()}`;

const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

function cookieFrom(header: string | null | undefined, name = COOKIE) {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

async function userFromCookie(env: Bindings, header: string | null | undefined): Promise<User | null> {
  const token = cookieFrom(header);
  if (!token) return null;
  const found = await row<User & { expires_at: string }>(
    env,
    `SELECT u.id, u.name, u.email, u.created_at, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
    token,
  );
  if (!found) return null;
  if (new Date(found.expires_at).getTime() < Date.now()) {
    await run(env, "DELETE FROM sessions WHERE token = ?", token);
    return null;
  }
  return { id: found.id, name: found.name, email: found.email, created_at: found.created_at };
}

/* ---------------------------------------------------------------- helpers */

const startupMap = async (env: Bindings) =>
  new Map((await rows<StartupRow>(env, "SELECT * FROM startups")).map((s) => [s.id, s]));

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

async function personWithStartup(env: Bindings, id: string) {
  const person = await row<PersonRow & { mention?: string | null; mention_url?: string | null }>(env, "SELECT * FROM people WHERE id = ?", id);
  if (!person) return null;
  const startup = await row<StartupRow & { source_url?: string | null; source_title?: string | null; source_status?: number | null; source_fetched_at?: string | null }>(
    env,
    "SELECT * FROM startups WHERE id = ?",
    person.startup_id,
  );
  if (!startup) return null;
  return { person, startup };
}

function personCard(person: any, startup: any, profile: Profile) {
  const { score, reasons } = scorePerson(profile, person, startup);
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
    background: {
      mention: person.mention ?? "",
      mentionUrl: person.mention_url ?? "",
      source: startup.source_url
        ? { url: startup.source_url, title: startup.source_title, status: startup.source_status, fetchedAt: startup.source_fetched_at }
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
  };
}

/** Contacts due a follow-up: sent, no reply, no follow-up yet, template ready. */
function dueFollowups(env: Bindings) {
  return rows<any>(
    env,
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
  );
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function mailHtml(text: string, opts: { pixelUrl?: string; unsubscribeUrl?: string }) {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  const footer = opts.unsubscribeUrl
    ? `<p style="margin:18px 0 0;font-size:12px;color:#8a8f98">You received this because I wrote to you directly. <a href="${opts.unsubscribeUrl}" style="color:#8a8f98">Unsubscribe</a></p>`
    : "";
  const pixel = opts.pixelUrl
    ? `<img src="${opts.pixelUrl}" width="1" height="1" alt="" style="display:block;border:0;outline:none;height:1px;width:1px">`
    : "";
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1c20;max-width:560px">${paragraphs}${footer}${pixel}</body></html>`;
}

const PIXEL_GIF = Uint8Array.from(
  atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
  (c) => c.charCodeAt(0),
);

async function extractText(name: string, bytes: Uint8Array): Promise<string> {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const { extractText: read, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await read(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join("\n") : text;
  }
  if (lower.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer: bytes as unknown as Buffer });
    return result.value;
  }
  return new TextDecoder().decode(bytes);
}

/* ------------------------------------------------------------------- app */

const app = new Hono<Env>();

app.use("*", async (c, next) => {
  await ensureReady(c.env);
  await next();
});

app.get("/api/auth/status", async (c) => {
  const user = await userFromCookie(c.env, c.req.header("cookie"));
  const count = await row<{ n: number }>(c.env, "SELECT COUNT(*) AS n FROM users");
  return c.json({ hasUsers: (count?.n ?? 0) > 0, user });
});

app.post("/api/auth/register", async (c) => {
  const body = (await c.req.json()) as { name?: string; email?: string; password?: string };
  const name = (body.name ?? "").trim();
  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  if (!name) return c.json({ error: "Name is required" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "A valid email is required" }, 400);
  if (password.length < 8) return c.json({ error: "Use at least 8 characters for the password" }, 400);
  const taken = await row<{ id: string }>(c.env, "SELECT id FROM users WHERE email = ?", email);
  if (taken) return c.json({ error: "That email already has an account. Sign in instead." }, 409);

  const total = (await row<{ n: number }>(c.env, "SELECT COUNT(*) AS n FROM users"))?.n ?? 0;
  const { hash, salt } = await hashPassword(password);
  const id = crypto.randomUUID();
  await run(
    c.env,
    "INSERT INTO users (id, name, email, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    id, name, email, hash, salt, new Date().toISOString(),
  );

  /* Only the first account on an install takes over the seeded sample profile;
     accounts created later must not rename the profile everyone shares. */
  const profile = await getProfile(c.env);
  if (total === 0 && profile && (!profile.name || profile.name === "Poorna")) {
    await saveProfile(c.env, { ...profile, name, email });
  }

  const { token, expires } = await createSession(c.env, id);
  c.header("Set-Cookie", sessionCookie(token, expires, new URL(c.req.url).protocol === "https:"));
  await logEvent(c.env, "account", `${name} created an account`);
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
  let found = await row<Account>(c.env, "SELECT * FROM users WHERE email = ?", email);

  if (!found && email === SAMPLE_ACCOUNT.email && (body.password ?? "") === SAMPLE_ACCOUNT.password) {
    const existing = await row<{ n: number }>(c.env, "SELECT COUNT(*) AS n FROM users");
    if ((existing?.n ?? 0) > 0) {
      const { hash, salt } = await hashPassword(SAMPLE_ACCOUNT.password);
      await run(
        c.env,
        "INSERT INTO users (id, name, email, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        crypto.randomUUID(),
        SAMPLE_ACCOUNT.name,
        email,
        hash,
        salt,
        new Date().toISOString(),
      );
      await logEvent(c.env, "account", "Sample account created for the demo sign-in");
      found = await row<Account>(c.env, "SELECT * FROM users WHERE email = ?", email);
    }
  }

  if (!found || !(await verifyPassword(body.password ?? "", found.salt, found.pass_hash))) {
    return c.json({ error: "Email or password is wrong" }, 401);
  }
  const { token, expires } = await createSession(c.env, found.id);
  c.header("Set-Cookie", sessionCookie(token, expires, new URL(c.req.url).protocol === "https:"));
  return c.json({ user: { id: found.id, name: found.name, email: found.email, created_at: found.created_at } });
});

app.post("/api/auth/logout", async (c) => {
  const token = cookieFrom(c.req.header("cookie"));
  if (token) await run(c.env, "DELETE FROM sessions WHERE token = ?", token);
  c.header("Set-Cookie", clearCookie());
  return c.json({ ok: true });
});

app.use("/api/*", async (c, next) => {
  if (c.req.path.startsWith("/api/auth/")) return next();
  const user = await userFromCookie(c.env, c.req.header("cookie"));
  if (!user) return c.json({ error: "Sign in to continue", authRequired: true }, 401);
  c.set("user", user);
  return next();
});

app.get("/api/bootstrap", async (c) => {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const profile = await getProfile(env);
  const settings = await getSettings(env, origin);
  const startups = await row<{ n: number }>(env, "SELECT COUNT(*) AS n FROM startups");
  const founders = await row<{ n: number }>(env, "SELECT COUNT(*) AS n FROM people");
  const drafts = await row<{ n: number }>(env, "SELECT COUNT(*) AS n FROM drafts WHERE status = 'draft'");
  const sent = await row<{ n: number }>(env, "SELECT COUNT(*) AS n FROM contacts");
  const meta = (dataset as any).meta ?? {};

  return c.json({
    user: c.get("user"),
    profile,
    settings: safeSettings(settings),
    campaign: await latestCampaign(env),
    campaigns: await rows<Campaign>(env, "SELECT * FROM campaigns ORDER BY created_at DESC"),
    taxonomy: {
      sectors: (await rows<{ sector: string }>(env, "SELECT DISTINCT sector FROM startups ORDER BY sector")).map((r) => r.sector),
      cities: (await rows<{ city: string }>(env, "SELECT DISTINCT city FROM startups ORDER BY city")).map((r) => r.city),
      stages: (await rows<{ stage: string }>(env, "SELECT DISTINCT stage FROM startups ORDER BY stage")).map((r) => r.stage),
    },
    dataset: {
      startups: startups?.n ?? 0,
      founders: founders?.n ?? 0,
      version: meta.version,
      notes: meta.caveats,
      sourcing: meta.sourcing,
    },
    counts: { drafts: drafts?.n ?? 0, sent: sent?.n ?? 0 },
  });
});

app.post("/api/profile", async (c) => {
  const env = c.env;
  const body = (await c.req.json()) as Partial<Profile>;
  const current = await getProfile(env);
  const next = { ...(current ?? {}), ...body, sample: false } as Profile;

  for (const key of ["skills", "interests", "languages", "sectors", "cities", "stages"] as const) {
    next[key] = Array.isArray(next[key]) ? next[key].map((s) => String(s).trim()).filter(Boolean) : [];
  }
  next.education = Array.isArray(next.education) ? next.education : [];
  next.experience = Array.isArray(next.experience) ? next.experience : [];
  const links = next.links ?? { linkedin: "", github: "", portfolio: "" };
  next.links = { linkedin: links.linkedin ?? "", github: links.github ?? "", portfolio: links.portfolio ?? "" };

  await saveProfile(env, next);

  const settings = await getSettings(env, new URL(c.req.url).origin);
  if (!settings.senderName) {
    await saveSettings(env, { ...settings, senderName: next.name, senderEmail: settings.senderEmail || next.email });
  }
  await logEvent(env, "profile", `Updated profile: ${next.name}`);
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
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        text = await extractText(filename, bytes);
      } catch {
        return c.json(
          { error: `Could not read ${filename}. Paste the text of the CV instead — the hosted build can read .txt and pasted text reliably.` },
          400,
        );
      }
    } else {
      text = String(form.get("text") ?? "");
    }
  } else {
    const body = (await c.req.json()) as { text?: string };
    text = body.text ?? "";
  }

  if (!text.trim()) return c.json({ error: "Nothing to read. Upload a PDF/DOCX or paste the text." }, 400);

  const { profile, notes } = parseCv(text);
  return c.json({ filename, chars: text.length, extracted: profile, notes });
});

app.get("/api/people", async (c) => {
  const env = c.env;
  const profile = await getProfile(env);
  if (!profile) return c.json({ error: "No profile yet. Add your background first." }, 400);

  const q = (c.req.query("q") ?? "").toLowerCase();
  const sector = c.req.query("sector");
  const city = c.req.query("city");
  const stage = c.req.query("stage");
  const hiring = c.req.query("hiring");
  const minScore = Number(c.req.query("minScore") ?? "0");

  const people = await rows<PersonRow>(env, "SELECT * FROM people");
  const startups = await startupMap(env);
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

  const enriched = new Map<string, any>(
    (await rows<any>(env, "SELECT id, mention, mention_url FROM people")).map((p) => [p.id, p]),
  );
  const sources = new Map<string, any>(
    (await rows<any>(env, "SELECT id, source_url, source_title, source_status, source_fetched_at FROM startups")).map((s) => [s.id, s]),
  );

  return c.json({
    total: ranked.length,
    people: ranked.map(({ person, startup }) => {
      const card = personCard({ ...person, ...(enriched.get(person.id) ?? {}) }, { ...startup, ...(sources.get(startup.id) ?? {}) }, profile);
      return card;
    }),
  });
});

app.get("/api/people/:id", async (c) => {
  const env = c.env;
  const profile = await getProfile(env);
  if (!profile) return c.json({ error: "No profile yet. Add your background first." }, 400);
  const found = await personWithStartup(env, c.req.param("id"));
  if (!found) return c.json({ error: "Not found" }, 404);
  const { person, startup } = found;
  const card = personCard(person, startup, profile);

  const drafts = await rows<any>(env, "SELECT * FROM drafts WHERE person_id = ? ORDER BY created_at DESC", person.id);
  const contacts = await rows<any>(env, "SELECT * FROM contacts WHERE person_id = ? ORDER BY sent_at DESC", person.id);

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
 * The free Discover pass for one founder. Workers can fetch pages fine; the
 * GitHub API is unauthenticated, so a rate limit is reported rather than hidden.
 * Every address keeps the URL it was read from, and a name match only fills a
 * blank email.
 */
app.post("/api/people/:id/discover", async (c) => {
  const env = c.env;
  const found = await personWithStartup(env, c.req.param("id"));
  if (!found) return c.json({ error: "Not found" }, 404);
  const { person, startup } = found;
  const team = await rows<{ id: string; name: string }>(env, "SELECT id, name FROM people WHERE startup_id = ?", startup.id);

  const report = await discoverDomain(startup.domain, { people: team, founded: startup.founded });
  await run(
    env,
    "UPDATE startups SET discovery = ?, discovery_at = ? WHERE id = ?",
    JSON.stringify(report), report.checkedAt, startup.id,
  );

  const match = matchFoundToPeople(report.found, team).find((m) => m.personId === person.id) ?? null;
  let saved: string | null = null;
  if (match && !person.email) {
    saved = match.hit.address;
    await run(
      env,
      "UPDATE people SET email = ?, email_status = 'found', email_pattern = ?, email_source_url = ?, email_via = ?, email_checked_at = ? WHERE id = ?",
      match.hit.address, match.confidence, match.hit.sourceUrl, match.hit.via, report.checkedAt, person.id,
    );
  }

  return c.json({
    found: report.found,
    pages: report.pages,
    github: report.github,
    checkedAt: report.checkedAt,
    match: match
      ? { address: match.hit.address, sourceUrl: match.hit.sourceUrl, via: match.hit.via, confidence: match.confidence, saved: Boolean(saved) }
      : null,
  });
});

app.post("/api/people/:id/email", async (c) => {
  const body = (await c.req.json()) as { email: string; status?: string; pattern?: string; sourceUrl?: string };
  const email = (body.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return c.json({ error: "Not a valid email" }, 400);
  await run(
    c.env,
    "UPDATE people SET email = ?, email_status = ?, email_pattern = ?, email_source_url = COALESCE(?, email_source_url), email_checked_at = ? WHERE id = ?",
    email, body.status ?? "unknown", body.pattern ?? "manual", body.sourceUrl ?? null, new Date().toISOString(), c.req.param("id"),
  );
  return c.json({ ok: true, email });
});

app.post("/api/verify", async (c) => {
  const body = (await c.req.json()) as { address: string; smtp?: boolean };
  if (!body.address) return c.json({ error: "address required" }, 400);
  const result = await verifyEmail(body.address);
  return c.json({ ...result, costModel: EMAIL_COST_MODEL });
});

app.get("/api/cost-model", (c) => c.json({ rows: EMAIL_COST_MODEL }));

app.get("/api/campaigns", async (c) => {
  return c.json({
    campaigns: await rows<Campaign>(c.env, "SELECT * FROM campaigns ORDER BY created_at DESC"),
    active: await latestCampaign(c.env),
  });
});

app.post("/api/campaigns", async (c) => {
  const body = (await c.req.json()) as { name?: string; subject?: string; body?: string };
  const name = (body.name ?? "").trim() || `Outreach ${new Date().toLocaleDateString("en-IN")}`;
  const campaign = await createCampaign(c.env, name, body.subject ?? null, body.body ?? null);
  await logEvent(c.env, "campaign", `Created campaign “${campaign.name}”`);
  return c.json({ campaign });
});

app.patch("/api/campaigns/:id", async (c) => {
  const env = c.env;
  const existing = await getCampaign(env, c.req.param("id"));
  if (!existing) return c.json({ error: "Campaign not found" }, 404);
  const body = (await c.req.json()) as Partial<Campaign>;
  const next = { ...existing, ...body, id: existing.id };
  await run(
    env,
    `UPDATE campaigns SET name = ?, subject = ?, body = ?, followup_days = ?, followup_subject = ?, followup_body = ? WHERE id = ?`,
    next.name, next.subject ?? null, next.body ?? null, Number(next.followup_days) || 0,
    next.followup_subject ?? DEFAULT_FOLLOWUP.subject, next.followup_body ?? DEFAULT_FOLLOWUP.body, existing.id,
  );
  return c.json({ campaign: await getCampaign(env, existing.id) });
});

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
  const env = c.env;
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

  const parsed = parseCsv(text);
  if (parsed.length < 2) return c.json({ error: "Need a header row and at least one lead." }, 400);
  const { leads, unmapped } = mapLeads(parsed);
  if (!leads.length) return c.json({ error: "No rows with a name or email were found." }, 400);

  const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 48);
  const existing = await rows<{ id: string; name: string; domain: string }>(env, "SELECT * FROM startups");
  const byName = new Map(existing.map((s) => [s.name.toLowerCase(), s.id]));
  const byDomain = new Map(existing.filter((s) => s.domain).map((s) => [s.domain.toLowerCase(), s.id]));

  let added = 0;
  let updated = 0;

  for (const lead of leads) {
    const domain = (lead.domain || lead.email.split("@")[1] || "")
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/\/.*$/, "")
      .trim();

    let startupId = byName.get(lead.company.toLowerCase()) ?? (domain ? byDomain.get(domain) : undefined);

    if (!startupId) {
      startupId = `csv:${slugify(lead.company || domain || lead.name)}`;
      await run(
        env,
        `INSERT INTO startups (id, name, domain, city, sector, stage, founded, size, hiring, tags, about, hook)
         VALUES (?, ?, ?, ?, ?, 'Imported', 0, 'Unknown', 0, '[]', ?, '')
         ON CONFLICT(id) DO NOTHING`,
        startupId, lead.company || domain || "Unknown company", domain, lead.city || "", lead.sector || "Imported",
        "Imported from your CSV.",
      );
      byName.set((lead.company || domain || lead.name).toLowerCase(), startupId);
      if (domain) byDomain.set(domain, startupId);
    }

    const personId = `csv:${slugify(lead.name)}:${slugify(lead.company || domain || "lead")}`;
    const exists = await row<{ id: string }>(env, "SELECT id FROM people WHERE id = ?", personId);
    await run(
      env,
      `INSERT INTO people (id, startup_id, name, role, email, email_status, source)
       VALUES (?, ?, ?, ?, ?, ?, 'csv')
       ON CONFLICT(id) DO UPDATE SET
         startup_id = excluded.startup_id, name = excluded.name,
         role = COALESCE(NULLIF(excluded.role, ''), people.role),
         email = COALESCE(NULLIF(excluded.email, ''), people.email), source = 'csv'`,
      personId, startupId, lead.name, lead.role || "", lead.email, lead.email ? "imported" : "unknown",
    );
    if (exists) updated++;
    else added++;
  }

  await logEvent(env, "import", `Imported ${added} leads from CSV (${updated} updated)`);
  return c.json({ added, updated, total: leads.length, unmapped, problems: [] as string[] });
});

app.post("/api/drafts", async (c) => {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const profile = await getProfile(env);
  if (!profile) return c.json({ error: "No profile yet. Add your background first." }, 400);
  const baseSettings = await getSettings(env, origin);
  const body = (await c.req.json()) as { personIds: string[]; useAI?: boolean; campaignId?: string };
  const campaign =
    (body.campaignId ? await getCampaign(env, body.campaignId) : null) ??
    (await latestCampaign(env)) ??
    (await createCampaign(env, `Outreach ${new Date().toLocaleDateString("en-IN")}`));

  const template =
    campaign.subject || campaign.body
      ? { subject: campaign.subject ?? DEFAULT_TEMPLATE.subject, body: campaign.body ?? DEFAULT_TEMPLATE.body }
      : baseSettings.template;
  const settings: Settings = { ...baseSettings, template: template ?? null };
  const created: string[] = [];
  const skipped: string[] = [];

  for (const id of body.personIds ?? []) {
    const found = await personWithStartup(env, id);
    if (!found) {
      skipped.push(id);
      continue;
    }
    // One email per founder: reuse whatever draft already exists for them,
    // sent or not, instead of stacking another copy on every click.
    const existing = await row<{ id: string }>(env, "SELECT id FROM drafts WHERE person_id = ? ORDER BY created_at DESC", id);
    if (existing) {
      created.push(existing.id);
      continue;
    }
    const { score, reasons } = scorePerson(profile, found.person, found.startup);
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
    const draftId = crypto.randomUUID();
    const now = new Date().toISOString();
    await run(
      env,
      `INSERT INTO drafts (id, person_id, subject, body, connection_line, grounding, source, status, created_at, updated_at, campaign_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
      draftId, found.person.id, draft.subject, draft.body, draft.connection,
      JSON.stringify([...grounded.used, ...(source.startsWith("ai") ? ["ai-authored opener"] : [])]),
      source, now, now, campaign.id,
    );
    created.push(draftId);
  }

  await logEvent(env, "drafts", `Drafted ${created.length} email${created.length === 1 ? "" : "s"}`);
  return c.json({ created, skipped });
});

app.get("/api/drafts", async (c) => {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const profile = await getProfile(env);
  if (!profile) return c.json({ error: "No profile yet. Add your background first." }, 400);
  const settings = await getSettings(env, origin);
  const status = c.req.query("status");
  const records = status
    ? await rows<any>(env, "SELECT * FROM drafts WHERE status = ? ORDER BY created_at DESC", status)
    : await rows<any>(env, "SELECT * FROM drafts ORDER BY created_at DESC");

  const out = [];
  for (const d of records) {
    const found = await personWithStartup(env, d.person_id);
    if (!found) continue;
    const { score, reasons } = scorePerson(profile, found.person, found.startup);
    out.push({
      ...d,
      campaign: d.campaign_id ? ((await getCampaign(env, d.campaign_id))?.name ?? null) : null,
      grounding: JSON.parse(d.grounding || "[]"),
      person: { id: found.person.id, name: found.person.name, role: found.person.role, email: found.person.email },
      startup: { ...found.startup, tags: JSON.parse(found.startup.tags || "[]") },
      score,
      reasons,
      checks: checkEmail(d.subject, d.body, settings),
    });
  }
  return c.json({ drafts: out });
});

app.patch("/api/drafts/:id", async (c) => {
  const body = (await c.req.json()) as { subject?: string; body?: string; status?: string };
  const existing = await row<Record<string, any>>(c.env, "SELECT * FROM drafts WHERE id = ?", c.req.param("id"));
  if (!existing) return c.json({ error: "Not found" }, 404);
  await run(
    c.env,
    "UPDATE drafts SET subject = ?, body = ?, status = ?, updated_at = ? WHERE id = ?",
    body.subject ?? existing.subject, body.body ?? existing.body, body.status ?? existing.status,
    new Date().toISOString(), c.req.param("id"),
  );
  return c.json({ ok: true });
});

app.delete("/api/drafts/:id", async (c) => {
  await run(c.env, "DELETE FROM drafts WHERE id = ?", c.req.param("id"));
  return c.json({ ok: true });
});

app.post("/api/drafts/:id/regenerate", async (c) => {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const profile = await getProfile(env);
  if (!profile) return c.json({ error: "No profile yet. Add your background first." }, 400);
  const baseSettings = await getSettings(env, origin);
  const draft = await row<{ id: string; person_id: string; campaign_id?: string | null }>(
    env,
    "SELECT * FROM drafts WHERE id = ?",
    c.req.param("id"),
  );
  if (!draft) return c.json({ error: "Not found" }, 404);
  const campaign = draft.campaign_id ? await getCampaign(env, draft.campaign_id) : null;
  const settings: Settings =
    campaign?.subject || campaign?.body
      ? { ...baseSettings, template: { subject: campaign?.subject ?? DEFAULT_TEMPLATE.subject, body: campaign?.body ?? DEFAULT_TEMPLATE.body } }
      : baseSettings;

  const found = await personWithStartup(env, draft.person_id);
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
  await run(
    env,
    "UPDATE drafts SET body = ?, subject = ?, connection_line = ?, grounding = ?, source = ?, updated_at = ? WHERE id = ?",
    rebuilt.body, rebuilt.subject, connection, JSON.stringify(grounded.used), source, new Date().toISOString(), draft.id,
  );
  return c.json({ ok: true, connection, source, aiFailed, grounding: grounded.used });
});

app.post("/api/drafts/preview", async (c) => {
  const env = c.env;
  const settings = await getSettings(env, new URL(c.req.url).origin);
  const body = (await c.req.json()) as { subject?: string; body?: string };
  return c.json(checkEmail(body.subject ?? "", body.body ?? "", settings));
});

app.post("/api/send", async (c) => {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const settings = await getSettings(env, origin);
  const profile = await getProfile(env);
  if (!profile) return c.json({ error: "No profile yet. Add your background first." }, 400);
  const body = (await c.req.json()) as { draftIds: string[]; to?: string };
  const results: { draftId: string; ok: boolean; detail: string; transport?: string }[] = [];

  for (const draftId of body.draftIds ?? []) {
    const draft = await row<Record<string, any>>(env, "SELECT * FROM drafts WHERE id = ?", draftId);
    if (!draft) {
      results.push({ draftId, ok: false, detail: "Draft not found" });
      continue;
    }
    const found = await personWithStartup(env, draft.person_id);
    if (!found) {
      results.push({ draftId, ok: false, detail: "Person not found" });
      continue;
    }

    const intendedTo = body.to || found.person.email || emailCandidates(found.person.name, found.startup.domain)[0]?.address;
    if (!intendedTo) {
      results.push({ draftId, ok: false, detail: "No email address — pick a candidate first" });
      continue;
    }

    const suppressed = await row<{ email: string }>(
      env,
      "SELECT email FROM suppression WHERE email IN (?, ?)",
      intendedTo, found.person.email ?? "",
    );
    if (suppressed) {
      results.push({ draftId, ok: false, detail: "Recipient unsubscribed" });
      continue;
    }

    const contactId = crypto.randomUUID();
    const token = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    const appUrl = settings.appUrl.replace(/\/$/, "");

    try {
      if (settings.guardrails.redirectAll && !settings.testInbox) {
        throw new Error("Guardrail is on and no test inbox is set. Add your own email in Settings, or switch the guardrail off deliberately.");
      }
      const actualTo = settings.guardrails.redirectAll ? settings.testInbox : intendedTo;
      const subjectLine =
        settings.guardrails.redirectAll && actualTo !== intendedTo ? `[test → ${intendedTo}] ${draft.subject}` : draft.subject;
      const html = mailHtml(draft.body, {
        pixelUrl: `${appUrl}/t/o/${token}.gif`,
        unsubscribeUrl: `${appUrl}/u/${token}`,
      });
      const fromName = settings.senderName || "Founding";
      const eml = [
        `From: ${fromName} <${settings.senderEmail || "you@localhost"}>`,
        `To: ${actualTo}`,
        `Subject: ${subjectLine}`,
        `List-Unsubscribe: <${appUrl}/u/${token}>`,
        `Date: ${new Date().toUTCString()}`,
        `Content-Type: text/html; charset=utf-8`,
        ``,
        html,
      ].join("\r\n");

      await run(
        env,
        "INSERT INTO outbox (id, to_addr, subject, html, created_at) VALUES (?, ?, ?, ?, ?)",
        contactId, actualTo, subjectLine, eml, new Date().toISOString(),
      );

      const now = new Date().toISOString();
      await run(
        env,
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', 'captured', ?, ?, ?, 0)`,
        contactId, found.person.id, draftId, intendedTo, actualTo, draft.subject, draft.body, token, now, draft.campaign_id ?? null,
      );
      await run(env, "UPDATE drafts SET status = 'sent', updated_at = ? WHERE id = ?", now, draftId);
      await logEvent(env, "send", `captured → ${actualTo} (${found.person.name})`, contactId);
      results.push({
        draftId,
        ok: true,
        transport: "captured",
        detail: `Captured for ${actualTo} — the hosted build has no SMTP transport, so the exact message is stored and downloadable from Outreach.`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const now = new Date().toISOString();
      await run(
        env,
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', 'none', ?, ?, ?, 0, ?)`,
        contactId, found.person.id, draftId, intendedTo, intendedTo, draft.subject, draft.body, token, now, draft.campaign_id ?? null, message,
      );
      await logEvent(env, "send_failed", `${found.person.name}: ${message}`, contactId);
      results.push({ draftId, ok: false, detail: message });
    }
  }

  return c.json({ results });
});

app.get("/api/followups/due", async (c) => c.json({ due: await dueFollowups(c.env) }));

app.post("/api/followups/run", async (c) => {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const settings = await getSettings(env, origin);
  const profile = await getProfile(env);
  if (!profile) return c.json({ error: "No profile yet. Add your background first." }, 400);
  const body = (await c.req.json()) as { ids?: string[] };
  const results: { id: string; ok: boolean; detail: string }[] = [];

  for (const id of body.ids ?? []) {
    const contact = await row<Record<string, any>>(env, "SELECT * FROM contacts WHERE id = ?", id);
    if (!contact) {
      results.push({ id, ok: false, detail: "Contact not found" });
      continue;
    }
    if (Number(contact.step) > 0) {
      results.push({ id, ok: false, detail: "A follow-up already went out" });
      continue;
    }
    const found = await personWithStartup(env, contact.person_id);
    const campaign = contact.campaign_id ? await getCampaign(env, contact.campaign_id) : await latestCampaign(env);
    if (!found || !campaign?.followup_body) {
      results.push({ id, ok: false, detail: "No follow-up template on this campaign" });
      continue;
    }

    const replied = await row<{ n: number }>(env, "SELECT COUNT(*) AS n FROM contacts WHERE person_id = ? AND status = 'replied'", contact.person_id);
    const already = await row<{ n: number }>(env, "SELECT COUNT(*) AS n FROM contacts WHERE person_id = ? AND step > 0", contact.person_id);
    if (replied?.n) {
      results.push({ id, ok: false, detail: `${found.person.name} already replied` });
      continue;
    }
    if (already?.n) {
      results.push({ id, ok: false, detail: "Follow-up already sent" });
      continue;
    }

    const to = found.person.email || contact.intended_to;
    const suppressed = to
      ? await row<{ email: string }>(env, "SELECT email FROM suppression WHERE email IN (?, ?)", to, contact.intended_to ?? "")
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

    const newId = crypto.randomUUID();
    const token = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    try {
      if (settings.guardrails.redirectAll && !settings.testInbox) {
        throw new Error("Guardrail is on and no test inbox is set.");
      }
      const actualTo = settings.guardrails.redirectAll ? settings.testInbox : to;
      const html = mailHtml(text, {
        pixelUrl: `${settings.appUrl.replace(/\/$/, "")}/t/o/${token}.gif`,
        unsubscribeUrl: `${settings.appUrl.replace(/\/$/, "")}/u/${token}`,
      });
      await run(env, "INSERT INTO outbox (id, to_addr, subject, html, created_at) VALUES (?, ?, ?, ?, ?)", newId, actualTo, subject, html, new Date().toISOString());
      await run(
        env,
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', 'captured', ?, ?, ?, 1)`,
        newId, found.person.id, contact.draft_id, to, actualTo, subject, text, token, new Date().toISOString(), campaign.id,
      );
      await logEvent(env, "followup", `Follow-up → ${actualTo} (${found.person.name})`, newId);
      results.push({ id, ok: true, detail: `Follow-up captured for ${actualTo}.` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await run(
        env,
        `INSERT INTO contacts (id, person_id, draft_id, intended_to, actual_to, subject, body, status, transport, token, sent_at, campaign_id, step, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', 'none', ?, ?, ?, 1, ?)`,
        crypto.randomUUID(), found.person.id, contact.draft_id, to, to, subject, text,
        crypto.randomUUID().replace(/-/g, "").slice(0, 20), new Date().toISOString(), campaign.id, message,
      );
      await logEvent(env, "send_failed", `Follow-up to ${found.person.name}: ${message}`);
      results.push({ id, ok: false, detail: message });
    }
  }

  return c.json({ results });
});

app.get("/api/outreach", async (c) => {
  const records = await rows<Record<string, any>>(
    c.env,
    `SELECT c.*, p.name AS person_name, p.role AS person_role, s.name AS startup_name, s.city AS startup_city, s.sector,
            camp.name AS campaign_name
     FROM contacts c
     JOIN people p ON p.id = c.person_id
     JOIN startups s ON s.id = p.startup_id
     LEFT JOIN campaigns camp ON camp.id = c.campaign_id
     ORDER BY c.sent_at DESC, c.step DESC`,
  );
  const events = await rows<{ contact_id: string; kind: string; detail: string; at: string }>(
    c.env,
    "SELECT * FROM events WHERE contact_id IS NOT NULL ORDER BY at DESC LIMIT 200",
  );
  return c.json({
    contacts: records.map((r) => ({ ...r, events: events.filter((e) => e.contact_id === r.id) })),
  });
});

app.post("/api/outreach/:id/mark", async (c) => {
  const body = (await c.req.json()) as { status: "replied" | "bounced" | "sent" };
  const id = c.req.param("id");
  const now = new Date().toISOString();
  const column = body.status === "replied" ? "replied_at" : body.status === "bounced" ? "bounced_at" : null;
  if (column) await run(c.env, `UPDATE contacts SET status = ?, ${column} = ? WHERE id = ?`, body.status, now, id);
  else await run(c.env, "UPDATE contacts SET status = ? WHERE id = ?", body.status, id);
  await logEvent(c.env, `marked_${body.status}`, `Contact ${id} marked ${body.status}`, id);
  return c.json({ ok: true });
});

app.get("/api/stats", async (c) => {
  const count = async (sql: string) => (await row<{ n: number }>(c.env, sql))?.n ?? 0;
  const sent = await count("SELECT COUNT(*) AS n FROM contacts WHERE status != 'failed'");
  const opened = await count("SELECT COUNT(*) AS n FROM contacts WHERE opened_at IS NOT NULL");
  const clicked = await count("SELECT COUNT(*) AS n FROM contacts WHERE clicked_at IS NOT NULL");
  const replied = await count("SELECT COUNT(*) AS n FROM contacts WHERE status = 'replied'");
  const bounced = await count("SELECT COUNT(*) AS n FROM contacts WHERE status = 'bounced'");
  const drafts = await count("SELECT COUNT(*) AS n FROM drafts WHERE status = 'draft'");
  const failed = await count("SELECT COUNT(*) AS n FROM contacts WHERE status = 'failed'");
  const due = (await dueFollowups(c.env)).length;

  const activity = await rows<any>(
    c.env,
    `SELECT e.*, p.name AS person_name, s.name AS startup_name
     FROM events e
     LEFT JOIN contacts c ON c.id = e.contact_id
     LEFT JOIN people p ON p.id = c.person_id
     LEFT JOIN startups s ON s.id = p.startup_id
     ORDER BY e.at DESC LIMIT 12`,
  );

  return c.json({
    sent, opened, clicked, replied, bounced, drafts, failed, dueFollowups: due,
    openRate: sent ? Math.round((opened / sent) * 100) : 0,
    replyRate: sent ? Math.round((replied / sent) * 100) : 0,
    activity,
  });
});

app.patch("/api/settings", async (c) => {
  const body = (await c.req.json()) as Partial<Settings>;
  const current = await getSettings(c.env, new URL(c.req.url).origin);
  const next = mergeSettings(body, current);
  await saveSettings(c.env, next);
  return c.json({ settings: safeSettings(next) });
});

app.post("/api/settings/test-smtp", (c) =>
  c.json({
    ok: false,
    detail: "The hosted build has no SMTP transport (Workers cannot open a mail socket). Sends are captured to an .eml here; run the local build with your SMTP credentials for real delivery.",
  }),
);

app.post("/api/settings/test-ai", async (c) => {
  const settings = await getSettings(c.env, new URL(c.req.url).origin);
  const started = Date.now();
  try {
    const url =
      settings.ai.provider === "openai-compatible"
        ? `${settings.ai.baseUrl.replace(/\/$/, "")}/v1/chat/completions`
        : `${settings.ai.baseUrl.replace(/\/$/, "")}/api/chat`;
    const payload =
      settings.ai.provider === "openai-compatible"
        ? { model: settings.ai.model, messages: [{ role: "user", content: "Reply with the single word: ok" }] }
        : { model: settings.ai.model, stream: false, messages: [{ role: "user", content: "Reply with the single word: ok" }] };
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return c.json({ ok: false, detail: `Model endpoint returned ${res.status}` });
    const data = (await res.json()) as any;
    const text = data?.message?.content ?? data?.choices?.[0]?.message?.content ?? "";
    return c.json({ ok: true, detail: `Reachable · ${settings.ai.model}`, latencyMs: Date.now() - started, sample: String(text).slice(0, 60) });
  } catch {
    return c.json({
      ok: false,
      detail: `Could not reach ${settings.ai.baseUrl}. Start Ollama (ollama serve) or paste an OpenAI-compatible URL. Falling back to grounded templates.`,
    });
  }
});

app.post("/api/template/reset", async (c) => {
  const settings = await getSettings(c.env, new URL(c.req.url).origin);
  await saveSettings(c.env, { ...settings, template: null });
  return c.json({ template: DEFAULT_TEMPLATE });
});

app.get("/api/export.csv", async (c) => {
  const records = await rows<Record<string, string>>(
    c.env,
    `SELECT p.name, p.role, s.name AS startup, s.city, p.email, c.status, c.sent_at, c.opened_at, c.replied_at
     FROM contacts c JOIN people p ON p.id = c.person_id JOIN startups s ON s.id = p.startup_id ORDER BY c.sent_at DESC`,
  );
  const header = ["name", "role", "startup", "city", "email", "status", "sent_at", "opened_at", "replied_at"];
  const body = records.map((r) => header.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  return new Response(`${header.join(",")}\n${body}`, {
    headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="outreach.csv"' },
  });
});

app.post("/api/reset", async (c) => {
  for (const table of ["events", "contacts", "drafts", "suppression"]) {
    await run(c.env, `DELETE FROM ${table}`);
  }
  await logEvent(c.env, "reset", "Cleared drafts, sends and events");
  return c.json({ ok: true });
});

/** The exact message as it left the tool — the hosted build's outbox. */
app.get("/api/outbox/:file", async (c) => {
  const id = c.req.param("file").replace(/\.eml$/, "");
  const found = await row<{ html: string; subject: string; to_addr: string }>(c.env, "SELECT * FROM outbox WHERE id = ?", id);
  if (!found) return c.json({ error: "Not found" }, 404);
  return new Response(found.html, {
    headers: {
      "content-type": "message/rfc822",
      "content-disposition": `attachment; filename="founding-${id}.eml"`,
    },
  });
});

/* ------------------------------------------------------------- tracking */

app.get("/t/o/:file", async (c) => {
  const token = c.req.param("file").replace(/\.gif$/, "");
  const contact = await row<{ id: string; opened_at: string | null }>(c.env, "SELECT id, opened_at FROM contacts WHERE token = ?", token);
  if (contact && !contact.opened_at) {
    await run(c.env, "UPDATE contacts SET opened_at = ? WHERE id = ?", new Date().toISOString(), contact.id);
    await logEvent(c.env, "open", "Email opened (tracking pixel)", contact.id);
  }
  return new Response(PIXEL_GIF, { headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0" } });
});

app.get("/t/c/:token", async (c) => {
  const token = c.req.param("token");
  const target = c.req.query("u") ?? "/";
  const contact = await row<{ id: string; clicked_at: string | null }>(c.env, "SELECT id, clicked_at FROM contacts WHERE token = ?", token);
  if (contact) {
    await run(c.env, "UPDATE contacts SET clicked_at = ? WHERE id = ?", new Date().toISOString(), contact.id);
    await logEvent(c.env, "click", `Clicked ${target}`, contact.id);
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

app.get("/u/:token", (c) => c.html(unsubscribePage(c.req.param("token"))));

app.post("/api/unsubscribe/:token", async (c) => {
  const token = c.req.param("token");
  const contact = await row<{ id: string; intended_to: string }>(c.env, "SELECT id, intended_to FROM contacts WHERE token = ?", token);
  if (contact) {
    await run(
      c.env,
      "INSERT OR REPLACE INTO suppression (email, reason, at) VALUES (?, 'unsubscribed', ?)",
      contact.intended_to,
      new Date().toISOString(),
    );
    await run(c.env, "UPDATE contacts SET status = 'unsubscribed' WHERE id = ?", contact.id);
    await logEvent(c.env, "unsubscribe", `${contact.intended_to} unsubscribed`, contact.id);
  }
  return c.html(unsubscribePage(token, "You have been removed. You will not get another email from this sender."));
});

/* ------------------------------------------------------------ static app */

app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((err, c) => {
  console.error("[worker]", err);
  return c.json({ error: err instanceof Error ? err.message : "Something went wrong" }, 500);
});

export default app;
