/**
 * Loads data/startups.json into SQLite and gives a new workspace a sample
 * profile, so the app has something to rank on first sign-in. Re-running is
 * safe: startups and people are upserted, and found addresses only fill blanks.
 */
import { existsSync, readFileSync } from "node:fs";
import { db, getProfile, getSettings, saveProfile, saveSettings, SAMPLE_PROFILE, DEFAULT_SETTINGS } from "./db.ts";

type SeedStartup = {
  id: string;
  name: string;
  domain: string;
  city: string;
  sector: string;
  stage: string;
  founded: number;
  size: string;
  hiring: boolean;
  tags: string[];
  about: string;
  hook: string;
  source?: { url: string; status: number; title: string; fetchedAt: string };
  discovery?: unknown;
  discoveryAt?: string;
  people: {
    name: string;
    role: string;
    mention?: string;
    mentionUrl?: string;
    email?: string;
    emailSource?: { url: string; via: string; at: string };
  }[];
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

export function seedDatabase() {
  // The committed dataset carries no addresses. A local Discover run writes a
  // gitignored copy that includes them; prefer it when it exists so a fresh
  // local workspace shows what the pass found without publishing anyone's
  // address to the repository.
  const localPath = new URL("../data/startups.local.json", import.meta.url);
  const seedPath = existsSync(localPath) ? localPath : new URL("../data/startups.json", import.meta.url);
  const seed = JSON.parse(readFileSync(seedPath, "utf8")) as {
    startups: SeedStartup[];
    meta: { version: string };
  };

  const upsertStartup = db.query(`
    INSERT INTO startups (id, name, domain, city, sector, stage, founded, size, hiring, tags, about, hook,
                           source_url, source_title, source_status, source_fetched_at, discovery, discovery_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, domain = excluded.domain, city = excluded.city, sector = excluded.sector,
      stage = excluded.stage, founded = excluded.founded, size = excluded.size, hiring = excluded.hiring,
      tags = excluded.tags, about = excluded.about, hook = excluded.hook,
      source_url = excluded.source_url, source_title = excluded.source_title,
      source_status = excluded.source_status, source_fetched_at = excluded.source_fetched_at,
      discovery = COALESCE(excluded.discovery, startups.discovery),
      discovery_at = COALESCE(excluded.discovery_at, startups.discovery_at)
  `);

  // People are only inserted; user-edited email fields are never overwritten.
  // An address found by the Discover pass fills a blank, and never replaces a
  // choice the user already made.
  const upsertPerson = db.query(`
    INSERT INTO people (id, startup_id, name, role, mention, mention_url, email, email_status, email_source_url, email_via)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET startup_id = excluded.startup_id, name = excluded.name, role = excluded.role,
      mention = excluded.mention, mention_url = excluded.mention_url,
      email = COALESCE(people.email, excluded.email),
      email_status = CASE WHEN people.email IS NULL THEN excluded.email_status ELSE people.email_status END,
      email_source_url = COALESCE(people.email_source_url, excluded.email_source_url),
      email_via = COALESCE(people.email_via, excluded.email_via)
  `);

  let startups = 0;
  let people = 0;
  db.transaction(() => {
    for (const s of seed.startups) {
      upsertStartup.run(
        s.id,
        s.name,
        s.domain,
        s.city,
        s.sector,
        s.stage,
        s.founded,
        s.size,
        s.hiring ? 1 : 0,
        JSON.stringify(s.tags ?? []),
        s.about,
        s.hook,
        s.source?.url ?? null,
        s.source?.title ?? null,
        s.source?.status ?? null,
        s.source?.fetchedAt ?? null,
        s.discovery ? JSON.stringify(s.discovery) : null,
        s.discoveryAt ?? null,
      );
      startups++;
      for (const p of s.people) {
        upsertPerson.run(
          `${s.id}:${slug(p.name)}`,
          s.id,
          p.name,
          p.role,
          p.mention ?? null,
          p.mentionUrl ?? null,
          p.email ?? null,
          p.email ? "found" : "unknown",
          p.emailSource?.url ?? null,
          p.emailSource?.via ?? null,
        );
        people++;
      }
    }
  })();

  if (!getProfile()) saveProfile(SAMPLE_PROFILE);
  if (!getSettings().senderName) {
    const s = getSettings();
    saveSettings({
      ...DEFAULT_SETTINGS,
      ...s,
      senderName: SAMPLE_PROFILE.name,
      senderEmail: SAMPLE_PROFILE.email,
      testInbox: SAMPLE_PROFILE.email,
      signature: `${SAMPLE_PROFILE.name}\n${SAMPLE_PROFILE.links.portfolio}`,
    });
  }

  return { startups, people, version: seed.meta.version };
}
