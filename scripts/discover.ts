/**
 * Run the free Discover pass over the whole dataset.
 *
 * For every startup: read the company's own contact / about / team / privacy /
 * press pages and security.txt, plus the author field of public commits in the
 * GitHub org its site links to. Then attach an address to a founder only when
 * the name lines up, and keep the exact URL it came from.
 *
 * Outputs:
 *   data/startups.json   — people[].email + people[].emailSource, startups[].discovery
 *   data/discovery.json  — aggregate numbers and a per-startup table (no addresses)
 *
 *   bun run scripts/discover.ts            # all startups
 *   bun run scripts/discover.ts --limit 12 # a sample
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { discoverDomain, matchFoundToPeople, type FoundAddress } from "../shared/discover.ts";

type Person = {
  name: string;
  role: string;
  email?: string;
  emailSource?: { url: string; via: string; at: string };
  mention?: string;
  mentionUrl?: string;
};

type Startup = {
  id: string;
  name: string;
  domain: string;
  founded?: number;
  people: Person[];
  discovery?: unknown;
  discoveryAt?: string;
};

const PUBLIC = new URL("../data/startups.json", import.meta.url);
// Addresses are personal data, so they never go into the committed dataset.
// The pass writes a gitignored local copy, which the seed prefers when present.
const LOCAL = new URL("../data/startups.local.json", import.meta.url);
const REPORT = new URL("../data/discovery.json", import.meta.url);
const DATA = existsSync(LOCAL) ? LOCAL : PUBLIC;
const dataset = JSON.parse(readFileSync(DATA, "utf8")) as {
  meta: Record<string, unknown>;
  startups: Startup[];
};

const limitArg = process.argv.indexOf("--limit");
const limit = limitArg > -1 ? Number(process.argv[limitArg + 1]) || dataset.startups.length : dataset.startups.length;

const CONCURRENCY = 3;
const started = Date.now();
let scanned = 0;
let pagesChecked = 0;
let pagesOk = 0;
let pagesFailed = 0;
let addresses = 0;
let personLike = 0;
let roleAddresses = 0;
let startupsWithAddress = 0;
let githubOrgs = 0;
let githubCommits = 0;
let githubRateLimited = 0;
let foundersMatched = 0;
let startupsWithMatch = 0;
const bySource: Record<string, number> = {};
const per: Record<string, unknown>[] = [];

const bucket = (hit: FoundAddress) => {
  if (hit.via === "github") return "github";
  if (hit.sourceLabel === "home page") return "home";
  if (hit.sourceLabel.includes("privacy")) return "privacy";
  if (hit.sourceLabel.includes("press")) return "press";
  if (hit.sourceLabel.includes("security")) return "security";
  if (hit.sourceLabel.includes("team")) return "team";
  if (hit.sourceLabel.includes("contact")) return "contact";
  return "about";
};

async function one(startup: Startup) {
  // Re-running replaces earlier Discover assignments; a user-picked address
  // (no emailSource) is left alone.
  for (const person of startup.people) {
    if (!person.emailSource) continue;
    delete person.email;
    delete person.emailSource;
  }

  const report = await discoverDomain(startup.domain, { people: startup.people, founded: startup.founded });
  const matches = matchFoundToPeople(report.found, startup.people);

  // Fill a blank; never replace an address the user already picked.
  for (const match of matches) {
    const person = startup.people.find((p) => p.name === match.personName);
    if (!person || person.email) continue;
    person.email = match.hit.address;
    person.emailSource = { url: match.hit.sourceUrl, via: match.hit.via, at: report.checkedAt };
    foundersMatched++;
  }
  if (matches.length) startupsWithMatch++;

  startup.discovery = {
    checkedAt: report.checkedAt,
    pages: report.pages,
    github: report.github,
    found: report.found.slice(0, 30),
  };
  startup.discoveryAt = report.checkedAt;

  const ok = report.pages.filter((p) => p.status >= 200 && p.status < 300).length;
  const failed = report.pages.filter((p) => p.status === 0).length;
  const people = report.found.filter((f) => !f.role);
  const named = report.found.filter((f) => f.nearName).length;

  scanned++;
  pagesChecked += report.pages.length;
  pagesOk += ok;
  pagesFailed += failed;
  addresses += report.found.length;
  personLike += people.length;
  roleAddresses += report.found.length - people.length;
  if (report.found.length) startupsWithAddress++;
  if (report.github) {
    githubOrgs++;
    githubCommits += report.github.commits;
    if (report.github.rateLimited) githubRateLimited++;
  }
  for (const hit of report.found) bySource[bucket(hit)] = (bySource[bucket(hit)] ?? 0) + 1;

  per.push({
    startup: startup.name,
    domain: startup.domain,
    pages: report.pages.length,
    pagesOk: ok,
    failed,
    addresses: report.found.length,
    personLike: people.length,
    role: report.found.length - people.length,
    named,
    githubOrg: report.github?.org ?? null,
    commits: report.github?.commits ?? 0,
    rateLimited: report.github?.rateLimited ?? false,
    matched: matches.map((m) => `${m.personName} (${m.confidence})`),
  });

  console.log(
    `${String(scanned).padStart(3)}/${limit} ${startup.name.padEnd(22)} ${ok}/${report.pages.length} pages · ${report.found.length} found · ${people.length} person · ${matches.length} matched${report.github ? ` · gh ${report.github.commits}` : ""}`,
  );
}

const queue = [...dataset.startups].slice(0, limit);
async function worker() {
  for (;;) {
    const next = queue.shift();
    if (!next) return;
    try {
      await one(next);
    } catch (err) {
      console.error(`! ${next.name}: ${err instanceof Error ? err.message : err}`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

const summary = {
  ranAt: new Date().toISOString(),
  seconds: Math.round((Date.now() - started) / 1000),
  startups: scanned,
  pagesChecked,
  pagesOk,
  pagesFailed,
  addresses,
  personLike,
  roleAddresses,
  startupsWithAddress,
  githubOrgs,
  githubCommits,
  githubRateLimited,
  foundersMatched,
  startupsWithMatch,
  bySource,
};

dataset.meta.version = "2026.12.3";
dataset.meta.discovery = summary;
writeFileSync(DATA, `${JSON.stringify(dataset, null, 2)}\n`);
writeFileSync(REPORT, `${JSON.stringify({ summary, per }, null, 2)}\n`);

console.log("\n" + JSON.stringify(summary, null, 2));
