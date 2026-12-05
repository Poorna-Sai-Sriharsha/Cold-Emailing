import { readFileSync } from "node:fs";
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
  people: { name: string; role: string }[];
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

export function seedDatabase() {
  const seedPath = new URL("../data/startups.json", import.meta.url);
  const seed = JSON.parse(readFileSync(seedPath, "utf8")) as {
    startups: SeedStartup[];
    meta: { version: string };
  };

  const upsertStartup = db.query(`
    INSERT INTO startups (id, name, domain, city, sector, stage, founded, size, hiring, tags, about, hook)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, domain = excluded.domain, city = excluded.city, sector = excluded.sector,
      stage = excluded.stage, founded = excluded.founded, size = excluded.size, hiring = excluded.hiring,
      tags = excluded.tags, about = excluded.about, hook = excluded.hook
  `);

  // People are only inserted; user-edited email fields are never overwritten.
  const upsertPerson = db.query(`
    INSERT INTO people (id, startup_id, name, role)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET startup_id = excluded.startup_id, name = excluded.name, role = excluded.role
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
      );
      startups++;
      for (const p of s.people) {
        upsertPerson.run(`${s.id}:${slug(p.name)}`, s.id, p.name, p.role);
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
