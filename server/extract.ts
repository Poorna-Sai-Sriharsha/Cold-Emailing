import type { Profile } from "./db.ts";

/**
 * CV extraction with no model and no API key: structure first, then a small
 * vocabulary of things that matter. If a local model is running the UI also
 * offers "refine with model", but this path always works.
 */

const SKILLS = [
  "javascript","typescript","react","next.js","vue","svelte","node.js","express","python","django","flask","fastapi",
  "go","golang","rust","java","kotlin","swift","c++","c#",".net","ruby","rails","php","sql","postgres","postgresql",
  "mysql","mongodb","redis","kafka","docker","kubernetes","aws","gcp","azure","terraform","graphql","rest","grpc",
  "tailwind","figma","react native","flutter","android","ios","pytorch","tensorflow","pandas","numpy","llm","rag",
  "langchain","openai","langgraph","supabase","firebase","prisma","drizzle","websockets","ci/cd","linux","git",
];

const SECTIONS = [
  { key: "education", words: ["education", "academics", "academic background", "qualifications"] },
  { key: "experience", words: ["experience", "work experience", "employment", "professional experience", "internships"] },
  { key: "projects", words: ["projects", "selected projects", "personal projects"] },
  { key: "skills", words: ["skills", "technical skills", "tech stack", "technologies"] },
  { key: "achievements", words: ["achievements", "awards", "honours", "honors"] },
];

const DEGREE = /\b(b\.?tech|b\.?e\.?|b\.?sc|m\.?tech|m\.?sc|mba|bca|mca|bachelor|master|ph\.?d)\b/i;
const SCHOOL = /\b(iit|nit|iiit|bits|university|college|institute|school of)\b/i;
const YEARS = /\b(19|20)\d{2}\b/;

export function parseCv(text: string): { profile: Partial<Profile>; notes: string[] } {
  const notes: string[] = [];
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ");
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  const lower = clean.toLowerCase();

  // Email / phone / links
  const email = clean.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0] ?? "";
  const phone = clean.match(/(?:\+91[\s-]?)?[6-9]\d{9}/)?.[0] ?? "";
  const links = {
    linkedin: clean.match(/https?:\/\/(?:www\.)?linkedin\.com\/[^\s)]+/i)?.[0] ?? "",
    github: clean.match(/https?:\/\/(?:www\.)?github\.com\/[^\s)]+/i)?.[0] ?? "",
    portfolio: "",
  };
  const otherLink = clean.match(/https?:\/\/(?!.*(?:linkedin|github))[^\s)]+/i)?.[0] ?? "";
  if (otherLink) links.portfolio = otherLink;

  // Name: first line that looks like a name.
  const name =
    lines.slice(0, 4).find((l) => /^[A-Za-z][A-Za-z .'-]{2,40}$/.test(l) && !/resume|curriculum/i.test(l)) ?? "";

  // Headline: a line after the name with a role-ish word.
  const headline =
    lines.slice(0, 8).find((l) => /(student|engineer|developer|designer|analyst|intern|graduate)/i.test(l) && l !== name) ??
    "";

  // Section slices
  let current = "header";
  const buckets: Record<string, string[]> = {};
  for (const line of lines) {
    const asSection = SECTIONS.find((s) => s.words.some((w) => line.toLowerCase().replace(/[^a-z /]/g, "").trim() === w));
    if (asSection) {
      current = asSection.key;
      buckets[current] ??= [];
      continue;
    }
    (buckets[current] ??= []).push(line);
  }

  // Education
  const education: Profile["education"] = [];
  const eduLines = [...(buckets.education ?? []), ...lines.filter((l) => SCHOOL.test(l) && DEGREE.test(l))];
  for (const line of eduLines.slice(0, 6)) {
    if (!SCHOOL.test(line) && !DEGREE.test(line)) continue;
    const parts = line.split(/[,|]/).map((x) => x.trim()).filter(Boolean);
    const school = (parts.find((x) => SCHOOL.test(x)) ?? parts[0] ?? line).trim();
    const degreeMatch = line.match(DEGREE);
    const yearsMatch = line.match(/\b(19|20)\d{2}\s*[–-]?\s*((19|20)\d{2})?/);
    if (!education.some((e) => e.school.toLowerCase() === school.toLowerCase())) {
      education.push({
        school,
        degree: degreeMatch ? degreeMatch[0] : "",
        field: /computer|cs\b|information|electrical|mechanical|design/i.test(line)
          ? (line.match(/computer science|information technology|electrical|mechanical|design/i)?.[0] ?? "")
          : "",
        years: yearsMatch ? yearsMatch[0].replace(/\s+/g, "") : "",
      });
    }
  }

  // Experience: lines with a year range or an "at Company" pattern. If the CV
  // has no work heading (people paste profiles without one), fall back to the
  // whole document rather than returning nothing.
  const experience: Profile["experience"] = [];
  const expLines = (buckets.experience?.length ? buckets.experience : lines).flatMap((l) =>
    l.split(/\s*;\s*/).filter(Boolean),
  );
  for (const line of expLines.slice(0, 12)) {
    if (line.length < 8 || line.length > 160) continue;
    if (!YEARS.test(line) && !/ at |intern|engineer|developer|founder/i.test(line)) continue;
    const [left, right] = line.split(/\s+[–|@]\s+|\s+at\s+/);
    if (!left) continue;
    const years = line.match(/(19|20)\d{2}\s*[–-]?\s*((19|20)\d{2}|present|now)?/i)?.[0] ?? "";
    experience.push({
      company: (right ?? "").split(/[,|(]/)[0].trim(),
      role: left.split(/[,|(]/)[0].trim(),
      years: years.replace(/\s+/g, ""),
      note: "",
    });
  }
  const dedupedExperience = experience
    .filter((e) => e.company && e.company.length > 1)
    .filter((e, i, arr) => e.role && arr.findIndex((x) => x.role === e.role && x.company === e.company) === i)
    .slice(0, 5);

  // Skills — escape every regex metacharacter, c++ would otherwise throw.
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const skills = SKILLS.filter((s) =>
    new RegExp(`(^|[^a-z0-9+#.])${esc(s)}([^a-z0-9+#]|$)`, "i").test(lower),
  );
  if (!skills.length) notes.push("No known technologies found — add them by hand, matching depends on them.");

  // City
  const CITIES = ["Bengaluru","Bangalore","Mumbai","Delhi","New Delhi","Gurugram","Noida","Hyderabad","Chennai","Pune","Ahmedabad","Jaipur","Indore","Kolkata","Kochi","Remote"];
  const cityHit = CITIES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(clean));
  const location = cityHit === "Bangalore" ? "Bengaluru" : cityHit ?? "";

  if (!email) notes.push("No email found in the CV.");
  if (!education.length) notes.push("Could not read an education block — fill it in below.");
  if (!dedupedExperience.length) notes.push("Could not read a work section — that is fine for a student.");
  notes.push("Facts are extracted from text only. Check every field before saving.");

  return {
    profile: {
      name,
      headline: headline || (education[0]?.degree ? `${education[0].degree} student` : ""),
      email,
      phone,
      location,
      education,
      experience: dedupedExperience,
      skills: skills.map(prettySkill),
      links,
      summary: "",
      sample: false,
    },
    notes,
  };
}

function prettySkill(s: string) {
  const map: Record<string, string> = {
    javascript: "JavaScript", typescript: "TypeScript", react: "React", "next.js": "Next.js", "node.js": "Node.js",
    python: "Python", go: "Go", golang: "Go", rust: "Rust", sql: "SQL", postgres: "Postgres", postgresql: "Postgres",
    mongodb: "MongoDB", redis: "Redis", kafka: "Kafka", docker: "Docker", kubernetes: "Kubernetes", aws: "AWS",
    gcp: "GCP", azure: "Azure", graphql: "GraphQL", "react native": "React Native", flutter: "Flutter",
    pytorch: "PyTorch", tensorflow: "TensorFlow", llm: "LLM", "ci/cd": "CI/CD",
  };
  return map[s.toLowerCase()] ?? s.replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function extractTextFromUpload(name: string, bytes: Uint8Array): Promise<string> {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join("\n") : text;
  }
  if (lower.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return result.value;
  }
  return new TextDecoder().decode(bytes);
}
