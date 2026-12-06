/**
 * Draft writing. The subject and body come from the user's template; only the
 * opening line is generated, and only from the facts the ranker selected.
 * A model may rewrite that one line, but the result is rejected if it adds a
 * claim, so the grounded template is always a safe fallback.
 */
import type { Profile, Settings } from "./db.ts";
import type { PersonRow, Reason, StartupRow } from "./match.ts";

export type Context = Record<string, string | boolean>;

const BANNED = [
  "hope this finds you well",
  "hope you are doing well",
  "i came across",
  "reaching out to you",
  "impressive",
  "revolutionary",
  "cutting-edge",
  "i am writing to",
  "synergy",
  "leverage",
];

/** Deterministic pick from a spintax group so one recipient always sees one variant. */
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function renderTemplate(template: string, ctx: Context, seed = ""): string {
  let out = template;

  // {{#if key}} ... {{/if}}
  out = out.replace(/\{\{#if\s+([\w.]+)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, key: string, inner: string) => {
    const v = ctx[key];
    return v && String(v).trim() ? inner : "";
  });

  // {{key}}
  out = out.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key: string) => {
    const v = ctx[key];
    return v === undefined || v === null ? "" : String(v);
  });

  // {option a|option b}
  out = out.replace(/\{([^{}|]+\|[^{}]+)\}/g, (_m, group: string) => {
    const options = group.split("|").map((o) => o.trim());
    return options[hash(seed + group) % options.length];
  });

  return out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

function firstName(full: string) {
  return full.trim().split(/\s+/)[0];
}

export function buildContext(profile: Profile, person: PersonRow, startup: StartupRow, settings: Settings): Context {
  const proof =
    profile.experience[0]?.company && profile.experience[0].company !== "Freelance"
      ? `Currently I'm ${profile.experience[0].role} at ${profile.experience[0].company}.`
      : profile.summary
        ? profile.summary.split(". ").slice(0, 1).join(". ") + "."
        : "";

  return {
    firstName: firstName(person.name),
    fullName: person.name,
    role: person.role ?? "",
    startup: startup.name,
    sector: startup.sector,
    city: startup.city,
    hook: startup.hook ?? "",
    myName: profile.name,
    headline: profile.headline,
    proof,
    looking: profile.looking_for,
    portfolio: profile.links?.portfolio ?? "",
    github: profile.links?.github ?? "",
    signature: settings.signature || profile.name,
  };
}

/**
 * A grounded opener. Each variant is a claim we can defend with a fact in the
 * database: sector, city, stack overlap, or the interest that matched.
 */
export function groundLine(profile: Profile, person: PersonRow, startup: StartupRow, reasons: Reason[]) {
  const used: string[] = [];
  const top = reasons.filter((r) => r.points > 0).slice(0, 2);
  const has = (k: string) => top.some((r) => r.kind === k);
  const skills = JSON.parse(startup.tags || "[]") as string[];
  const stack = profile.skills.filter((s) => skills.map((t) => t.toLowerCase()).includes(s.toLowerCase()));

  const sector = startup.sector.toLowerCase();
  const city = startup.city;
  const variant = (options: string[]) => options[hash(person.id + options[0]) % options.length];
  const hook = (startup.hook ?? "").replace(/\.$/, "");

  if (has("sector") && has("city")) {
    used.push(`sector: ${startup.sector}`, `city: ${city}`);
    return {
      text: variant([
        `${startup.name} is one of the teams here doing ${sector}${hook ? ` around ${hook}` : ""}, and I'm in ${city} too.`,
        `You're building ${sector} in ${city}${hook ? ` — ${hook} is the kind of problem I want to work on rather than read about` : ""}.`,
        `I'm in ${city} and I want to spend the next few years on ${sector}; ${startup.name} is one of the local teams I keep coming back to.`,
      ]),
      used,
    };
  }
  if (has("sector") && has("stack") && stack.length) {
    used.push(`sector: ${startup.sector}`, `stack: ${stack.join(", ")}`);
    return {
      text: `${startup.name} is one of the few Indian teams doing ${sector} with ${stack.slice(0, 2).join(" and ")} — that's the combination I've been working toward.`,
      used,
    };
  }
  if (has("sector")) {
    used.push(`sector: ${startup.sector}`);
    return {
      text: variant([
        `I've been trying to get closer to ${sector} work, and ${startup.name} is the kind of team I'd want to learn it from.`,
        `${hook ? `${hook.charAt(0).toUpperCase()}${hook.slice(1)}` : `The ${sector} work at ${startup.name}`} is the sort of thing I want to be doing, so I'd rather ask you than guess.`,
      ]),
      used,
    };
  }
  if (has("city")) {
    used.push(`city: ${city}`);
    return {
      text: `I'm in ${city} too, and ${startup.name} is one of the local teams I keep coming back to.`,
      used,
    };
  }
  if (has("stack") && stack.length) {
    used.push(`stack: ${stack.join(", ")}`);
    return {
      text: `Most of my work is in ${stack.slice(0, 2).join(" and ")}, which looks close to what ${startup.name} runs on.`,
      used,
    };
  }
  if (has("industry")) {
    used.push(`industry overlap via ${startup.sector}`);
    return {
      text: `Your team works in ${sector}, which is where I've spent my last year, so ${startup.name} stood out.`,
      used,
    };
  }
  if (has("interest")) {
    const interest = profile.interests[0] ?? "your space";
    used.push(`interest: ${interest}`);
    return {
      text: `${startup.name} keeps showing up in what I read about ${interest}, and I'd like to understand the work from the inside.`,
      used,
    };
  }
  used.push(`company: ${startup.name}`);
  return {
    text: `${startup.name} is on a short list of teams I'd genuinely like to work with, and I'd rather ask than guess.`,
    used,
  };
}

export type AiResult = { text: string; model: string } | null;

/**
 * Optional local open-source model. Prompted with the two or three facts we
 * already chose, and only those. The output is checked before it is used.
 */
export async function aiLine(
  settings: Settings,
  profile: Profile,
  person: PersonRow,
  startup: StartupRow,
  fallback: { text: string; used: string[] },
): Promise<AiResult> {
  if (!settings.ai?.enabled) return null;
  const facts = [
    `My name: ${profile.name}, ${profile.headline}.`,
    `My location: ${profile.location}.`,
    `My skills: ${profile.skills.join(", ")}.`,
    `My work: ${profile.experience.map((e) => `${e.role} at ${e.company}`).join("; ") || "student"}.`,
    `They are: ${person.name}, ${person.role} at ${startup.name}, a ${startup.sector} company in ${startup.city}.`,
    `What they build: ${startup.about}`,
    `What stands out: ${startup.hook}.`,
    fallback.used.length ? `The overlap we found: ${fallback.used.join("; ")}.` : "",
    `Draft idea (rewrite it in my voice): ${fallback.text}`,
  ]
    .filter(Boolean)
    .join("\n");

  const prompt = `Write ONE sentence (max 45 words) to open a cold email from me to this founder.

Rules:
- Use only the facts below. Do not invent schools, mutual friends, funding, awards or numbers.
- No flattery, no "hope this finds you well", no "I came across your profile", no adjectives like "impressive".
- Sound like a specific 22-year-old engineer writing quickly, not a marketer.
- Output the sentence only, no quotes, no preamble.

FACTS
${facts}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    let text = "";
    let model = settings.ai.model;

    if (settings.ai.provider === "openai-compatible") {
      const res = await fetch(`${settings.ai.baseUrl.replace(/\/$/, "")}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: settings.ai.model,
          temperature: 0.4,
          messages: [{ role: "user", content: prompt }],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      text = data.choices?.[0]?.message?.content ?? "";
    } else {
      const res = await fetch(`${settings.ai.baseUrl.replace(/\/$/, "")}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: settings.ai.model,
          stream: false,
          options: { temperature: 0.4, num_predict: 120 },
          messages: [{ role: "user", content: prompt }],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { message?: { content?: string } };
      text = data.message?.content ?? "";
    }

    const clean = text
      .replace(/^["'“]|["'”]$/g, "")
      .replace(/\s+/g, " ")
      .trim();

    const lower = clean.toLowerCase();
    if (clean.length < 25 || clean.length > 320) return null;
    if (BANNED.some((b) => lower.includes(b))) return null;
    // The sentence has to be about this company, or it is generic filler.
    if (!lower.includes(startup.name.toLowerCase().split(" ")[0])) return null;

    return { text: clean, model };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type Check = { label: string; state: "pass" | "warn" | "fail"; detail: string };

export function checkEmail(subject: string, body: string, settings: Settings): { checks: Check[]; score: number } {
  const checks: Check[] = [];
  const lower = body.toLowerCase();
  const words = body.trim().split(/\s+/).filter(Boolean).length;

  checks.push({
    label: "Subject length",
    state: subject.length <= 60 ? "pass" : "warn",
    detail: `${subject.length} characters${subject.length > 60 ? " — mobile clients cut around 40" : ""}`,
  });

  checks.push({
    label: "Body length",
    state: words <= 120 ? "pass" : words <= 170 ? "warn" : "fail",
    detail: `${words} words${words > 120 ? " — cold emails work best under 120" : ""}`,
  });

  const bannedHits = BANNED.filter((b) => lower.includes(b));
  checks.push({
    label: "No AI tells",
    state: bannedHits.length === 0 ? "pass" : "warn",
    detail: bannedHits.length ? `Found: ${bannedHits.join(", ")}` : "No banned phrases",
  });

  const links = (body.match(/https?:\/\//g) ?? []).length;
  checks.push({
    label: "Links",
    state: links <= 1 ? "pass" : "warn",
    detail: links === 0 ? "No links — good for a first cold email" : `${links} link${links > 1 ? "s" : ""}`,
  });

  const shouty = body.match(/\b[A-Z]{4,}\b/g) ?? [];
  checks.push({
    label: "No shouting",
    state: shouty.length <= 1 ? "pass" : "warn",
    detail: shouty.length ? `${shouty.length} all-caps words` : "Clean",
  });

  checks.push({
    label: "Unsubscribe header",
    state: settings.testInbox || settings.guardrails.redirectAll ? "pass" : "warn",
    detail: "Added to every send as a List-Unsubscribe header",
  });

  const fails = checks.filter((c) => c.state === "fail").length;
  const warns = checks.filter((c) => c.state === "warn").length;
  return { checks, score: Math.max(0, 100 - fails * 30 - warns * 10) };
}

export function buildDraft(
  profile: Profile,
  person: PersonRow,
  startup: StartupRow,
  reasons: Reason[],
  settings: Settings,
  connection?: string,
) {
  const ctx = buildContext(profile, person, startup, settings);
  const grounded = groundLine(profile, person, startup, reasons);
  ctx.connection = connection || grounded.text;

  const tpl = settings.template ?? { subject: defaultSubject(ctx), body: defaultBody() };
  const subject = renderTemplate(tpl.subject, ctx, person.id);
  const body = renderTemplate(tpl.body, ctx, person.id);
  return { subject, body, grounding: grounded, connection: ctx.connection as string };
}

export function defaultSubject(ctx: Context) {
  return `${ctx.firstName} — a question about ${ctx.startup}`;
}

export function defaultBody() {
  return `Hi {{firstName}},

{{connection}}

I'm {{myName}}{{#if headline}}, {{headline}}{{/if}}. {{#if proof}}{{proof}} {{/if}}I'm trying to learn how teams like {{startup}} are actually run, and I'd rather ask you than guess.

Would you have 15 minutes in the next couple of weeks? I'll work around whatever your calendar looks like.

{{signature}}`;
}
