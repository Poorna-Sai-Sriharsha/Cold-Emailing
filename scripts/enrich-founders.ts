/**
 * Second provenance pass: find each founder on the company's own about /
 * team / company page, and retry the domains that did not answer first time.
 *
 * The only thing written to a person record is a sentence that literally names
 * them on a page we fetched (plus that URL). No bio is composed or copied from
 * memory — companies that do not publish a team page simply keep the structured
 * facts we already have (role, company, city, sector, stack).
 *
 *   bun run scripts/enrich-founders.ts
 */
import { readFileSync, writeFileSync } from "node:fs";

type Person = { name: string; role: string; mention?: string; mentionUrl?: string; onTeamPage?: boolean };
type Startup = {
  id: string;
  name: string;
  domain: string;
  people: Person[];
  source?: { url: string; status: number; title: string; fetchedAt: string; note?: string };
  teamPage?: { url: string; status: number; fetchedAt: string };
};

const DATA = new URL("../data/startups.json", import.meta.url);
const UA = "Mozilla/5.0 (compatible; FoundingDatasetBot/1.0; +https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing)";
const dataset = JSON.parse(readFileSync(DATA, "utf8")) as { startups: Startup[] };

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x27;/g, "'")
    .replace(/&mdash;/g, "—")
    .replace(/&rsquo;/g, "’");

const text = (html: string) =>
  decode(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " "),
  ).trim();

async function fetchPage(url: string) {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return { url: res.url || url, status: res.status, body: "" };
    return { url: res.url || url, status: res.status, body: text((await res.text()).slice(0, 500_000)) };
  } catch {
    return { url, status: 0, body: "" };
  }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function mentionOf(body: string, name: string) {
  if (!body) return "";
  const full = new RegExp(esc(name), "i");
  const first = name.split(/\s+/)[0];
  const partial = new RegExp(`\\b${esc(first)}\\b`, "i");
  for (const raw of body.split(/(?<=[.!?])\s+|\n/)) {
    const s = raw.replace(/\s+/g, " ").trim();
    if (s.length < 25 || s.length > 320) continue;
    if (full.test(s)) return s;
    if (first.length > 3 && partial.test(s) && /\b(co-?founder|founder|ceo|cto|coo|chief|built|started|founded|leads|heads)\b/i.test(s)) {
      return s;
    }
  }
  return "";
}

const PATHS = ["/about", "/team", "/company", "/about-us", "/our-team", "/people"];

let cursor = 0;
let done = 0;
const stats = { teamPages: 0, mentions: 0, retried: 0, recovered: 0 };

async function work() {
  while (cursor < dataset.startups.length) {
    const s = dataset.startups[cursor++];

    if (!s.source || s.source.status !== 200) {
      stats.retried++;
      for (const candidate of [`https://www.${s.domain}`, `http://${s.domain}`, `http://www.${s.domain}`]) {
        const page = await fetchPage(candidate);
        if (page.status === 200 && page.body.length > 300) {
          s.source = { url: page.url, status: 200, title: s.name, fetchedAt: new Date().toISOString() };
          stats.recovered++;
          break;
        }
      }
    }

    for (const path of PATHS) {
      const page = await fetchPage(`https://${s.domain}${path}`);
      if (page.status !== 200 || page.body.length < 300) continue;
      const hits = s.people.map((p) => mentionOf(page.body, p.name)).filter(Boolean);
      if (!hits.length) continue;
      s.teamPage = { url: page.url, status: 200, fetchedAt: new Date().toISOString() };
      stats.teamPages++;
      for (const person of s.people) {
        const mention = mentionOf(page.body, person.name);
        if (mention) {
          person.mention = mention;
          person.mentionUrl = page.url;
          person.onTeamPage = true;
          stats.mentions++;
        }
      }
      break;
    }

    done++;
    if (done % 10 === 0) {
      writeFileSync(DATA, `${JSON.stringify(dataset, null, 2)}\n`);
      console.log(`[founders] ${done}/${dataset.startups.length} · team pages ${stats.teamPages} · mentions ${stats.mentions}`);
    }
  }
}

await Promise.all(Array.from({ length: 4 }, work));
writeFileSync(DATA, `${JSON.stringify(dataset, null, 2)}\n`);
console.log("[founders] done", stats);
