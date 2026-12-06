/**
 * The ranking. A founder's score is the sum of the points from every overlap
 * with the user's profile — sector, city, stack, interests, stage, hiring — and
 * each overlap carries the sentence the UI shows as the reason. No fact, no
 * points: an unrelated founder scores 0 and sorts last on purpose.
 */
import type { Profile } from "./db.ts";

export type StartupRow = {
  id: string;
  name: string;
  domain: string;
  city: string;
  sector: string;
  stage: string;
  founded: number;
  size: string;
  hiring: number;
  tags: string;
  about: string;
  hook: string;
  source_url?: string | null;
  source_title?: string | null;
  source_status?: number | null;
  source_fetched_at?: string | null;
  discovery?: string | null;
  discovery_at?: string | null;
};

export type PersonRow = {
  id: string;
  startup_id: string;
  name: string;
  role: string;
  email: string | null;
  email_status: string;
  email_pattern: string | null;
  email_checked_at: string | null;
  email_source_url?: string | null;
  email_via?: string | null;
  source?: string | null;
  mention?: string | null;
  mention_url?: string | null;
};

export type Reason = {
  kind: "sector" | "city" | "stack" | "interest" | "stage" | "hiring" | "industry" | "weak";
  label: string;
  detail: string;
  points: number;
};

const norm = (s: string) => s.toLowerCase().trim();

const words = (s: string) =>
  norm(s)
    .split(/[^a-z0-9+#.]+/)
    .filter((w) => w.length > 2);

/**
 * Every point here maps to a fact that exists in the profile or the startup
 * record. Nothing is inferred and nothing is invented — the same facts are
 * later used to ground the email, so the "why matched" chips and the email
 * sentence always agree.
 */
export function scorePerson(profile: Profile, _person: PersonRow, startup: StartupRow) {
  const reasons: Reason[] = [];
  const tags: string[] = JSON.parse(startup.tags || "[]");
  const profileSkills = profile.skills.map(norm);
  const sectors = profile.sectors.map(norm);
  const cities = profile.cities.map(norm);
  const stages = profile.stages.map(norm);

  // 1. Sector: the user said they want to work in this sector.
  if (sectors.includes(norm(startup.sector))) {
    reasons.push({
      kind: "sector",
      label: `${startup.sector} is on your list`,
      detail: `${startup.name} is a ${startup.sector.toLowerCase()} company.`,
      points: 28,
    });
  }

  // 2. City: same city as the user, or a city they said they want.
  if (cities.includes(norm(startup.city)) || norm(profile.location) === norm(startup.city)) {
    reasons.push({
      kind: "city",
      label: `Also in ${startup.city}`,
      detail: `You are in ${profile.location || startup.city}. No move required for a coffee.`,
      points: 22,
    });
  }

  // 3. Stack overlap: skills in the profile appear in the startup's tech tags.
  const stackHits = profileSkills.filter((s) => tags.some((t) => norm(t) === s || norm(t).includes(s)));
  if (stackHits.length) {
    reasons.push({
      kind: "stack",
      label: `${stackHits.length} shared ${stackHits.length === 1 ? "technology" : "technologies"}`,
      detail: `You work in ${stackHits.join(", ")}; their stack includes it.`,
      points: Math.min(21, stackHits.length * 7),
    });
  }

  // 4. Interest overlap: free-text interests vs. what the startup does.
  const haystack = `${startup.about} ${startup.hook} ${tags.join(" ")}`.toLowerCase();
  const interestHits = profile.interests.filter((i) => words(i).some((w) => haystack.includes(w)));
  if (interestHits.length) {
    reasons.push({
      kind: "interest",
      label: `You follow ${interestHits.slice(0, 2).join(" and ")}`,
      detail: `Their work touches ${interestHits.slice(0, 2).join(" and ")}.`,
      points: Math.min(12, interestHits.length * 5),
    });
  }

  // 5. Stage preference.
  if (stages.some((s) => norm(startup.stage).includes(s) || s.includes(norm(startup.stage)))) {
    reasons.push({
      kind: "stage",
      label: `Stage fits what you asked for`,
      detail: `${startup.name} is at ${startup.stage.toLowerCase()} — ${profile.stages.join(", ")} was your range.`,
      points: 8,
    });
  }

  // 6. Explicitly hiring — a tiebreaker, not a reason to be relevant. It only
  // adds points once something else already connects you, so an unrelated
  // founder still ranks at zero instead of being propped up by a field that is
  // true for almost every startup.
  if (startup.hiring && reasons.length > 0) {
    reasons.push({
      kind: "hiring",
      label: "Open to hiring",
      detail: `${startup.name} is actively growing its team.`,
      points: 3,
    });
  }

  // 7. Industry adjacency: a company on the CV is in the same sector.
  const sameIndustry = profile.experience.find((e) => {
    const company = norm(e.company);
    return company.length > 2 && haystack.includes(company);
  });
  if (sameIndustry) {
    reasons.push({
      kind: "industry",
      label: `You've worked with ${sameIndustry.company}`,
      detail: `Their work is close to what you did as ${sameIndustry.role}.`,
      points: 10,
    });
  }

  const raw = reasons.reduce((sum, r) => sum + r.points, 0);
  const score = Math.max(0, Math.min(100, Math.round(raw)));

  if (score < 25) {
    reasons.push({
      kind: "weak",
      label: "Few things in common",
      detail: "Ranked low on purpose — nothing in your profile connects to this one.",
      points: 0,
    });
  }

  reasons.sort((a, b) => b.points - a.points);
  return { score, reasons };
}

export function rankAll(profile: Profile, people: PersonRow[], startups: Map<string, StartupRow>) {
  return people
    .map((person) => {
      const startup = startups.get(person.startup_id)!;
      const { score, reasons } = scorePerson(profile, person, startup);
      return { person, startup, score, reasons };
    })
    .sort((a, b) => b.score - a.score || a.startup.name.localeCompare(b.startup.name));
}
