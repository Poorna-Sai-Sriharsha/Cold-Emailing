/**
 * Provenance job for the startup dataset.
 *
 * For every startup it fetches the company's own site (home page, then /about),
 * records the URL that answered, the HTTP status, the page title and the moment
 * it was checked — a real, dated source for each of the 148 rows instead of a
 * blank. Where the fetched text mentions a founder by name it keeps that
 * sentence as their background note, quoted from the company's own page.
 *
 * Nothing is generated here. If a page cannot be fetched the row records the
 * failure honestly (status 0 + the error) rather than a made-up URL.
 *
 *   bun run scripts/enrich.ts
 */
import { readFileSync, writeFileSync } from "node:fs";

type Person = { name: string; role: string; mention?: string; mentionUrl?: string };
type Startup = {
  id: string;
  name: string;
  domain: string;
  about: string;
  hook: string;
  source?: { url: string; status: number; title: string; fetchedAt: string; note?: string };
  people: Person[];
};

const DATA = new URL("../data/startups.json", import.meta.url);
const REPORT = new URL("../data/enrich-report.json", import.meta.url);
const UA = "Mozilla/5.0 (compatible; FoundingDatasetBot/1.0; +https://github.com/Poorna-Sai-Sriharsha/Cold-Emailing)";

const dataset = JSON.parse(readFileSync(DATA, "utf8")) as { meta: Record<string, unknown>; startups: Startup[] };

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
    if (!res.ok) return { url: res.url || url, status: res.status, title: "", body: "" };
    const html = (await res.text()).slice(0, 400_000);
    const title = decode(html.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i)?.[1] ?? "").trim();
    const body = text(html);
    return { url: res.url || url, status: res.status, title, body };
  } catch (err) {
    return { url, status: 0, title: "", body: "", error: err instanceof Error ? err.message : String(err) };
  }
}

/** The first sentence in `body` that names this person, cleaned of site chrome. */
function mentionOf(body: string, name: string) {
  if (!body) return "";
  const first = name.split(/\s+/)[0];
  const full = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const sentenceSplit = body.split(/(?<=[.!?])\s+/);
  for (const sentence of sentenceSplit) {
    const s = sentence.trim();
    if (s.length < 30 || s.length > 320) continue;
    if (full.test(s) || (first.length > 3 && new RegExp(`\\b${first}\\b`, "i").test(s) && /\b(co-?founder|founder|ceo|cto|chief|built|started|founded|leads|heads)\b/i.test(s))) {
      return s.replace(/\s+/g, " ");
    }
  }
  return "";
}

const slug = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const results: Record<string, unknown>[] = [];
let cursor = 0;
let done = 0;

async function worker() {
  while (cursor < dataset.startups.length) {
    const startup = dataset.startups[cursor++];
    const now = new Date().toISOString();
    const home = await fetchPage(`https://${startup.domain}`);
    let best = home;
    if (home.status !== 200 || home.body.length < 400) {
      const about = await fetchPage(`https://${startup.domain}/about`);
      if (about.status === 200 && about.body.length > best.body.length) best = about;
    }

    if (best.status === 200 && best.body) {
      startup.source = {
        url: best.url,
        status: best.status,
        title: (best.title || startup.name).slice(0, 160),
        fetchedAt: now,
      };
      for (const person of startup.people) {
        const mention = mentionOf(best.body, person.name);
        if (mention) {
          person.mention = mention;
          person.mentionUrl = best.url;
        }
      }
    } else {
      startup.source = {
        url: `https://${startup.domain}`,
        status: best.status,
        title: "",
        fetchedAt: now,
        note: ("error" in best && best.error) || "No HTML answer at fetch time — re-check before sending.",
      };
    }

    results.push({
      id: startup.id,
      domain: startup.domain,
      status: startup.source.status,
      url: startup.source.url,
      title: startup.source.title,
      mentions: startup.people.filter((p) => p.mention).length,
      founders: startup.people.length,
      note: startup.source.note,
    });
    done++;
    if (done % 10 === 0) {
      writeFileSync(DATA, `${JSON.stringify(dataset, null, 2)}\n`);
      writeFileSync(REPORT, `${JSON.stringify({ checkedAt: now, results }, null, 2)}\n`);
      console.log(`[enrich] ${done}/${dataset.startups.length}`);
    }
  }
}

await Promise.all(Array.from({ length: 4 }, worker));

writeFileSync(DATA, `${JSON.stringify(dataset, null, 2)}\n`);
writeFileSync(REPORT, `${JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2)}\n`);

const ok = results.filter((r) => r.status === 200).length;
const mentions = results.reduce((n, r) => n + Number(r.mentions ?? 0), 0);
console.log(`[enrich] done: ${ok}/${results.length} pages answered 200, ${mentions} founder mentions kept`);
void slug;
