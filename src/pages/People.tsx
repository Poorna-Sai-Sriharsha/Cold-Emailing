/**
 * Founders: the ranked list with its filters, the founder modal (background,
 * why-this-founder, found and guessed addresses), and the CSV importer.
 * The list is server-ranked; this file only decides what to show and when.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Search,
  Upload,
  MapPin,
  Sparkles,
  Mail,
  Loader2,
  CheckCircle2,
  CircleDashed,
  Send,
  ExternalLink,
  Info,
  ShieldCheck,
  RefreshCw,
  Globe,
  Github,
} from "lucide-react";
import type { Ctx } from "../App";
import { api, post, relTime } from "../lib/api";
import type { Candidate, DiscoverySummary, FoundAddress, PersonCard, PersonDetail, VerifyResult } from "../lib/types";
import { Avatar, Button, Card, Drawer, Empty, Loading, LoadingRows, ScoreRing, Row } from "../components/ui";

export default function People({ ctx }: { ctx: Ctx }) {
  const { boot, go, notify, reload } = ctx;
  const [people, setPeople] = useState<PersonCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [sector, setSector] = useState("");
  const [city, setCity] = useState("");
  const [stage, setStage] = useState("");
  const [hiring, setHiring] = useState(false);
  const [minScore, setMinScore] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [useAi, setUseAi] = useState(true);
  const [importOpen, setImportOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (sector) params.set("sector", sector);
    if (city) params.set("city", city);
    if (stage) params.set("stage", stage);
    if (hiring) params.set("hiring", "1");
    if (minScore) params.set("minScore", String(minScore));
    try {
      const res = await api<{ people: PersonCard[] }>(`/api/people?${params}`);
      setPeople(res.people);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not load founders", "err");
    } finally {
      setLoading(false);
    }
  }, [q, sector, city, stage, hiring, minScore, notify]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), q ? 220 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);

  const strong = useMemo(() => people.filter((p) => p.score >= 50).length, [people]);

  async function draftFor(ids: string[]) {
    if (!ids.length) return;
    setDrafting(true);
    try {
      const res = await post<{ created: string[]; skipped: string[] }>("/api/drafts", { personIds: ids, useAI: useAi });
      await reload();
      await load();
      if (res.created.length) {
        notify(`${res.created.length} draft${res.created.length === 1 ? "" : "s"} written. Review before sending.`);
        go("review", res.created[0]);
      } else {
        notify("Nothing to draft — those founders have no overlap with your profile.", "err");
      }
      setSelected([]);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not draft", "err");
    } finally {
      setDrafting(false);
    }
  }

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <div className="rise space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[32px] leading-tight">Founders worth writing to</h1>
          <p className="mt-1 text-[13.5px] text-muted">
            {people.length} of {boot.dataset.founders} founders · {strong} strong matches · ranked from your profile,
            never from popularity
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[12.5px] text-ink2">
            <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} className="accent-forest" />
            Write the opener with the local model
          </label>
          <Button onClick={() => setImportOpen(true)}>
            <Upload size={13} /> Import CSV
          </Button>
        </div>
      </header>

      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <input
              className="input pl-8"
              placeholder="Search name, company, city…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select className="input w-auto" value={sector} onChange={(e) => setSector(e.target.value)}>
            <option value="">All sectors</option>
            {boot.taxonomy.sectors.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select className="input w-auto" value={city} onChange={(e) => setCity(e.target.value)}>
            <option value="">Any city</option>
            {boot.taxonomy.cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select className="input w-auto" value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">Any stage</option>
            {boot.taxonomy.stages.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select className="input w-auto" value={minScore} onChange={(e) => setMinScore(Number(e.target.value))}>
            <option value={0}>Any score</option>
            <option value={30}>30+</option>
            <option value={50}>50+</option>
            <option value={70}>70+</option>
          </select>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2.5 py-2 text-[12.5px] text-ink2">
            <input type="checkbox" checked={hiring} onChange={(e) => setHiring(e.target.checked)} className="accent-forest" />
            Hiring
          </label>
        </div>
      </Card>

      {loading ? (
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line2 px-4 py-3 text-[12.5px] text-muted">
            <Loader2 size={14} className="animate-spin" /> Ranking {boot.dataset.founders} founders against your
            profile…
          </div>
          <LoadingRows rows={6} />
        </Card>
      ) : people.length === 0 ? (
        <Card>
          <Empty
            icon={<Search size={22} />}
            title="No founders match those filters"
            body="Loosen a filter, or add more sectors and skills to your profile so the ranker has something to work with."
            action={<Button onClick={() => go("profile")}>Edit profile</Button>}
          />
        </Card>
      ) : (
        <div className="card divide-y divide-line2 overflow-hidden">
          {people.map((p, i) => {
            const isSel = selected.includes(p.id);
            const topReason = p.reasons.find((r) => r.points > 0);
            return (
              <div
                key={p.id}
                className={`group relative flex items-center gap-3 px-4 py-3.5 transition ${
                  isSel ? "bg-forestsoft/50" : "hover:bg-line2/40"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isSel}
                  onChange={() => toggle(p.id)}
                  className="shrink-0 accent-forest"
                  aria-label={`Select ${p.name}`}
                />
                <span className="hidden w-5 shrink-0 text-right text-[11px] tabular-nums text-faint sm:block">{i + 1}</span>
                <ScoreRing score={p.score} size={40} />
                <button onClick={() => setOpenId(p.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <Avatar name={p.name} size={36} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-medium">{p.name}</span>
                      {p.draft ? <Mail size={12} className="text-forest" /> : null}
                      {p.contact?.status === "replied" ? <CheckCircle2 size={12} className="text-forest" /> : null}
                    </div>
                    <p className="truncate text-[12px] text-muted">
                      {p.role} · {p.startup.name}
                    </p>
                  </div>
                </button>

                <div className="hidden min-w-0 flex-1 md:block">
                  {topReason ? (
                    <p className="truncate text-[12px] text-ink2">{topReason.detail}</p>
                  ) : (
                    <p className="truncate text-[12px] text-faint">No overlap with your profile</p>
                  )}
                  <div className="mt-1 flex flex-wrap gap-1">
                    {p.startup.tags.slice(0, 3).map((t) => (
                      <span key={t} className="chip mono">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="hidden shrink-0 items-center gap-1 text-[11.5px] text-muted lg:flex">
                  <MapPin size={11} /> {p.startup.city}
                </div>

                <div className="shrink-0">
                  {p.draft ? (
                    <Button
                      size="sm"
                      onClick={() => go("review", p.draft!.id)}
                    >
                      Open draft
                    </Button>
                  ) : (
                    <Button size="sm" variant={p.score >= 50 ? "primary" : "default"} onClick={() => void draftFor([p.id])}>
                      Draft
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selected.length ? (
        <div className="rise fixed bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-lg">
          <span className="text-[12.5px] text-ink2">{selected.length} selected</span>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
            Clear
          </Button>
          <Button size="sm" variant="primary" onClick={() => void draftFor(selected)} disabled={drafting}>
            {drafting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Draft{" "}
            {selected.length} email{selected.length === 1 ? "" : "s"}
          </Button>
        </div>
      ) : null}

      <PersonDrawer
        id={openId}
        onClose={() => setOpenId(null)}
        ctx={ctx}
        onDraft={(id) => void draftFor([id])}
        drafting={drafting}
      />

      <ImportLeads
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onDone={async (summary) => {
          setImportOpen(false);
          notify(summary);
          await load();
          await reload();
        }}
      />
    </div>
  );
}

function PersonDrawer({
  id,
  onClose,
  ctx,
  onDraft,
  drafting,
}: {
  id: string | null;
  onClose: () => void;
  ctx: Ctx;
  onDraft: (id: string) => void;
  drafting: boolean;
}) {
  const { go } = ctx;
  const [person, setPerson] = useState<PersonDetail | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verified, setVerified] = useState<Record<string, VerifyResult>>({});
  const [showCost, setShowCost] = useState(false);
  const [found, setFound] = useState<FoundAddress[]>([]);
  const [discovery, setDiscovery] = useState<DiscoverySummary | null>(null);
  const [discovering, setDiscovering] = useState(false);

  const { notify } = ctx;

  useEffect(() => {
    if (!id) {
      setPerson(null);
      return;
    }
    // Clear the previous founder first, so the next one never shows old facts.
    setPerson(null);
    void api<PersonDetail>(`/api/people/${id}`)
      .then((res) => {
        setPerson(res);
        setFound(res.found ?? []);
        setDiscovery(res.discovery ?? null);
      })
      .catch((e) => {
        notify(e instanceof Error ? e.message : "Could not load this founder", "err");
        onClose();
      });
    // `onClose` is a fresh arrow each render, so it is deliberately not a dep.
  }, [id, notify]);

  async function discover() {
    if (!person) return;
    setDiscovering(true);
    try {
      const res = await post<{
        found: FoundAddress[];
        pages: { status: number }[];
        github: DiscoverySummary["github"];
        checkedAt: string;
        match: { address: string; sourceUrl: string; via: string; confidence: string; saved: boolean } | null;
      }>(`/api/people/${person.id}/discover`, {});
      setFound(res.found);
      setDiscovery({
        checkedAt: res.checkedAt,
        pages: res.pages.length,
        pagesOk: res.pages.filter((p) => p.status >= 200 && p.status < 300).length,
        github: res.github,
      });
      if (res.match?.saved) {
        setPerson({ ...person, email: res.match.address, emailStatus: "found", emailSourceUrl: res.match.sourceUrl });
        ctx.notify(`Found ${res.match.address} on ${new URL(res.match.sourceUrl).host} — saved to this founder.`);
      } else if (res.match) {
        ctx.notify(`Found ${res.match.address} but kept the address already saved.`);
      } else {
        ctx.notify(
          res.found.length
            ? `${res.found.length} public addresses read, none matches this founder's name.`
            : "No address is published on their public pages.",
        );
      }
      void api<PersonDetail>(`/api/people/${person.id}`).then((fresh) => setDiscovery(fresh.discovery ?? null));
    } catch (e) {
      ctx.notify(e instanceof Error ? e.message : "Discover failed", "err");
    } finally {
      setDiscovering(false);
    }
  }

  async function verify(candidate: Candidate, smtp: boolean) {
    setVerifying(candidate.address);
    try {
      const res = await post<VerifyResult>("/api/verify", { address: candidate.address, smtp });
      setVerified((prev) => ({ ...prev, [candidate.address]: res }));
    } catch (e) {
      ctx.notify(e instanceof Error ? e.message : "Verification failed", "err");
    } finally {
      setVerifying(null);
    }
  }

  async function useAddress(candidate: Candidate, sourceUrl?: string) {
    if (!person) return;
    const result = verified[candidate.address];
    await post(`/api/people/${person.id}/email`, {
      email: candidate.address,
      status: result?.status ?? (sourceUrl ? "found" : "unknown"),
      pattern: sourceUrl ? "discovered" : candidate.pattern,
      sourceUrl,
    });
    setPerson({
      ...person,
      email: candidate.address,
      emailStatus: result?.status ?? (sourceUrl ? "found" : "unknown"),
      emailSourceUrl: sourceUrl ?? null,
    });
    ctx.notify(sourceUrl ? "Address saved, with the page it came from." : "Address saved to this founder.");
  }

  return (
    <Drawer open={Boolean(id)} onClose={onClose} width={840}>
      {!person ? (
        <Loading label="Loading this founder…" />
      ) : (
        <div className="space-y-6 p-6">
          <div className="flex items-start gap-3 pr-8">
            <Avatar name={person.name} size={52} />
            <div className="min-w-0">
              <h2 className="text-[26px] leading-tight">{person.name}</h2>
              <p className="text-[13px] text-muted">{person.role}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="chip chip-green">
                  <Sparkles size={11} /> {person.score}/100 match
                </span>
                <span className="chip">
                  <MapPin size={10} /> {person.startup.city}
                </span>
                {person.startup.hiring ? <span className="chip chip-amber">Hiring</span> : null}
              </div>
            </div>
          </div>

          <Card className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[19px]">{person.startup.name}</h3>
                <p className="text-[12px] text-muted">
                  {person.startup.sector} · {person.startup.stage} · {person.startup.size} people · founded{" "}
                  {person.startup.founded}
                </p>
              </div>
              <a
                href={`https://${person.startup.domain}`}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm shrink-0"
              >
                {person.startup.domain} <ExternalLink size={11} />
              </a>
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-ink2">{person.startup.about}</p>
            <p className="mt-2 text-[12.5px] leading-relaxed text-forest">Stands out for {person.startup.hook}.</p>
            <div className="mt-3 flex flex-wrap gap-1">
              {person.startup.tags.map((t) => (
                <span key={t} className="chip mono">
                  {t}
                </span>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted">
                Experience &amp; background
              </h3>
              {person.background?.source ? (
                <a
                  href={person.background.source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mono shrink-0 text-[10.5px] text-forest hover:underline"
                >
                  source ↗
                </a>
              ) : null}
            </div>

            <div className="mt-3 space-y-2 text-[12.5px] leading-relaxed">
              <div className="flex gap-3">
                <span className="w-20 shrink-0 text-[11px] uppercase tracking-wide text-faint">Now</span>
                <span className="text-ink2">
                  {person.role} at {person.startup.name}
                </span>
              </div>
              <div className="flex gap-3">
                <span className="w-20 shrink-0 text-[11px] uppercase tracking-wide text-faint">Company</span>
                <span className="text-ink2">
                  {person.startup.sector} · {person.startup.stage} · {person.startup.size} people ·{" "}
                  {person.startup.city}
                  {person.startup.founded ? ` · founded ${person.startup.founded}` : ""}
                </span>
              </div>
              <div className="flex gap-3">
                <span className="w-20 shrink-0 text-[11px] uppercase tracking-wide text-faint">Working on</span>
                <span className="text-ink2">{person.startup.about}</span>
              </div>
              {person.background?.mention ? (
                <div className="flex gap-3">
                  <span className="w-20 shrink-0 text-[11px] uppercase tracking-wide text-faint">On their site</span>
                  <span className="border-l-2 border-line pl-2.5 italic text-ink2">“{person.background.mention}”</span>
                </div>
              ) : null}
            </div>

            <p className="mt-3 border-t border-line2 pt-2 text-[11px] leading-relaxed text-faint">
              {person.background?.source
                ? `Checked against ${person.startup.domain} on ${new Date(person.background.source.fetchedAt ?? "").toLocaleDateString(
                    "en-IN",
                    { day: "numeric", month: "short", year: "numeric" },
                  )}. Prior companies and education are only shown when the company publishes them — they are never guessed.`
                : "No public page could be fetched for this row, so only the curated facts above are shown. Re-check the company site before sending."}
            </p>
          </Card>

          <section>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted">
              Why this founder, for you
            </h3>
            <div className="space-y-2">
              {person.reasons.map((r, i) => (
                <div key={i} className="flex items-start gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5">
                  {r.points > 0 ? (
                    <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-forest" />
                  ) : (
                    <CircleDashed size={14} className="mt-0.5 shrink-0 text-faint" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-medium text-ink2">{r.label}</p>
                    <p className="text-[12px] leading-relaxed text-muted">{r.detail}</p>
                  </div>
                  {r.points > 0 ? <span className="mono shrink-0 text-faint">+{r.points}</span> : null}
                </div>
              ))}
            </div>
          </section>

          <section>
            <h3 className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.09em] text-muted">
              <span>Email address</span>
              <span className="flex items-center gap-2.5">
                <button className="text-[10.5px] normal-case tracking-normal text-forest" onClick={() => setShowCost((v) => !v)}>
                  how this is found
                </button>
                <Button size="sm" variant="ghost" onClick={() => void discover()} disabled={discovering}>
                  {discovering ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} Discover
                </Button>
              </span>
            </h3>

            {person.email ? (
              <div className="mb-2 flex items-center gap-2 rounded-lg border border-forest/15 bg-forestsoft px-3 py-2">
                <Mail size={13} className="text-forest" />
                <span className="mono flex-1 truncate text-forest">{person.email}</span>
                {person.emailSourceUrl ? (
                  <a
                    href={person.emailSourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-[10px] text-forest/80 hover:underline"
                  >
                    source ↗
                  </a>
                ) : null}
                <span className="text-[10.5px] uppercase tracking-wide text-forest/70">{person.emailStatus}</span>
              </div>
            ) : null}

            <p className="mb-2 text-[11px] leading-relaxed text-faint">
              {discovery
                ? `Read ${discovery.pages} public pages (${discovery.pagesOk} answered)${
                    discovery.github ? ` and ${discovery.github.commits} commits in ${discovery.github.org}` : ""
                  } on ${new Date(discovery.checkedAt).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}. ${found.length} ${found.length === 1 ? "address" : "addresses"} found, each with its source.`
                : "Nothing read yet. Discover fetches their contact, about, team, privacy and press pages, security.txt, and public GitHub commits — free, no keys."}
            </p>

            {/* Side by side on desktop; stacked on a phone, where two columns
                would truncate every address to unreadable. */}
            <div className="grid gap-3 sm:grid-cols-[1.12fr_1fr]">
              <div className="min-w-0">
                <h4 className="mb-1.5 flex items-center gap-1 text-[10.5px] uppercase tracking-[0.08em] text-faint">
                  <Globe size={10} /> Found — public sources
                </h4>
                {found.length ? (
                  <div className="max-h-[340px] space-y-1.5 overflow-y-auto pr-1">
                    {found.slice(0, 12).map((f) => (
                      <div key={f.address} className="rounded-lg border border-line bg-surface px-2.5 py-2">
                        <p className="mono truncate text-[11px] text-ink2" title={f.address}>
                          {f.address}
                        </p>
                        <div className="mt-1 flex items-center justify-between gap-2 whitespace-nowrap">
                          <span className={`${f.nearName ? "chip chip-green" : "chip"} shrink-0`}>
                            {f.via === "github" ? <Github size={9} /> : null}
                            {f.nearName ? "named" : f.role ? "team" : f.via}
                          </span>
                          <a
                            href={f.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mono min-w-0 flex-1 truncate text-[10px] text-forest hover:underline"
                          >
                            {f.sourceLabel} ↗
                          </a>
                          <button
                            className="shrink-0 text-[10.5px] text-forest"
                            onClick={() =>
                              void useAddress({ address: f.address, pattern: f.via, rank: 0, note: "found" }, f.sourceUrl)
                            }
                          >
                            Use
                          </button>
                        </div>
                      </div>
                    ))}
                    {found.length > 12 ? (
                      <p className="px-1 text-[10.5px] text-faint">
                        +{found.length - 12} more on this domain — the list shows the closest matches first.
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-line px-2.5 py-3 text-[11px] leading-relaxed text-faint">
                    Nothing is published for this founder. The pattern guesses on the right are still available.
                  </p>
                )}
              </div>

              <div className="min-w-0">
                <h4 className="mb-1.5 text-[10.5px] uppercase tracking-[0.08em] text-faint">Pattern guesses</h4>
                <div className="max-h-[340px] space-y-1.5 overflow-y-auto pr-1">
                  {person.candidates.map((c) => {
                    const result = verified[c.address];
                    return (
                      <div key={c.address} className="rounded-lg border border-line bg-surface px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span className="mono flex-1 truncate text-ink2" title={c.address}>
                            {c.address}
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void verify(c, false)}
                            disabled={verifying === c.address}
                          >
                            {verifying === c.address ? <Loader2 size={11} className="animate-spin" /> : "Check"}
                          </Button>
                          <Button size="sm" onClick={() => void useAddress(c)}>
                            Use
                          </Button>
                        </div>
                        {result ? (
                          <div className="mt-1.5 space-y-1 border-t border-line2 pt-1.5">
                            <div className="flex items-center gap-1.5">
                              <ShieldCheck
                                size={11}
                                className={result.status === "invalid" ? "text-brick" : "text-forest"}
                              />
                              <span className="text-[11.5px] text-ink2">Status: {result.status}</span>
                              <button
                                className="ml-auto text-[10.5px] text-forest"
                                onClick={() => void verify(c, true)}
                                disabled={verifying === c.address}
                              >
                                SMTP probe
                              </button>
                            </div>
                            {result.checks.map((ch, i) => (
                              <p key={i} className="text-[11px] leading-relaxed text-muted">
                                <span
                                  className={
                                    ch.state === "pass"
                                      ? "text-forest"
                                      : ch.state === "warn"
                                        ? "text-amber"
                                        : "text-brick"
                                  }
                                >
                                  {ch.state === "pass" ? "✓" : ch.state === "warn" ? "!" : "×"}
                                </span>{" "}
                                {ch.label}: {ch.detail}
                              </p>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {showCost ? (
              <Card className="mt-3 overflow-hidden">
                <div className="border-b border-line px-3 py-2 text-[11px] uppercase tracking-[0.08em] text-muted">
                  Cost per 1,000 founders
                </div>
                <div className="divide-y divide-line2">
                  {[
                    { step: "Discover pass (this app)", per1000: "$0" },
                    { step: "Pattern guess (this app)", per1000: "$0" },
                    { step: "MX / DNS check (this app)", per1000: "$0" },
                    { step: "SMTP probe (needs port 25)", per1000: "$0" },
                    { step: "Paid verifier", per1000: "~$0.40" },
                    { step: "Enrichment API fallback", per1000: "$10–$20" },
                  ].map((r) => (
                    <div key={r.step} className="flex items-center justify-between px-3 py-1.5">
                      <span className="text-[11.5px] text-ink2">{r.step}</span>
                      <span className="mono text-faint">{r.per1000}</span>
                    </div>
                  ))}
                </div>
              </Card>
            ) : null}
          </section>

          <section>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted">Grounded opener</h3>
            <div className="rounded-lg border border-line bg-surface p-3">
              <p className="text-[13px] leading-relaxed text-ink2">{person.groundLine.text}</p>
              <p className="mt-2 text-[11px] text-faint">
                Built from: {person.groundLine.used.join(" · ")} — facts, not guesses.
              </p>
            </div>
          </section>

          {person.drafts.length ? (
            <section>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted">Drafts</h3>
              <div className="space-y-1.5">
                {person.drafts.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => {
                      onClose();
                      go("review", d.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-left hover:border-ink/20"
                  >
                    <Mail size={12} className="text-muted" />
                    <span className="flex-1 truncate text-[12.5px]">{d.subject}</span>
                    <span className="text-[10.5px] uppercase tracking-wide text-faint">{d.status}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {person.contacts.length ? (
            <section>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted">Contact history</h3>
              <div className="rounded-lg border border-line bg-surface px-3">
                {person.contacts.map((c) => (
                  <Row key={c.id} label={relTime(c.sent_at)} value={`${c.status} → ${c.actual_to}`} />
                ))}
              </div>
            </section>
          ) : null}

          <div className="sticky bottom-0 flex gap-2 border-t border-line bg-paper/95 py-3 backdrop-blur">
            <Button variant="primary" className="flex-1" onClick={() => onDraft(person.id)} disabled={drafting}>
              {drafting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Write the email
            </Button>
            <Button onClick={onClose}>Close</Button>
          </div>

          <p className="flex items-start gap-1.5 pb-4 text-[11px] leading-relaxed text-faint">
            <Info size={11} className="mt-0.5 shrink-0" />
            Founder names, roles and cities are curated from public sources and can go stale. The test-inbox guardrail
            is on by default, so nothing reaches {person.name} unless you deliberately turn it off.
          </p>
        </div>
      )}
    </Drawer>
  );
}

function ImportLeads({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (summary: string) => void | Promise<void>;
}) {
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ added: number; updated: number; total: number; unmapped: string[] } | null>(null);

  if (!open) return null;

  async function submit(payload: FormData | { csv: string }) {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res =
        payload instanceof FormData
          ? await api<{ added: number; updated: number; total: number; unmapped: string[] }>(
              "/api/leads/import",
              { method: "POST", body: payload },
            )
          : await post<{ added: number; updated: number; total: number; unmapped: string[] }>(
              "/api/leads/import",
              payload,
            );
      setResult(res);
      await onDone(
        `Imported ${res.added} new lead${res.added === 1 ? "" : "s"}${res.updated ? `, updated ${res.updated}` : ""}.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-ink/25 backdrop-blur-[1px]" onClick={onClose} />
      <div className="rise relative w-full max-w-xl rounded-2xl border border-line bg-paper shadow-2xl">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-[22px] leading-tight">Bring your own leads</h2>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
            The pool is the curated dataset <em>plus</em> whatever you add. Header names are flexible —{" "}
            <span className="mono">name, email, company, role, domain, city, sector</span>.
          </p>
        </div>

        <div className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <label className="btn btn-sm cursor-pointer">
              Choose CSV
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const fd = new FormData();
                  fd.append("file", file);
                  void submit(fd);
                }}
              />
            </label>
            <a className="btn btn-sm" href="/api/leads/template.csv">
              Download template
            </a>
            <span className="text-[11.5px] text-faint">or paste below</span>
          </div>

          <textarea
            className="input min-h-[130px] font-mono text-[11.5px] leading-relaxed"
            placeholder={`name,email,company,role,domain,city,sector\nAarav Sharma,aarav@example.com,Northwind Labs,Founder & CEO,northwindlabs.in,Bengaluru,AI/ML`}
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
          />

          {error ? (
            <p className="rounded-lg border border-brick/20 bg-bricksoft px-3 py-2 text-[12px] text-brick">{error}</p>
          ) : null}

          {result ? (
            <div className="rounded-lg border border-forest/20 bg-forestsoft px-3 py-2 text-[12px] text-forest">
              {result.added} added · {result.updated} updated · {result.total} rows read
              {result.unmapped?.length ? ` · ignored columns: ${result.unmapped.join(", ")}` : ""}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between border-t border-line px-5 py-3">
          <p className="text-[11px] text-faint">
            Nothing is sent. Imported people join the same ranking and can be emailed like anyone else.
          </p>
          <div className="flex gap-2">
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" disabled={!csv.trim() || busy} onClick={() => void submit({ csv })}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Import
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
