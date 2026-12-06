/**
 * SQLite schema and the typed read/write helpers used by the routes.
 *
 * One file on disk (data/app.db, WAL) holds users, profile facts, settings,
 * campaigns, drafts, contacts and events. `migrate()` adds columns added after
 * the first release, so an existing database keeps working.
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const DB_PATH = process.env.DB_PATH ?? join(process.cwd(), "data", "app.db");
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS startups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT NOT NULL,
  city TEXT,
  sector TEXT,
  stage TEXT,
  founded INTEGER,
  size TEXT,
  hiring INTEGER DEFAULT 0,
  tags TEXT DEFAULT '[]',
  about TEXT,
  hook TEXT
);

CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  startup_id TEXT NOT NULL REFERENCES startups(id),
  name TEXT NOT NULL,
  role TEXT,
  email TEXT,
  email_status TEXT DEFAULT 'unknown',
  email_pattern TEXT,
  email_checked_at TEXT
);

CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subject TEXT,
  body TEXT,
  followup_days INTEGER DEFAULT 0,
  followup_subject TEXT,
  followup_body TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  connection_line TEXT,
  grounding TEXT DEFAULT '[]',
  source TEXT DEFAULT 'rules',
  status TEXT DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  draft_id TEXT,
  intended_to TEXT,
  actual_to TEXT,
  subject TEXT,
  body TEXT,
  status TEXT DEFAULT 'sent',
  transport TEXT DEFAULT 'captured',
  token TEXT NOT NULL,
  sent_at TEXT,
  opened_at TEXT,
  clicked_at TEXT,
  replied_at TEXT,
  bounced_at TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id TEXT,
  kind TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppression (
  email TEXT PRIMARY KEY,
  reason TEXT,
  at TEXT NOT NULL
);
`);

/* Additive migrations — an existing database keeps its data. */
function ensureColumn(table: string, column: string, ddl: string) {
  const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

ensureColumn("drafts", "campaign_id", "TEXT");
ensureColumn("contacts", "campaign_id", "TEXT");
ensureColumn("contacts", "step", "INTEGER DEFAULT 0");
ensureColumn("contacts", "error", "TEXT");
ensureColumn("people", "source", "TEXT DEFAULT 'dataset'");
/* Provenance: the company page each row was checked against, and the sentence
   that page used to introduce a founder. Added by scripts/enrich*.ts. */
ensureColumn("startups", "source_url", "TEXT");
ensureColumn("startups", "source_title", "TEXT");
ensureColumn("startups", "source_status", "INTEGER");
ensureColumn("startups", "source_fetched_at", "TEXT");
ensureColumn("people", "mention", "TEXT");
ensureColumn("people", "mention_url", "TEXT");
/* Provenance for an address the Discover pass read off a public page or a
   GitHub commit: the exact URL it came from, and which channel found it. */
ensureColumn("people", "email_source_url", "TEXT");
ensureColumn("people", "email_via", "TEXT");
ensureColumn("startups", "discovery", "TEXT");
ensureColumn("startups", "discovery_at", "TEXT");

/* ------------------------------------------------------------------ types */

export type User = { id: string; name: string; email: string; created_at: string };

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
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    fromName: string;
    fromEmail: string;
  };
  ai: {
    enabled: boolean;
    provider: "ollama" | "openai-compatible";
    baseUrl: string;
    model: string;
  };
  template: {
    subject: string;
    body: string;
  } | null;
};

export const DEFAULT_TEMPLATE = {
  subject: "{{firstName}} — a question about {{startup}}",
  body: `Hi {{firstName}},

{{connection}}

I'm {{myName}}{{#if headline}}, {{headline}}{{/if}}. {{#if proof}}{{proof}} {{/if}}I'm trying to learn how teams like {{startup}} are actually run, and I'd rather ask you than guess.

Would you have 15 minutes in the next couple of weeks? I'll work around whatever your calendar looks like.

{{signature}}`,
};

export const DEFAULT_FOLLOWUP = {
  subject: "Re: {{startup}} — following up once",
  body: `Hi {{firstName}},

Following up once in case my last note got buried. I'm not chasing a reply, but if you have one sentence on what {{startup}} looks for in an engineer right now, that would be worth more to me than a call.

{{signature}}`,
};

export const DEFAULT_SETTINGS: Settings = {
  senderName: "",
  senderEmail: "",
  signature: "",
  appUrl: process.env.APP_URL ?? "http://127.0.0.1:3001",
  testInbox: "",
  guardrails: { redirectAll: true, dailyCap: 25, delaySeconds: 45 },
  smtp: { host: "", port: 587, secure: false, user: "", pass: "", fromName: "", fromEmail: "" },
  ai: {
    enabled: true,
    provider: "ollama",
    baseUrl: process.env.OLLAMA_URL ?? "http://127.0.0.1:11434",
    model: process.env.OLLAMA_MODEL ?? "qwen2.5:7b-instruct",
  },
  template: null,
};

export const SAMPLE_PROFILE: Profile = {
  name: "Poorna",
  headline: "final-year CS student, Bengaluru",
  email: "poorna@example.com",
  phone: "",
  location: "Bengaluru",
  summary:
    "Final-year CS student at BMS College of Engineering. I build web apps (React, TypeScript, Python) and have shipped two side projects used by a few thousand students. Looking for a founding-engineer style role at an early-stage Indian startup.",
  education: [
    { school: "BMS College of Engineering", degree: "B.E.", field: "Computer Science", years: "2022–2026" },
  ],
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
  links: {
    linkedin: "https://linkedin.com/in/example",
    github: "https://github.com/example",
    portfolio: "https://example.dev",
  },
  tone: "warm, direct, no flattery",
  sample: true,
};

/* --------------------------------------------------------------- helpers */

export function getSettings(): Settings {
  const row = db.query("SELECT data FROM settings WHERE id = 1").get() as { data: string } | null;
  if (!row) {
    db.query("INSERT INTO settings (id, data) VALUES (1, ?)").run(JSON.stringify(DEFAULT_SETTINGS));
    return structuredClone(DEFAULT_SETTINGS);
  }
  return { ...DEFAULT_SETTINGS, ...JSON.parse(row.data) };
}

export function saveSettings(next: Settings) {
  db.query(
    "INSERT INTO settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
  ).run(JSON.stringify(next));
}

export function getProfile(): Profile | null {
  const row = db.query("SELECT data FROM profile WHERE id = 1").get() as { data: string } | null;
  return row ? (JSON.parse(row.data) as Profile) : null;
}

export function saveProfile(p: Profile) {
  db.query(
    "INSERT INTO profile (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
  ).run(JSON.stringify(p), new Date().toISOString());
}

export function logEvent(kind: string, detail: string, contactId: string | null = null) {
  db.query("INSERT INTO events (contact_id, kind, detail, at) VALUES (?, ?, ?, ?)").run(
    contactId,
    kind,
    detail,
    new Date().toISOString(),
  );
}

export function getCampaign(id: string): Campaign | null {
  return (db.query("SELECT * FROM campaigns WHERE id = ?").get(id) as Campaign | null) ?? null;
}

export function latestCampaign(): Campaign | null {
  return (db.query("SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 1").get() as Campaign | null) ?? null;
}

export function createCampaign(name: string, subject?: string | null, body?: string | null): Campaign {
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
  db.query(
    "INSERT INTO campaigns (id, name, subject, body, followup_days, followup_subject, followup_body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    campaign.id,
    campaign.name,
    campaign.subject,
    campaign.body,
    campaign.followup_days,
    campaign.followup_subject,
    campaign.followup_body,
    campaign.created_at,
  );
  return campaign;
}
