/**
 * Outreach: the funnel, follow-ups that are due, and every contact with its
 * status, timeline and the message exactly as it was sent. Replies and bounces
 * are marked by hand; the app never infers an outcome.
 */
import { useEffect, useState } from "react";
import {
  Download,
  MousePointerClick,
  MailOpen,
  Reply,
  Send,
  AlertTriangle,
  ChevronDown,
  Ban,
  CalendarClock,
  Loader2,
} from "lucide-react";
import type { Ctx } from "../App";
import { api, post, relTime } from "../lib/api";
import type { DueFollowup, Outreach as OutreachData, Stats } from "../lib/types";
import { Button, Card, Empty, Loading } from "../components/ui";

const STATUS_STYLE: Record<string, string> = {
  sent: "chip",
  opened: "chip chip-green",
  replied: "chip chip-green",
  clicked: "chip chip-amber",
  bounced: "chip chip-brick",
  unsubscribed: "chip chip-brick",
  failed: "chip chip-brick",
};

export default function Outreach({ ctx }: { ctx: Ctx }) {
  const [data, setData] = useState<OutreachData | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [due, setDue] = useState<DueFollowup[]>([]);
  const [following, setFollowing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    try {
      const [o, s, d] = await Promise.all([
        api<OutreachData>("/api/outreach"),
        api<Stats>("/api/stats"),
        api<{ due: DueFollowup[] }>("/api/followups/due"),
      ]);
      setData(o);
      setStats(s);
      setDue(d.due);
    } catch (e) {
      ctx.notify(e instanceof Error ? e.message : "Could not load outreach", "err");
    } finally {
      setLoading(false);
    }
  }

  async function sendFollowups(ids?: string[]) {
    const targets = ids ?? due.map((d) => d.contact_id);
    if (!targets.length) return;
    setFollowing(true);
    try {
      const res = await post<{ results: { id: string; ok: boolean; detail: string }[] }>("/api/followups/run", {
        ids: targets,
      });
      const ok = res.results.filter((r) => r.ok).length;
      if (ok) ctx.notify(`${ok} follow-up${ok === 1 ? "" : "s"} handled.`);
      else ctx.notify(res.results[0]?.detail ?? "Nothing was sent.", "err");
      await load();
      await ctx.reload();
    } catch (e) {
      ctx.notify(e instanceof Error ? e.message : "Could not send follow-ups", "err");
    } finally {
      setFollowing(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function mark(id: string, status: "replied" | "bounced") {
    await post(`/api/outreach/${id}/mark`, { status });
    ctx.notify(status === "replied" ? "Marked as replied." : "Marked as bounced.");
    await load();
  }

  const contacts = data?.contacts ?? [];

  // An empty tracker is a claim about the data; only make it once it has landed.
  if (loading) {
    return (
      <div className="rise space-y-5">
        <header>
          <h1 className="text-[32px] leading-tight">Outreach</h1>
        </header>
        <Card>
          <Loading label="Loading every send and its events…" />
        </Card>
      </div>
    );
  }
  const funnel = [
    { label: "Sent", value: stats?.sent ?? 0, icon: Send, color: "#1c3b2e" },
    { label: "Opened", value: stats?.opened ?? 0, icon: MailOpen, color: "#2c5543" },
    { label: "Clicked", value: stats?.clicked ?? 0, icon: MousePointerClick, color: "#a15c1e" },
    { label: "Replied", value: stats?.replied ?? 0, icon: Reply, color: "#5b7b62" },
  ];

  return (
    <div className="rise space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[32px] leading-tight">Outreach</h1>
          <p className="mt-1 text-[13.5px] text-muted">
            Who was contacted, what happened next, and what you owe them. Mark replies by hand — the tool never pretends
            to know.
          </p>
        </div>
        <div className="flex gap-2">
          <a href="/api/export.csv" className="btn btn-sm">
            <Download size={12} /> Export CSV
          </a>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {funnel.map(({ label, value, icon: Icon, color }) => (
          <Card key={label} className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-muted">{label}</span>
              <Icon size={14} style={{ color }} />
            </div>
            <p className="stat mt-2">{value}</p>
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-line2">
              <div
                className="h-full rounded-full"
                style={{ width: `${stats?.sent ? Math.max(4, (value / stats.sent) * 100) : 0}%`, background: color }}
              />
            </div>
          </Card>
        ))}
      </div>

      {due.length ? (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[17px]">Follow-ups due ({due.length})</h3>
              <p className="text-[12px] text-muted">
                Sent, no reply, no follow-up yet, and the campaign has a follow-up template.
              </p>
            </div>
            <Button size="sm" variant="primary" disabled={following} onClick={() => void sendFollowups()}>
              {following ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Send all due
            </Button>
          </div>
          <div className="mt-2 divide-y divide-line2">
            {due.map((d) => (
              <div key={d.contact_id} className="flex items-center gap-3 py-2">
                <CalendarClock size={13} className="shrink-0 text-forest" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px]">
                    {d.person_name} <span className="text-muted">· {d.startup_name}</span>
                  </p>
                  <p className="text-[11px] text-faint">
                    {d.days_since} day{d.days_since === 1 ? "" : "s"} since the first email · {d.campaign_name}
                  </p>
                </div>
                <Button size="sm" disabled={following} onClick={() => void sendFollowups([d.contact_id])}>
                  Send
                </Button>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {!contacts.length ? (
        <Card>
          <Empty
            icon={<Send size={20} />}
            title="Nothing sent yet"
            body="Drafts become sends here. With no SMTP configured the app captures messages to data/outbox and still records opens and clicks, so you can test the whole loop."
            action={
              <Button variant="primary" onClick={() => ctx.go("review")}>
                Review drafts
              </Button>
            }
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden grid-cols-[1.6fr_1.6fr_0.7fr_0.9fr_0.7fr_auto] gap-3 border-b border-line bg-line2/40 px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted md:grid">
            <span>Founder</span>
            <span>Subject</span>
            <span>Status</span>
            <span>Sent</span>
            <span>Opened</span>
            <span />
          </div>
          <div className="divide-y divide-line2">
            {contacts.map((c) => (
              <div key={c.id}>
                <button
                  onClick={() => setOpen(open === c.id ? null : c.id)}
                  className="grid w-full grid-cols-2 items-center gap-3 px-4 py-3 text-left transition hover:bg-line2/30 md:grid-cols-[1.6fr_1.6fr_0.7fr_0.9fr_0.7fr_auto]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">{c.person_name}</p>
                    <p className="truncate text-[11.5px] text-muted">
                      {c.startup_name} · {c.sector}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[12.5px] text-ink2">{c.subject}</p>
                    <p className="truncate text-[10.5px] text-faint">
                      {Number(c.step) === 1 ? "Follow-up" : "Initial"}
                      {c.campaign_name ? ` · ${c.campaign_name}` : ""}
                    </p>
                  </div>
                  <span className={`${STATUS_STYLE[c.status] ?? "chip"} w-fit capitalize`}>{c.status}</span>
                  <span className="text-[11.5px] text-muted">{relTime(c.sent_at)}</span>
                  <span className="text-[11.5px] text-muted">{c.opened_at ? relTime(c.opened_at) : "—"}</span>
                  <ChevronDown size={13} className={`text-faint transition ${open === c.id ? "rotate-180" : ""}`} />
                </button>

                {open === c.id ? (
                  <div className="rise border-t border-line2 bg-paper/60 px-4 py-4">
                    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                      <div>
                        <p className="label">Message as sent</p>
                        <div className="rounded-lg border border-line bg-surface p-3">
                          <p className="text-[12px] text-muted">
                            To {c.actual_to}
                            {c.actual_to !== c.intended_to ? ` (intended ${c.intended_to})` : ""} · via {c.transport}
                          </p>
                          {c.error ? (
                            <p className="mt-1 rounded bg-bricksoft px-2 py-1 text-[11.5px] text-brick">{c.error}</p>
                          ) : null}
                          <p className="mt-2 text-[12.5px] font-medium">{c.subject}</p>
                          <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink2">{c.body}</p>
                        </div>
                      </div>
                      <div>
                        <p className="label">Timeline</p>
                        <ul className="space-y-2">
                          {c.events.map((e, i) => (
                            <li key={i} className="flex gap-2 text-[11.5px]">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-forest/50" />
                              <span className="text-ink2">
                                {e.detail}
                                <span className="block text-faint">
                                  {e.kind.replace(/_/g, " ")} · {relTime(e.at)}
                                </span>
                              </span>
                            </li>
                          ))}
                          {!c.events.length ? <li className="text-[11.5px] text-faint">No events recorded.</li> : null}
                        </ul>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {c.status !== "failed" ? (
                            <>
                              <Button size="sm" onClick={() => void mark(c.id, "replied")}>
                                <Reply size={11} /> Mark replied
                              </Button>
                              <Button size="sm" onClick={() => void mark(c.id, "bounced")}>
                                <Ban size={11} /> Mark bounced
                              </Button>
                            </>
                          ) : null}
                          {Number(c.step) === 0 && (c.status === "sent" || c.status === "opened" || c.status === "clicked") ? (
                            <Button size="sm" disabled={following} onClick={() => void sendFollowups([c.id])}>
                              {following ? <Loader2 size={11} className="animate-spin" /> : <CalendarClock size={11} />} Send
                              follow-up now
                            </Button>
                          ) : null}
                          <a href={`/u/${c.token}`} target="_blank" rel="noreferrer" className="btn btn-sm">
                            Unsubscribe page
                          </a>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="flex items-start gap-2 rounded-xl border border-line bg-surface px-4 py-3">
        <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber" />
        <p className="text-[11.5px] leading-relaxed text-muted">
          Opens and clicks are only recorded while this app is reachable at the URL in Settings. A pixel is a weak
          signal — Apple Mail privacy protection blocks most of them. Replies are the number that matters.
        </p>
      </div>
    </div>
  );
}
