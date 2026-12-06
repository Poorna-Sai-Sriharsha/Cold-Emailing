/**
 * Shapes of every API response the UI reads. They mirror the rows the server
 * and the Worker return; keeping them here means one contract for both.
 */
export type User = { id: string; name: string; email: string; created_at: string };

export type Reason = {
  kind: string;
  label: string;
  detail: string;
  points: number;
};

export type Startup = {
  id: string;
  name: string;
  domain: string;
  city: string;
  sector: string;
  stage: string;
  size: string;
  founded: number;
  hiring: boolean;
  tags: string[];
  about: string;
  hook: string;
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
  smtp: { host: string; port: number; secure: boolean; user: string; pass: string; fromName: string; fromEmail: string };
  ai: { enabled: boolean; provider: "ollama" | "openai-compatible"; baseUrl: string; model: string };
  template: { subject: string; body: string } | null;
  hasPass?: boolean;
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

export type Counts = { drafts: number; sent: number };

export type Bootstrap = {
  user: User;
  profile: Profile | null;
  settings: Settings;
  campaign: Campaign | null;
  campaigns: Campaign[];
  taxonomy: { sectors: string[]; cities: string[]; stages: string[] };
  dataset: { startups: number; founders: number; version: string; notes: string; sourcing: string[] };
  counts: Counts;
};

/** A row in the ranked list. `reasons` is what the UI shows as the why. */
export type PersonCard = {
  id: string;
  name: string;
  role: string;
  email: string | null;
  emailStatus: string;
  emailSourceUrl?: string | null;
  emailVia?: string | null;
  score: number;
  reasons: Reason[];
  background?: {
    mention: string;
    mentionUrl: string;
    source: { url: string; title: string | null; status: number | null; fetchedAt: string | null } | null;
  };
  startup: Startup;
  draft: { id: string; status: string } | null;
  contact: { id: string; status: string; sent_at: string } | null;
  source?: string;
};

export type Check = { label: string; state: "pass" | "warn" | "fail"; detail: string };

export type Draft = {
  id: string;
  person_id: string;
  subject: string;
  body: string;
  connection_line: string;
  grounding: string[];
  source: string;
  status: string;
  created_at: string;
  campaign_id: string | null;
  campaign?: string | null;
  person: { id: string; name: string; role: string; email: string | null };
  startup: Startup;
  score: number;
  reasons: Reason[];
  checks: { checks: Check[]; score: number };
};

/** A pattern guess at an address. Never presented as verified on its own. */
export type Candidate = { address: string; pattern: string; rank: number; note: string };

/** An address read off a public page or a GitHub commit, with its source URL. */
export type FoundAddress = {
  address: string;
  via: "page" | "github";
  sourceUrl: string;
  sourceLabel: string;
  role: boolean;
  authorName?: string;
  nearName?: string;
};

export type DiscoverySummary = {
  checkedAt: string;
  pages: number;
  pagesOk: number;
  github: { org: string; repos: number; commits: number; rateLimited: boolean } | null;
};

export type PersonDetail = PersonCard & {
  drafts: { id: string; subject: string; status: string; created_at: string }[];
  contacts: { id: string; status: string; sent_at: string; actual_to: string }[];
  candidates: Candidate[];
  found: FoundAddress[];
  discovery: DiscoverySummary | null;
  groundLine: { text: string; used: string[] };
};

export type VerifyResult = {
  address: string;
  status: string;
  syntax: boolean;
  role: boolean;
  mx: string[];
  checks: Check[];
  cost: string;
  costModel: { step: string; unit: string; per1000: string; note: string }[];
};

export type OutreachContact = {
  id: string;
  person_id: string;
  intended_to: string;
  actual_to: string;
  subject: string;
  body: string;
  status: string;
  transport: string;
  token: string;
  sent_at: string;
  opened_at: string | null;
  clicked_at: string | null;
  replied_at: string | null;
  bounced_at: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  step: number;
  error: string | null;
  person_name: string;
  person_role: string;
  startup_name: string;
  startup_city: string;
  sector: string;
  events: { kind: string; detail: string; at: string }[];
};

export type Outreach = { contacts: OutreachContact[] };

export type DueFollowup = {
  contact_id: string;
  sent_at: string;
  intended_to: string;
  person_name: string;
  person_email: string | null;
  startup_name: string;
  campaign_name: string;
  followup_days: number;
  days_since: number;
};

export type Stats = {
  sent: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
  failed: number;
  drafts: number;
  dueFollowups: number;
  openRate: number;
  replyRate: number;
  activity: { kind: string; detail: string; at: string; person_name?: string; startup_name?: string }[];
};
