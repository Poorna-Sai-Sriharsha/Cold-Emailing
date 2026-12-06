/**
 * The free Discover pass.
 *
 * Founder addresses are rarely on a neat listing page, so this looks where
 * companies actually publish them: their own contact / about / team / privacy /
 * press pages, security.txt, and the author field of commits in the public
 * GitHub repos the company links to from its own site.
 *
 * Two rules hold everywhere:
 *   1. Nothing is invented. Every address carries the exact URL it was read
 *      from, and the UI shows that URL next to it.
 *   2. Nothing is called verified. A published address proves the address is
 *      published; only a mailbox probe or a paid verifier proves delivery.
 *
 * Fetch-only, so the same file runs under Bun, on Workers, and in scripts.
 */

const UA =
  "Mozilla/5.0 (compatible; FoundingDiscovery/1.0; +https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing)";

/** Where Indian startups tend to publish a contactable address. */
export const DISCOVERY_PATHS = [
  "/",
  "/contact",
  "/contact-us",
  "/about",
  "/team",
  "/privacy",
  "/privacy-policy",
  "/press",
  "/.well-known/security.txt",
];

export type FoundAddress = {
  address: string;
  /** Where it came from: a page on the company site, or a GitHub commit. */
  via: "page" | "github";
  /** The exact URL the address was read from. */
  sourceUrl: string;
  /** Short human label for the UI, e.g. "/contact" or "GitHub commit by …". */
  sourceLabel: string;
  role: boolean;
  /** Commit author name, when the address came from GitHub. */
  authorName?: string;
  /** Founder whose name appears next to this address on the page, if any. */
  nearName?: string;
};

export type PageCheck = { path: string; url: string; status: number; addresses: number; note?: string };

export type DiscoveryReport = {
  domain: string;
  checkedAt: string;
  pages: PageCheck[];
  found: FoundAddress[];
  github: { org: string; repos: number; commits: number; rateLimited: boolean } | null;
};

const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g;
const VALID_EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

/** Inboxes that are never a founder, so the UI can rank them separately. */
const ROLE =
  /^(info|hello|hi|contact|contactus|support|help|careers|jobs|job|admin|sales|team|press|media|hr|people|founders?|noreply|no-reply|legal|privacy|grievance|dpo|security|compliance|investor|investors|partners|bd|marketing|billing|accounts|feedback|enquiries|inquiries|webmaster|abuse|customercare|ceo|cto|coo|cfo|cmo|office|editor|desk|mail|general|all)@/;

/** Third-party addresses that show up in page source and are not the company. */
const VENDOR =
  /(sentry\.io|wixpress\.com|cloudflare\.com|github\.com|example\.(com|org)|domain\.com|email\.com|yourdomain\.|sentry-next|jsdelivr|unpkg\.com|google-analytics)/;

const IS_ROLE = (address: string) => {
  const local = address.split("@")[0] ?? "";
  return ROLE.test(address) || local.length <= 2;
};

function decodeEntities(html: string) {
  return html
    .replace(/&#(?:64|x40);/gi, "@")
    .replace(/&commat;/gi, "@")
    .replace(/%40/g, "@")
    .replace(/&#46;|&period;/gi, ".");
}

function addressesIn(html: string): string[] {
  const out = new Set<string>();
  for (const raw of decodeEntities(html).match(EMAIL) ?? []) {
    const address = raw.toLowerCase().replace(/^[.]+|[.]+$/g, "");
    if (address.length > 64) continue;
    if (/\.(png|jpe?g|gif|svg|webp|css|js|woff2?|avif)$/i.test(address)) continue;
    if (VENDOR.test(address)) continue;
    if (/^[0-9a-f]{16,}@/.test(address)) continue; // build hashes, not people
    out.add(address);
  }
  return [...out];
}

/**
 * Founders named in the same breath as an address: press pages (“media enquiries:
 * Jane Doe, jane@…”) and team pages often do this. Only a name within 200
 * characters of the address counts, and the name has to be the founder's full
 * name as stored, so “Jane” alone never attaches.
 */
function namesNearAddresses(html: string, people: PersonName[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!people.length) return out;
  const text = decodeEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();

  for (const person of people) {
    const name = person.name.toLowerCase().replace(/\s+/g, " ").trim();
    if (name.length < 5) continue;
    let from = text.indexOf(name);
    while (from !== -1) {
      const window = text.slice(Math.max(0, from - 200), from + name.length + 200);
      for (const address of window.match(EMAIL) ?? []) {
        const clean = address.toLowerCase().replace(/^[.]+|[.]+$/g, "");
        if (!VALID_EMAIL.test(clean) || VENDOR.test(clean)) continue;
        if (!out.has(clean)) out.set(clean, person.name);
      }
      from = text.indexOf(name, from + name.length);
    }
  }
  return out;
}

/** GitHub orgs a company links to from its own pages. */
const GH_LINK = /github\.com\/([A-Za-z0-9][A-Za-z0-9-]{1,38})/g;
const NOT_AN_ORG = new Set([
  "features", "about", "pricing", "login", "join", "site", "apps", "marketplace", "sponsors", "topics",
  "collections", "trending", "readme", "security", "enterprise", "orgs", "users", "settings", "explore",
  "customer-stories", "team", "events", "blog", "solutions", "resources", "github", "assets", "raw",
  "usercontent", "avatars", "static", "docs", "support", "contact",
]);

function githubOrgs(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(GH_LINK)) {
    const org = m[1].toLowerCase();
    if (NOT_AN_ORG.has(org)) continue;
    if (/\.(png|jpe?g|svg|css|js)$/i.test(org)) continue;
    out.add(org);
  }
  return [...out];
}

const GITHUB_API = "https://api.github.com";
const NOISE = /(noreply|no-reply|dependabot|github-actions|actions@|bot@|sentry|vercel|netlify|renovate)/i;

async function getJson(url: string, timeoutMs: number): Promise<{ status: number; data: any }> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { status: res.status, data: null };
    return { status: res.status, data: await res.json() };
  } catch {
    return { status: 0, data: null };
  }
}

async function fetchText(url: string, timeoutMs: number) {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "text/html,text/plain,*/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: res.ok, status: res.status, url: res.url, html: res.ok ? (await res.text()).slice(0, 400_000) : "" };
  } catch {
    return { ok: false, status: 0, url, html: "" };
  }
}

/**
 * Quota-free fallback for the GitHub channel.
 *
 * The API allows 60 unauthenticated requests an hour per IP, which one full
 * dataset run exhausts. Commit `.patch` files are served by github.com, not the
 * API, and start with `From: Name <email>` — the same author data, no quota,
 * three requests per commit. Deliberately small: two repos, eight commits.
 */
async function githubAuthorsFromPatch(
  org: string,
  repos: string[],
  founded: number,
  timeoutMs: number,
): Promise<{ found: FoundAddress[]; repos: number; commits: number }> {
  const found: FoundAddress[] = [];
  const seen = new Set<string>();
  const get = async (url: string) => {
    try {
      const res = await fetch(url, {
        headers: { "user-agent": UA, accept: "text/html,text/plain,*/*" },
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res.ok ? (await res.text()).slice(0, 300_000) : "";
    } catch {
      return "";
    }
  };

  if (!repos.length) return { found, repos: 0, commits: 0 };

  let commits = 0;
  for (const repo of repos) {
    // Two windows: the years right after founding (when the founders were the
    // ones committing) and the latest commits. The first is the valuable one.
    const shas = new Set<string>();
    for (const until of [`${founded + 3}-12-31`, ""]) {
      const log = await get(`https://github.com/${org}/${repo}/commits${until ? `?until=${until}` : ""}`);
      for (const m of log.matchAll(/\/commit\/([0-9a-f]{40})/g)) shas.add(m[1]);
      if (shas.size >= 8) break;
    }
    for (const sha of [...shas].slice(0, 6)) {
      if (commits >= 14) break;
      const patch = await get(`https://github.com/${org}/${repo}/commit/${sha}.patch`);
      const from = patch.match(/^From:\s*(.+?)\s*<([^>]+)>/m);
      if (!from) continue;
      commits++;
      const email = from[2].toLowerCase().trim();
      const name = from[1].trim();
      if (!VALID_EMAIL.test(email) || seen.has(email)) continue;
      if (NOISE.test(email) || VENDOR.test(email)) continue;
      seen.add(email);
      found.push({
        address: email,
        via: "github",
        sourceUrl: `https://github.com/${org}/${repo}/commit/${sha}`,
        sourceLabel: name ? `GitHub commit by ${name}` : "GitHub commit",
        role: IS_ROLE(email),
        authorName: name || undefined,
      });
    }
  }

  return { found, repos: repos.length, commits };
}

/**
 * Public commit authors for an org. Tries the API first (fast), then falls back
 * to `.patch` files when the hourly quota is gone, reporting `rateLimited` only
 * if both channels fail.
 */
async function githubAuthors(
  org: string,
  founded: number,
  timeoutMs: number,
): Promise<{ found: FoundAddress[]; repos: number; commits: number; rateLimited: boolean }> {
  const found: FoundAddress[] = [];

  // Repo list from the org page, not the API: no quota, and github.com
  // canonicalises the org casing for us.
  const listing = await fetchText(`https://github.com/${org}?tab=repositories`, timeoutMs);
  const canonical = listing.url.split("?")[0].split("/").filter(Boolean).pop() ?? org;
  const repoPattern = new RegExp(`href="/${canonical}/([A-Za-z0-9._-]+)"`, "g");
  const repos = [...new Set([...listing.html.matchAll(repoPattern)].map((m) => m[1]))]
    .filter((r) => !["followers", "following", "stars", "repositories", "people", "tab"].includes(r))
    .slice(0, 3);
  if (!repos.length) return { found, repos: 0, commits: 0, rateLimited: false };

  let commits = 0;
  let rateLimited = false;
  const seen = new Set<string>();

  for (const repo of repos.slice(0, 1)) {
    if (rateLimited) break;
    const list = await getJson(`${GITHUB_API}/repos/${canonical}/${repo}/commits?per_page=20`, timeoutMs);
    if (list.status === 403) {
      rateLimited = true;
      break;
    }
    if (!Array.isArray(list.data)) continue;
    for (const commit of list.data as any[]) {
      commits++;
      const email = String(commit?.commit?.author?.email ?? "").toLowerCase().trim();
      const name = String(commit?.commit?.author?.name ?? "").trim();
      if (!VALID_EMAIL.test(email)) continue;
      if (seen.has(email) || NOISE.test(email) || VENDOR.test(email)) continue;
      seen.add(email);
      found.push({
        address: email,
        via: "github",
        sourceUrl: String(commit?.html_url ?? `https://github.com/${canonical}/${repo}`),
        sourceLabel: name ? `GitHub commit by ${name}` : "GitHub commit",
        role: IS_ROLE(email),
        authorName: name || undefined,
      });
    }
  }

  // Founders' own commits are usually years old, which the latest-commits API
  // never shows. The patch route reads the founding years for free.
  const early = await githubAuthorsFromPatch(canonical, repos, founded, timeoutMs);
  for (const hit of early.found) {
    if (seen.has(hit.address)) continue;
    seen.add(hit.address);
    found.push(hit);
  }

  // The API quota only matters if the patch route produced nothing: it covers
  // the same ground without a key.
  return { found, repos: repos.length, commits: commits + early.commits, rateLimited: early.commits ? false : rateLimited };
}

/** Run the pass for one company domain. Roughly 1–10 seconds. */
export async function discoverDomain(
  domain: string,
  opts: { includeGithub?: boolean; timeoutMs?: number; paths?: string[]; people?: PersonName[]; founded?: number } = {},
): Promise<DiscoveryReport> {
  const clean = domain
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "")
    .trim();
  const timeoutMs = opts.timeoutMs ?? 7000;
  const paths = opts.paths ?? DISCOVERY_PATHS;
  const base = `https://${clean}`;

  const pages: PageCheck[] = [];
  const found: FoundAddress[] = [];
  const seen = new Set<string>();
  const orgs = new Set<string>();

  // Five at a time: a slow host cannot stall the whole pass.
  for (let i = 0; i < paths.length; i += 5) {
    const batch = paths.slice(i, i + 5);
    const results = await Promise.all(
      batch.map(async (path) => {
        const url = `${base}${path}`;
        try {
          const res = await fetch(url, {
            headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8" },
            redirect: "follow",
            signal: AbortSignal.timeout(timeoutMs),
          });
          const body = res.ok ? (await res.text()).slice(0, 400_000) : "";
          return { path, url, status: res.status, body };
        } catch (err) {
          return { path, url, status: 0, body: "", note: err instanceof Error ? err.message : "fetch failed" };
        }
      }),
    );

    for (const r of results) {
      const addresses = r.body ? addressesIn(r.body) : [];
      const near = r.body ? namesNearAddresses(r.body, opts.people ?? []) : new Map<string, string>();
      for (const org of r.body ? githubOrgs(r.body) : []) orgs.add(org);
      pages.push({
        path: r.path,
        url: r.url,
        status: r.status,
        addresses: addresses.length,
        ...(r.note ? { note: r.note } : {}),
      });
      for (const address of addresses) {
        if (seen.has(address)) continue;
        seen.add(address);
        found.push({
          address,
          via: "page",
          sourceUrl: r.url,
          sourceLabel: r.path === "/" ? "home page" : r.path,
          role: IS_ROLE(address),
          ...(near.has(address) ? { nearName: near.get(address) } : {}),
        });
      }
    }
  }

  let github: DiscoveryReport["github"] = null;
  if (opts.includeGithub !== false && orgs.size) {
    const org = [...orgs][0];
    const gh = await githubAuthors(org, opts.founded ?? 2015, Math.min(timeoutMs, 6000));
    for (const hit of gh.found) {
      if (seen.has(hit.address)) continue;
      seen.add(hit.address);
      found.push(hit);
    }
    github = { org, repos: gh.repos, commits: gh.commits, rateLimited: gh.rateLimited };
  }

  // A named founder first, then other person-like addresses, then team inboxes.
  found.sort(
    (a, b) =>
      Number(Boolean(b.nearName)) - Number(Boolean(a.nearName)) ||
      Number(a.role) - Number(b.role) ||
      a.address.localeCompare(b.address),
  );

  return {
    domain: clean,
    checkedAt: new Date().toISOString(),
    pages,
    found,
    github,
  };
}

/* ---------------------------------------------------------------- matching */

export type PersonName = { id?: string; name: string };
export type Match = {
  personId: string | null;
  personName: string;
  hit: FoundAddress;
  confidence: "full-name" | "first-name";
};

const tokensOf = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);

/**
 * Attach a found address to a founder only when the name actually lines up:
 * `nithin.kamath@` → Nithin Kamath (full-name), or `nithin@` on a small team
 * (first-name, and only when no other founder shares that first name).
 * Ambiguous matches are dropped rather than guessed.
 */
export function matchFoundToPeople(found: FoundAddress[], people: PersonName[]): Match[] {
  const profiles = people.map((p) => {
    const tokens = tokensOf(p.name);
    return { ...p, tokens, first: tokens[0] ?? "", last: tokens.length > 1 ? tokens[tokens.length - 1] : "" };
  });

  const best = new Map<string, Match>();
  const claimed = new Set<string>();
  const keyOf = (person: PersonName) => person.id ?? person.name;

  for (const hit of found) {
    const local = hit.address.split("@")[0] ?? "";
    const parts = local.split(/[._+-]+/).filter(Boolean);
    const authorTokens = hit.authorName ? tokensOf(hit.authorName) : [];

    for (const person of profiles) {
      if (!person.first) continue;
      let confidence: Match["confidence"] | null = null;

      // A name sitting next to the address confirms a name-shaped local part
      // (`ravi.k@` beside “Ravi Kumar”). Proximity alone never assigns a team
      // inbox: `compliance@` and `hello@` sit next to founder names all the time.
      if (
        hit.nearName &&
        hit.nearName.toLowerCase() === person.name.toLowerCase() &&
        !hit.role &&
        (parts.includes(person.first) || (person.last && parts.includes(person.last)))
      ) {
        confidence = "full-name";
      }

      const nameMatches = (a: string[], b: string[]) =>
        a.length > 0 && b.length > 0 && a.some((t) => b.includes(t));

      if (!confidence && hit.via === "github" && hit.authorName) {
        if (nameMatches(authorTokens, person.tokens) && authorTokens.includes(person.first) &&
            (!person.last || authorTokens.includes(person.last))) {
          confidence = "full-name";
        }
      } else if (!confidence) {
        const hasFirst = parts.includes(person.first);
        const hasLast = Boolean(person.last) && parts.includes(person.last);
        if (hasFirst && hasLast) confidence = "full-name";
        else if (local === person.first) confidence = "first-name";
      }

      if (!confidence) continue;
      if (confidence === "first-name") {
        const sameFirstName = profiles.filter((p) => p.first === person.first).length;
        if (sameFirstName > 1) continue;
      }

      const previous = best.get(keyOf(person));
      const better =
        !previous ||
        (previous.confidence === "first-name" && confidence === "full-name") ||
        (previous.hit.via === "github" && hit.via === "page" && previous.confidence === confidence);
      if (better && !claimed.has(hit.address)) {
        best.set(keyOf(person), { personId: person.id ?? null, personName: person.name, hit, confidence });
        claimed.add(hit.address);
      }
    }
  }

  return [...best.values()].sort((a, b) => a.personName.localeCompare(b.personName));
}
