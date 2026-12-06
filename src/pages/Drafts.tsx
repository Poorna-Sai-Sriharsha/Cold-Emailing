/**
 * Review & send: the draft list, the editor with debounced autosave, the live
 * checks panel, and sending. Every draft is written from the profile plus one
 * shared fact, so only the opener differs between founders.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles,
  Send,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Wand2,
  Save,
  Trash2,
  Mail,
  Eye,
  Pencil,
  ShieldCheck,
} from "lucide-react";
import type { Ctx } from "../App";
import { api, del, patch, post } from "../lib/api";
import type { Campaign, Check, Draft } from "../lib/types";
import { Avatar, Button, Card, Empty, Loading } from "../components/ui";

type Checks = { checks: Check[]; score: number };

export default function Drafts({ ctx, focusId }: { ctx: Ctx; focusId?: string }) {
  const { boot, notify, go, reload } = ctx;
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [checks, setChecks] = useState<Checks | null>(null);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [busy, setBusy] = useState<"save" | "regen" | "send" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; detail: string } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [campaign, setCampaign] = useState<Campaign | null>(boot.campaign);
  const [campName, setCampName] = useState(boot.campaign?.name ?? "");
  const [followDays, setFollowDays] = useState(boot.campaign?.followup_days ?? 3);
  const [followBody, setFollowBody] = useState(boot.campaign?.followup_body ?? "");
  const [campOpen, setCampOpen] = useState(false);
  const [campBusy, setCampBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const saveTimer = useRef<number | null>(null);
  const activeRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ drafts: Draft[] }>("/api/drafts");
      setDrafts(res.drafts);
      const target = focusId && res.drafts.some((d) => d.id === focusId) ? focusId : activeRef.current;
      const pick = target && res.drafts.some((d) => d.id === target) ? target : res.drafts[0]?.id ?? null;
      setActiveId(pick);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not load drafts", "err");
    } finally {
      setLoading(false);
    }
  }, [focusId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = useMemo(() => drafts.find((d) => d.id === activeId) ?? null, [drafts, activeId]);

  useEffect(() => {
    if (!active) {
      setSubject("");
      setBody("");
      setChecks(null);
      return;
    }
    setSubject(active.subject);
    setBody(active.body);
    setChecks(active.checks);
    activeRef.current = active.id;
    setResult(null);
  }, [active?.id]);

  // Re-check on every edit, debounced.
  useEffect(() => {
    if (!active) return;
    const t = window.setTimeout(() => {
      void post<Checks>("/api/drafts/preview", { subject, body }).then(setChecks).catch(() => {});
    }, 450);
    return () => window.clearTimeout(t);
  }, [subject, body, active?.id]);

  const persist = useCallback(
    async (silent = true) => {
      if (!active) return;
      try {
        await patch(`/api/drafts/${active.id}`, { subject, body });
        setDrafts((prev) => prev.map((d) => (d.id === active.id ? { ...d, subject, body } : d)));
        if (!silent) notify("Draft saved.");
      } catch (e) {
        notify(e instanceof Error ? e.message : "Could not save", "err");
      }
    },
    [active, subject, body, notify],
  );

  useEffect(() => {
    if (!active) return;
    if (subject === active.subject && body === active.body) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void persist(), 900);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [subject, body, active, persist]);

  async function regenerate() {
    if (!active) return;
    setBusy("regen");
    try {
      const res = await post<{ connection: string; source: string; aiFailed: boolean }>(
        `/api/drafts/${active.id}/regenerate`,
        { useAI: boot.settings.ai.enabled },
      );
      await load();
      notify(
        res.aiFailed
          ? "Model unreachable — used the grounded fallback instead."
          : res.source.startsWith("ai")
            ? `Opener rewritten by ${res.source.replace("ai:", "")}.`
            : "Opener rewritten from the same facts.",
        res.aiFailed ? "err" : "ok",
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not regenerate", "err");
    } finally {
      setBusy(null);
    }
  }

  async function sendNow(ids: string[]) {
    if (!ids.length) return;
    setBusy("send");
    setResult(null);
    try {
      await persist();
      const res = await post<{ results: { draftId: string; ok: boolean; detail: string; transport?: string }[] }>(
        "/api/send",
        { draftIds: ids },
      );
      const ok = res.results.filter((r) => r.ok).length;
      const failed = res.results.filter((r) => !r.ok);
      if (res.results.length === 1) {
        setResult({ ok: res.results[0].ok, detail: res.results[0].detail });
      }
      if (ok) notify(`${ok} message${ok === 1 ? "" : "s"} handled. ${res.results[0]?.transport === "captured" ? "Captured locally." : ""}`);
      if (failed.length) notify(failed[0].detail, "err");
      setSelected([]);
      await load();
      await reload();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Send failed", "err");
    } finally {
      setBusy(null);
    }
  }

  const unchecked = drafts.filter((d) => d.status === "draft");

  // Before the first response, show a loader: an empty state here would be a lie.
  if (loading) {
    return (
      <div className="rise">
        <header className="mb-5">
          <h1 className="text-[32px] leading-tight">Review & send</h1>
        </header>
        <Card>
          <Loading label="Loading your drafts…" />
        </Card>
      </div>
    );
  }

  if (!drafts.length) {
    return (
      <div className="rise">
        <header className="mb-5">
          <h1 className="text-[32px] leading-tight">Review & send</h1>
        </header>
        <Card>
          <Empty
            icon={<Mail size={22} />}
            title="No drafts yet"
            body="Pick a few founders and the tool writes one email each — a fixed body you control, plus an opening line built from the fact you share."
            action={
              <Button variant="primary" onClick={() => go("people")}>
                Choose founders
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="rise">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[32px] leading-tight">Review & send</h1>
          <p className="mt-1 text-[13.5px] text-muted">
            {unchecked.length} waiting · nothing sends until you press send
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => setSelected(selected.length === unchecked.length ? [] : unchecked.map((d) => d.id))}
          >
            {selected.length === unchecked.length ? "Clear selection" : `Select all ${unchecked.length}`}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!selected.length || busy === "send"}
            onClick={() => void sendNow(selected)}
          >
            {busy === "send" ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send{" "}
            {selected.length || ""}
          </Button>
        </div>
      </header>

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <span className="label">Campaign</span>
            <input
              className="input"
              value={campName}
              placeholder="Outreach — December"
              onChange={(e) => setCampName(e.target.value)}
            />
          </div>
          <div className="w-[140px]">
            <span className="label">Follow-up (days)</span>
            <input
              className="input"
              type="number"
              min={0}
              value={followDays}
              onChange={(e) => setFollowDays(Number(e.target.value))}
            />
          </div>
          <Button onClick={() => setCampOpen((v) => !v)}>
            <Sparkles size={12} /> Follow-up template
          </Button>
          <Button
            variant="primary"
            disabled={campBusy}
            onClick={async () => {
              setCampBusy(true);
              try {
                if (!campaign) {
                  const res = await post<{ campaign: Campaign }>("/api/campaigns", {
                    name: campName || `Outreach ${new Date().toLocaleDateString("en-IN")}`,
                  });
                  setCampaign(res.campaign);
                  setCampName(res.campaign.name);
                  setFollowDays(res.campaign.followup_days);
                  setFollowBody(res.campaign.followup_body ?? "");
                } else {
                  const res = await patch<{ campaign: Campaign }>(`/api/campaigns/${campaign.id}`, {
                    name: campName,
                    followup_days: followDays,
                    followup_body: followBody || campaign.followup_body,
                  });
                  setCampaign(res.campaign);
                }
                await reload();
                notify("Campaign saved. New drafts join this one.");
              } catch (e) {
                notify(e instanceof Error ? e.message : "Could not save the campaign", "err");
              } finally {
                setCampBusy(false);
              }
            }}
          >
            {campBusy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Save campaign
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-faint">
          Templates use the same variables as Settings. Drafts written from Founders are added to this campaign, and
          Outreach shows which follow-ups are due.
        </p>
        {campOpen ? (
          <textarea
            className="input mt-2 min-h-[130px] font-mono text-[12px] leading-relaxed"
            value={followBody}
            onChange={(e) => setFollowBody(e.target.value)}
            placeholder={"Hi {{firstName}},\n\nFollowing up once in case my last note got buried…\n\n{{signature}}"}
          />
        ) : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <div className="space-y-1.5 lg:max-h-[calc(100vh-190px)] lg:overflow-y-auto lg:pr-1">
          {drafts.map((d) => (
            <div
              key={d.id}
              className={`group rounded-xl border px-3 py-2.5 transition ${
                activeId === d.id ? "border-forest/25 bg-forestsoft/60" : "border-line bg-surface hover:border-ink/15"
              }`}
            >
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 accent-forest"
                  checked={selected.includes(d.id)}
                  onChange={() =>
                    setSelected((prev) => (prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]))
                  }
                  aria-label={`Select draft for ${d.person.name}`}
                />
                <button onClick={() => setActiveId(d.id)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-center gap-1.5">
                    <Avatar name={d.person.name} size={20} />
                    <span className="truncate text-[12.5px] font-medium">{d.person.name}</span>
                    {d.status === "sent" ? <CheckCircle2 size={11} className="ml-auto shrink-0 text-forest" /> : null}
                  </div>
                  <p className="mt-1 truncate text-[11.5px] text-muted">{d.startup.name}</p>
                  <p className="mt-0.5 truncate text-[11px] text-faint">{d.subject}</p>
                  {d.campaign ? <p className="truncate text-[10px] text-faint/80">{d.campaign}</p> : null}
                </button>
              </div>
            </div>
          ))}
        </div>

        {active ? (
          <div className="space-y-4">
            <Card className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Avatar name={active.person.name} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium">
                    {active.person.name} <span className="font-normal text-muted">· {active.person.role}</span>
                  </p>
                  <p className="truncate text-[12px] text-muted">
                    {active.startup.name} · {active.startup.city} ·{" "}
                    {active.person.email ?? "no address saved"}
                  </p>
                </div>
                <span className={`chip ${active.source.startsWith("ai") ? "chip-green" : ""}`}>
                  {active.source.startsWith("ai") ? (
                    <>
                      <Sparkles size={10} /> {active.source.replace("ai:", "")}
                    </>
                  ) : (
                    "grounded template"
                  )}
                </span>
                <div className="flex overflow-hidden rounded-lg border border-line">
                  <button
                    onClick={() => setMode("edit")}
                    className={`flex items-center gap-1 px-2.5 py-1.5 text-[12px] ${mode === "edit" ? "bg-line2 text-ink" : "text-muted"}`}
                  >
                    <Pencil size={11} /> Edit
                  </button>
                  <button
                    onClick={() => setMode("preview")}
                    className={`flex items-center gap-1 px-2.5 py-1.5 text-[12px] ${mode === "preview" ? "bg-line2 text-ink" : "text-muted"}`}
                  >
                    <Eye size={11} /> Preview
                  </button>
                </div>
              </div>
            </Card>

            {mode === "edit" ? (
              <Card className="p-4">
                <label className="label">Subject</label>
                <input className="input mb-4" value={subject} onChange={(e) => setSubject(e.target.value)} />
                <label className="label">Body</label>
                <textarea
                  className="input min-h-[300px] leading-relaxed"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-faint">
                    {body.trim().split(/\s+/).filter(Boolean).length} words ·{" "}
                    {boot.settings.guardrails.redirectAll ? "test mode" : "live mode"}
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void regenerate()} disabled={busy === "regen"}>
                      {busy === "regen" ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} Rewrite
                      opener
                    </Button>
                    <Button size="sm" onClick={() => void persist(false)}>
                      <Save size={12} /> Save
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-faint hover:text-brick"
                      onClick={async () => {
                        await del(`/api/drafts/${active.id}`);
                        setActiveId(null);
                        await load();
                        await reload();
                      }}
                    >
                      <Trash2 size={12} />
                    </Button>
                  </div>
                </div>
              </Card>
            ) : (
              <Card className="overflow-hidden">
                <div className="border-b border-line bg-line2/40 px-4 py-2.5">
                  <p className="text-[11px] uppercase tracking-[0.08em] text-muted">From</p>
                  <p className="text-[12.5px]">
                    {boot.settings.senderName} &lt;{boot.settings.smtp.fromEmail || boot.settings.senderEmail}&gt;
                  </p>
                  <p className="mt-1.5 text-[11px] uppercase tracking-[0.08em] text-muted">To</p>
                  <p className="text-[12.5px]">
                    {boot.settings.guardrails.redirectAll
                      ? `${boot.settings.testInbox || "no test inbox set"} (intended: ${active.person.email ?? active.person.name})`
                      : active.person.email}
                  </p>
                  <p className="mt-1.5 text-[11px] uppercase tracking-[0.08em] text-muted">Subject</p>
                  <p className="text-[13px] font-medium">{subject}</p>
                </div>
                <div className="whitespace-pre-wrap px-4 py-4 text-[13.5px] leading-relaxed text-ink2">{body}</div>
              </Card>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <Card className="p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px]">Checks</h3>
                  {checks ? (
                    <span
                      className={`mono ${checks.score >= 90 ? "text-forest" : checks.score >= 70 ? "text-amber" : "text-brick"}`}
                    >
                      {checks.score}/100
                    </span>
                  ) : null}
                </div>
                <div className="mt-2 space-y-1.5">
                  {(checks?.checks ?? []).map((c) => (
                    <div key={c.label} className="flex items-start gap-1.5">
                      {c.state === "pass" ? (
                        <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-forest" />
                      ) : c.state === "warn" ? (
                        <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber" />
                      ) : (
                        <XCircle size={12} className="mt-0.5 shrink-0 text-brick" />
                      )}
                      <p className="text-[11.5px] leading-snug text-muted">
                        <span className="text-ink2">{c.label}</span> — {c.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-4">
                <h3 className="text-[15px]">What this email is built on</h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {active.grounding.length ? (
                    active.grounding.map((g) => (
                      <span key={g} className="chip">
                        {g}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11.5px] text-faint">No overlap recorded</span>
                  )}
                </div>
                <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                  The opener can only use these facts. If the model invents something, the sentence is rejected and the
                  grounded fallback is used instead.
                </p>
                <div className="mt-3 border-t border-line2 pt-3">
                  <p className="label mb-1">Why ranked {active.score}/100</p>
                  <div className="flex flex-wrap gap-1">
                    {active.reasons
                      .filter((r) => r.points > 0)
                      .slice(0, 3)
                      .map((r) => (
                        <span key={r.label} className="chip chip-green">
                          {r.label}
                        </span>
                      ))}
                  </div>
                </div>
              </Card>
            </div>

            {result ? (
              <div
                className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-[12.5px] ${
                  result.ok ? "border-forest/20 bg-forestsoft text-forest" : "border-brick/25 bg-bricksoft text-brick"
                }`}
              >
                <ShieldCheck size={14} className="mt-0.5 shrink-0" />
                <span className="leading-relaxed">{result.detail}</span>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3">
              <p className="text-[12px] text-muted">
                {active.status === "sent" ? (
                  <>Already handled · <button className="linkish" onClick={() => go("outreach")}>see outreach</button></>
                ) : boot.settings.guardrails.redirectAll ? (
                  <>Guardrail on — this goes to {boot.settings.testInbox || "your test inbox"}, never {active.person.name}.</>
                ) : (
                  <>Live mode — this will reach {active.person.email ?? active.person.name}.</>
                )}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  onClick={() => void sendNow([active.id])}
                  disabled={busy === "send" || active.status === "sent"}
                >
                  {busy === "send" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  {active.status === "sent" ? "Sent" : "Send"}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
