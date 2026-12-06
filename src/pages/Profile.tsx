/**
 * Your profile: CV or pasted-text extraction, then the editable fields the
 * ranker and the email writer read. Extraction only fills blanks, so a manual
 * edit is never overwritten by a later upload.
 */
import { useMemo, useRef, useState } from "react";
import { Upload, FileText, Sparkles, Plus, Trash2, Check, Loader2 } from "lucide-react";
import type { Ctx } from "../App";
import { api } from "../lib/api";
import type { Profile } from "../lib/types";
import { Button, Card, Field, Tags } from "../components/ui";

const EMPTY_PROFILE: Profile = {
  name: "",
  headline: "",
  email: "",
  phone: "",
  location: "",
  summary: "",
  education: [],
  experience: [],
  skills: [],
  interests: [],
  languages: [],
  sectors: [],
  cities: [],
  stages: [],
  looking_for: "",
  links: { linkedin: "", github: "", portfolio: "" },
  tone: "warm, direct, no flattery",
};

export default function ProfilePage({ ctx }: { ctx: Ctx }) {
  const { boot, reload, notify } = ctx;
  const [p, setP] = useState<Profile>(boot.profile ?? EMPTY_PROFILE);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [readInfo, setReadInfo] = useState<string>("");
  const [paste, setPaste] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setP((prev) => ({ ...prev, [key]: value }));

  const completeness = useMemo(() => {
    const checks = [
      Boolean(p.name),
      Boolean(p.headline),
      Boolean(p.email),
      Boolean(p.location),
      p.education.length > 0 || p.experience.length > 0,
      p.skills.length >= 3,
      p.sectors.length > 0,
      p.cities.length > 0,
      Boolean(p.summary) || Boolean(p.experience.length),
    ];
    return Math.round((checks.filter(Boolean).length / checks.length) * 100);
  }, [p]);

  async function save() {
    setSaving(true);
    try {
      await api("/api/profile", { method: "POST", body: JSON.stringify(p) });
      await reload();
      notify("Profile saved. Ranking updated.");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not save", "err");
    } finally {
      setSaving(false);
    }
  }

  async function parse(form: FormData | { text: string }) {
    setUploading(true);
    setNotes([]);
    try {
      const res =
        form instanceof FormData
          ? await api<{ extracted: Partial<Profile>; notes: string[]; chars: number; filename: string }>(
              "/api/profile/parse",
              { method: "POST", body: form },
            )
          : await api<{ extracted: Partial<Profile>; notes: string[]; chars: number; filename: string }>(
              "/api/profile/parse",
              { method: "POST", body: JSON.stringify(form), headers: { "content-type": "application/json" } },
            );

      setP((prev) => merge(prev, res.extracted));
      setNotes(res.notes);
      setReadInfo(`Read ${res.chars.toLocaleString()} characters from ${res.filename}`);
      notify("Facts extracted. Check them, then save.");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not read that file", "err");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="rise grid gap-6 xl:grid-cols-[1.6fr_1fr]">
      <div className="space-y-5">
        <header>
          <h1 className="text-[32px] leading-tight">Your background</h1>
          <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-muted">
            This is the only input that matters. The ranker compares these facts against each founder, and the email
            opener is written from the overlap — so anything missing here is a match the tool cannot see.
          </p>
        </header>

        {p.sample ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber/25 bg-ambersoft px-4 py-3">
            <Sparkles size={15} className="mt-0.5 shrink-0 text-amber" />
            <div className="text-[12.5px] leading-relaxed text-amber">
              This is a sample profile so you can click through the product immediately. Upload your CV to replace it,
              or clear the fields and type.
            </div>
          </div>
        ) : null}

        <Card className="p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[19px]">Start from your CV</h2>
              <p className="mt-0.5 text-[12.5px] text-muted">
                PDF, DOCX or plain text. Parsed locally on this machine — nothing is uploaded anywhere.
              </p>
            </div>
            <span className="hidden rounded-md bg-forestsoft px-2 py-1 text-[11px] text-forest sm:block">
              no API key
            </span>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (!file) return;
              const fd = new FormData();
              fd.append("file", file);
              void parse(fd);
            }}
            onClick={() => fileRef.current?.click()}
            className="mt-4 cursor-pointer rounded-xl border border-dashed border-line bg-paper/60 px-5 py-7 text-center transition hover:border-forest/30 hover:bg-forestsoft/40"
          >
            {uploading ? (
              <div className="flex items-center justify-center gap-2 text-[13px] text-muted">
                <Loader2 size={15} className="animate-spin" /> Reading…
              </div>
            ) : (
              <>
                <Upload size={18} className="mx-auto text-faint" />
                <p className="mt-2 text-[13px] text-ink2">Drop a file here, or click to choose</p>
                <p className="text-[11.5px] text-faint">.pdf · .docx · .txt</p>
              </>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,.txt,.md"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const fd = new FormData();
                fd.append("file", file);
                void parse(fd);
              }}
            />
          </div>

          <details className="mt-3 group">
            <summary className="cursor-pointer text-[12px] text-muted hover:text-ink">Or paste the text instead</summary>
            <div className="mt-2">
              <textarea
                className="input min-h-[110px] font-mono text-[12px]"
                placeholder="Paste your CV here…"
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
              />
              <Button className="mt-2" size="sm" disabled={!paste.trim() || uploading} onClick={() => void parse({ text: paste })}>
                <FileText size={13} /> Extract facts
              </Button>
            </div>
          </details>

          {readInfo ? <p className="mt-3 text-[11.5px] text-forest">{readInfo}</p> : null}
          {notes.length ? (
            <ul className="mt-3 space-y-1">
              {notes.map((n, i) => (
                <li key={i} className="text-[11.5px] leading-relaxed text-muted">
                  · {n}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>

        <Card className="p-5">
          <h2 className="mb-4 text-[19px]">The basics</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name">
              <input className="input" value={p.name} onChange={(e) => set("name", e.target.value)} placeholder="Poorna" />
            </Field>
            <Field label="Email" hint="Used as the From: address until you set SMTP.">
              <input className="input" value={p.email} onChange={(e) => set("email", e.target.value)} placeholder="you@example.com" />
            </Field>
            <Field label="One-line headline" hint="Appears in the email. Keep it plain.">
              <input
                className="input"
                value={p.headline}
                onChange={(e) => set("headline", e.target.value)}
                placeholder="final-year CS student, Bengaluru"
              />
            </Field>
            <Field label="City">
              <input className="input" value={p.location} onChange={(e) => set("location", e.target.value)} placeholder="Bengaluru" />
            </Field>
            <Field label="Looking for">
              <input
                className="input"
                value={p.looking_for}
                onChange={(e) => set("looking_for", e.target.value)}
                placeholder="Founding engineer / internship"
              />
            </Field>
            <Field label="Phone (optional)">
              <input className="input" value={p.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+91…" />
            </Field>
          </div>

          <div className="mt-4">
            <Field label="About you" hint="Two sentences. What you build, what you have shipped.">
              <textarea
                className="input min-h-[90px]"
                value={p.summary}
                onChange={(e) => set("summary", e.target.value)}
                placeholder="Final-year CS student. I build web apps and shipped two side projects used by a few thousand students."
              />
            </Field>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="LinkedIn">
              <input
                className="input"
                value={p.links.linkedin}
                onChange={(e) => set("links", { ...p.links, linkedin: e.target.value })}
              />
            </Field>
            <Field label="GitHub">
              <input className="input" value={p.links.github} onChange={(e) => set("links", { ...p.links, github: e.target.value })} />
            </Field>
            <Field label="Portfolio">
              <input
                className="input"
                value={p.links.portfolio}
                onChange={(e) => set("links", { ...p.links, portfolio: e.target.value })}
              />
            </Field>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-[19px]">Education</h2>
          <div className="mt-3 space-y-2">
            {p.education.map((e, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1.4fr_0.8fr_0.8fr_0.8fr_auto]">
                <input
                  className="input"
                  placeholder="School"
                  value={e.school}
                  onChange={(ev) =>
                    set(
                      "education",
                      p.education.map((x, j) => (j === i ? { ...x, school: ev.target.value } : x)),
                    )
                  }
                />
                <input
                  className="input"
                  placeholder="Degree"
                  value={e.degree}
                  onChange={(ev) => set("education", p.education.map((x, j) => (j === i ? { ...x, degree: ev.target.value } : x)))}
                />
                <input
                  className="input"
                  placeholder="Field"
                  value={e.field}
                  onChange={(ev) => set("education", p.education.map((x, j) => (j === i ? { ...x, field: ev.target.value } : x)))}
                />
                <input
                  className="input"
                  placeholder="2022–2026"
                  value={e.years}
                  onChange={(ev) => set("education", p.education.map((x, j) => (j === i ? { ...x, years: ev.target.value } : x)))}
                />
                <button
                  className="btn btn-ghost px-2 text-faint hover:text-brick"
                  onClick={() => set("education", p.education.filter((_, j) => j !== i))}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <Button size="sm" className="mt-3" onClick={() => set("education", [...p.education, { school: "", degree: "", field: "", years: "" }])}>
            <Plus size={13} /> Add education
          </Button>
        </Card>

        <Card className="p-5">
          <h2 className="text-[19px]">Experience</h2>
          <div className="mt-3 space-y-2">
            {p.experience.map((e, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_0.7fr_auto]">
                <input
                  className="input"
                  placeholder="Company"
                  value={e.company}
                  onChange={(ev) => set("experience", p.experience.map((x, j) => (j === i ? { ...x, company: ev.target.value } : x)))}
                />
                <input
                  className="input"
                  placeholder="Role"
                  value={e.role}
                  onChange={(ev) => set("experience", p.experience.map((x, j) => (j === i ? { ...x, role: ev.target.value } : x)))}
                />
                <input
                  className="input"
                  placeholder="2025"
                  value={e.years}
                  onChange={(ev) => set("experience", p.experience.map((x, j) => (j === i ? { ...x, years: ev.target.value } : x)))}
                />
                <button
                  className="btn btn-ghost px-2 text-faint hover:text-brick"
                  onClick={() => set("experience", p.experience.filter((_, j) => j !== i))}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <Button size="sm" className="mt-3" onClick={() => set("experience", [...p.experience, { company: "", role: "", years: "", note: "" }])}>
            <Plus size={13} /> Add role
          </Button>
        </Card>

        <Card className="space-y-5 p-5">
          <div>
            <h2 className="text-[19px]">Skills and interests</h2>
            <p className="text-[12.5px] text-muted">Type a skill and press Enter. These drive the stack-overlap match.</p>
          </div>
          <Field label="Technical skills">
            <Tags values={p.skills} onChange={(v) => set("skills", v)} placeholder="TypeScript, React, Go…" />
          </Field>
          <Field label="Interests" hint="Plain words. The ranker looks for them in each startup's description.">
            <Tags values={p.interests} onChange={(v) => set("interests", v)} placeholder="payments, dev tools…" />
          </Field>
          <Field label="Languages">
            <Tags values={p.languages} onChange={(v) => set("languages", v)} placeholder="English, Hindi…" />
          </Field>
        </Card>

        <Card className="space-y-5 p-5">
          <div>
            <h2 className="text-[19px]">What you are looking for</h2>
            <p className="text-[12.5px] text-muted">These are hard filters the ranking reads directly.</p>
          </div>
          <Field label="Sectors">
            <Tags values={p.sectors} onChange={(v) => set("sectors", v)} placeholder="" options={boot.taxonomy.sectors} />
          </Field>
          <Field label="Cities">
            <Tags values={p.cities} onChange={(v) => set("cities", v)} placeholder="" options={boot.taxonomy.cities} />
          </Field>
          <Field label="Company stage">
            <Tags values={p.stages} onChange={(v) => set("stages", v)} placeholder="" options={boot.taxonomy.stages} />
          </Field>
        </Card>

        <div className="sticky bottom-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 p-3 shadow-sm backdrop-blur">
          <p className="text-[12px] text-muted">
            {completeness}% complete · ranking uses {p.skills.length} skills and {p.sectors.length} sectors
          </p>
          <div className="flex gap-2">
            <Button onClick={() => setP(boot.profile ?? EMPTY_PROFILE)}>Discard</Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save profile
            </Button>
          </div>
        </div>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
        <Card className="p-5">
          <h3 className="text-[17px]">How the matching works</h3>
          <ol className="mt-3 space-y-3 text-[12.5px] leading-relaxed text-muted">
            <li>
              <span className="font-medium text-ink">Sector fit.</span> Your target sectors against theirs — the biggest
              single signal.
            </li>
            <li>
              <span className="font-medium text-ink">City.</span> Same city means a coffee is actually possible.
            </li>
            <li>
              <span className="font-medium text-ink">Stack overlap.</span> Your skills against the technologies in their
              startup record.
            </li>
            <li>
              <span className="font-medium text-ink">Interests.</span> Words you follow, found in what they build.
            </li>
            <li>
              <span className="font-medium text-ink">Stage and hiring.</span> A smaller nudge, never the reason on its
              own.
            </li>
          </ol>
          <p className="mt-3 rounded-lg bg-line2/60 p-2.5 text-[11.5px] leading-relaxed text-muted">
            No score without a fact. If nothing in your profile touches a founder, they get 0 and are ranked last —
            deliberately.
          </p>
        </Card>

        <Card className="p-5">
          <h3 className="text-[17px]">Profile completeness</h3>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-line2">
            <div className="h-full rounded-full bg-forest transition-all" style={{ width: `${completeness}%` }} />
          </div>
          <p className="mt-2 text-[11.5px] text-muted">{completeness}% — the last 20% is mostly writing.</p>
        </Card>
      </aside>
    </div>
  );
}

/** Extracted facts fill blanks only; anything the user typed or saved wins. */
function merge(prev: Profile, extracted: Partial<Profile>): Profile {
  const keep = <T,>(a: T, b: T | undefined) => (b === undefined || b === null || (Array.isArray(b) && !b.length) || b === "" ? a : b);
  return {
    ...prev,
    ...extracted,
    name: keep(prev.name, extracted.name),
    headline: keep(prev.headline, extracted.headline),
    email: keep(prev.email, extracted.email),
    phone: keep(prev.phone, extracted.phone),
    location: keep(prev.location, extracted.location),
    education: extracted.education?.length ? extracted.education : prev.education,
    experience: extracted.experience?.length ? extracted.experience : prev.experience,
    skills: Array.from(new Set([...(extracted.skills ?? []), ...prev.skills])),
    links: { ...prev.links, ...Object.fromEntries(Object.entries(extracted.links ?? {}).filter(([, v]) => v)) },
    sectors: prev.sectors,
    cities: prev.cities,
    stages: prev.stages,
    interests: prev.interests,
    languages: prev.languages,
    summary: prev.summary,
    looking_for: prev.looking_for,
    tone: prev.tone,
    sample: false,
  } as Profile;
}
