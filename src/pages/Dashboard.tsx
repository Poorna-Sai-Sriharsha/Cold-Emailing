/**
 * Today: the next step for this user, the six counters, the strongest matches
 * and recent activity. Counts come from /api/stats; the shortlist is the top of
 * the same ranking the Founders screen shows.
 */
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Sparkles,
  Mail,
  Users,
  Send,
  MousePointerClick,
  Database,
  CircleCheck,
  XCircle,
  CalendarClock,
} from "lucide-react";
import type { Ctx } from "../App";
import { api, relTime } from "../lib/api";
import type { PersonCard, Stats } from "../lib/types";
import { Avatar, Card, Empty, Loading, ScoreRing } from "../components/ui";

export default function Dashboard({ ctx }: { ctx: Ctx }) {
  const { boot, go, notify } = ctx;
  const [stats, setStats] = useState<Stats | null>(null);
  const [top, setTop] = useState<PersonCard[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const [s, p] = await Promise.all([
          api<Stats>("/api/stats"),
          api<{ people: PersonCard[] }>("/api/people?minScore=1"),
        ]);
        setStats(s);
        setTop(p.people.slice(0, 5));
      } catch (e) {
        notify(e instanceof Error ? e.message : "Could not load your dashboard", "err");
      } finally {
        setLoading(false);
      }
    })();
  }, [boot.counts.drafts, boot.counts.sent, notify]);

  const profile = boot.profile;
  const next =
    !profile || !profile.name
      ? {
          title: "Start with your background",
          body: "Upload your CV or answer five questions. Everything downstream — the ranking, the reason, the email — is built from these facts.",
          action: "Add your profile",
          tab: "profile" as const,
        }
      : boot.counts.drafts === 0
        ? {
            title: "Your founders are ranked",
            body: `We matched your profile against ${boot.dataset.founders} founders. Pick a few and we will write one opening line per person, grounded in a fact you share.`,
            action: "See ranked founders",
            tab: "people" as const,
          }
        : boot.counts.sent === 0
          ? {
              title: `${boot.counts.drafts} email${boot.counts.drafts === 1 ? "" : "s"} waiting for your review`,
              body: "Edit anything you like. Nothing sends until you press send, and the test-inbox guardrail is on by default.",
              action: "Review drafts",
              tab: "review" as const,
            }
          : {
              title: "Keep the loop going",
              body: "Follow up once, then stop. A reply is worth more than ten more sends — mark them as they come in.",
              action: "Open outreach",
              tab: "outreach" as const,
            };

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="rise space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.12em] text-faint">
            {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <h1 className="mt-1 text-[34px] leading-tight">
            {greeting}
            {profile?.name ? `, ${profile.name.split(" ")[0]}` : ""}.
          </h1>
        </div>
        {profile?.sample ? (
          <button className="chip chip-amber" onClick={() => go("profile")}>
            <Sparkles size={12} /> Sample profile loaded — replace it with yours
          </button>
        ) : null}
      </header>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-xl">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-forest">Next step</p>
            <h2 className="mt-1.5 text-[24px] leading-snug">{next.title}</h2>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{next.body}</p>
          </div>
          <button className="btn btn-primary shrink-0" onClick={() => go(next.tab)}>
            {next.action} <ArrowRight size={14} />
          </button>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {[
          { label: "Founders ranked", value: boot.dataset.founders, icon: Users, note: `${boot.dataset.startups} startups` },
          { label: "Drafts ready", value: stats?.drafts ?? "—", icon: Mail, note: "awaiting your review" },
          { label: "Sent", value: stats?.sent ?? "—", icon: Send, note: "test sends included" },
          { label: "Opens", value: stats ? `${stats.openRate}%` : "—", icon: MousePointerClick, note: stats ? `${stats.opened} of ${stats.sent}` : "counting" },
          { label: "Failed", value: stats?.failed ?? "—", icon: XCircle, note: "seen in Outreach" },
          { label: "Follow-ups due", value: stats?.dueFollowups ?? "—", icon: CalendarClock, note: "replied sends are skipped" },
        ].map(({ label, value, icon: Icon, note }) => (
          <Card key={label} className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-muted">{label}</span>
              <Icon size={14} className="text-faint" />
            </div>
            <p className="stat mt-2">{value}</p>
            <p className="mt-1 text-[11px] text-faint">{note}</p>
          </Card>
        ))}
      </div>

      {/* items-start: the shortlist sizes to its rows instead of stretching to
          match the taller side column and leaving a block of empty card. */}
      <div className="grid items-start gap-5 lg:grid-cols-[1.35fr_1fr]">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-[19px]">Your strongest matches</h3>
              <p className="text-[12px] text-muted">Ranked on facts from your profile, with the reason shown</p>
            </div>
            <button className="btn btn-sm" onClick={() => go("people")}>
              All founders
            </button>
          </div>

          {loading ? (
            <Loading label="Ranking founders against your profile…" />
          ) : top.length === 0 ? (
            <Empty
              title="No matches yet"
              body="Add a few skills, sectors and a city to your profile and the ranking will fill in."
              action={
                <button className="btn btn-primary" onClick={() => go("profile")}>
                  Complete profile
                </button>
              }
            />
          ) : (
            <div className="divide-y divide-line2">
              {top.map((p) => (
                <button
                  key={p.id}
                  onClick={() => go("people")}
                  className="flex w-full items-center gap-3 py-3 text-left transition hover:bg-line2/40"
                >
                  <ScoreRing score={p.score} size={38} />
                  <Avatar name={p.name} size={32} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-medium">{p.name}</p>
                    <p className="truncate text-[12px] text-muted">
                      {p.role} · {p.startup.name}, {p.startup.city}
                    </p>
                  </div>
                  <span className="hidden shrink-0 text-right text-[11.5px] text-forest sm:block">
                    {p.reasons.filter((r) => r.points > 0)[0]?.label ?? "…"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <h3 className="text-[19px]">Recent activity</h3>
            {!stats?.activity?.length ? (
              <p className="mt-3 text-[12.5px] leading-relaxed text-muted">
                Nothing yet. Drafted emails, sends, opens and replies all appear here.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {stats.activity.slice(0, 7).map((a, i) => (
                  <li key={i} className="flex gap-2.5">
                    <CircleCheck size={13} className="mt-0.5 shrink-0 text-forest/60" />
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] text-ink2">{a.detail}</p>
                      <p className="text-[11px] text-faint">
                        {a.kind.replace(/_/g, " ")} · {relTime(a.at)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
              <Database size={13} /> Where the data comes from
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink2">
              {boot.dataset.startups} startups and {boot.dataset.founders} founders, curated by hand from company pages,
              funding coverage and founder interviews. Public pages only — no logins, no purchased lists.
            </p>
            <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
              Emails are either read from the company's own public pages and commit history (the exact URL is kept
              beside every one) or generated from name and domain. Nothing is called verified until a check runs.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
