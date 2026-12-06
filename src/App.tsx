/**
 * App shell: checks the session, loads the workspace bootstrap, and renders one
 * of the five flow screens behind a fixed sidebar (desktop) or a scrollable
 * chip bar (mobile). All page-level data comes from `ctx.boot` and is refreshed
 * through `ctx.reload`.
 */
import { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  UserRound,
  Users,
  Mail,
  Send,
  Settings2,
  Loader2,
  LogOut,
} from "lucide-react";
import { api, post } from "./lib/api";
import type { Bootstrap, User } from "./lib/types";
import { Avatar, Toast } from "./components/ui";
import AuthPage from "./pages/Auth";
import Dashboard from "./pages/Dashboard";
import ProfilePage from "./pages/Profile";
import People from "./pages/People";
import Drafts from "./pages/Drafts";
import Outreach from "./pages/Outreach";
import SettingsPage from "./pages/Settings";

export type Tab = "today" | "profile" | "people" | "review" | "outreach" | "settings";

export type Ctx = {
  boot: Bootstrap;
  reload: () => Promise<void>;
  notify: (message: string, tone?: "ok" | "err") => void;
  go: (tab: Tab, draftId?: string) => void;
};

const NAV: { id: Tab; label: string; icon: typeof Mail }[] = [
  { id: "today", label: "Today", icon: LayoutDashboard },
  { id: "profile", label: "Your profile", icon: UserRound },
  { id: "people", label: "Founders", icon: Users },
  { id: "review", label: "Review & send", icon: Mail },
  { id: "outreach", label: "Outreach", icon: Send },
  { id: "settings", label: "Settings", icon: Settings2 },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [hasUsers, setHasUsers] = useState(true);
  const [authChecked, setAuthChecked] = useState(false);
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("today");
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "err" } | null>(null);
  const [focusDraft, setFocusDraft] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      setBoot(await api<Bootstrap>("/api/bootstrap"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the API");
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const s = await api<{ hasUsers: boolean; user: User | null }>("/api/auth/status");
        setHasUsers(s.hasUsers);
        setUser(s.user);
      } catch {
        setError("The API is not responding");
      } finally {
        setAuthChecked(true);
      }
    })();
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setBoot(null);
    };
    window.addEventListener("founding:auth", onExpired);
    return () => window.removeEventListener("founding:auth", onExpired);
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const notify = useCallback((message: string, tone: "ok" | "err" = "ok") => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3600);
  }, []);

  const go = useCallback((next: Tab, draftId?: string) => {
    setTab(next);
    setFocusDraft(draftId);
    window.scrollTo({ top: 0 });
  }, []);

  async function logout() {
    try {
      await post("/api/auth/logout");
    } catch {}
    setUser(null);
    setBoot(null);
  }

  if (!authChecked) {
    return (
      <div className="grid min-h-screen place-items-center text-muted">
        <div className="flex items-center gap-2 text-[13px]" role="status">
          <Loader2 size={16} className="animate-spin" /> Checking your session…
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPage
        hasUsers={hasUsers}
        onAuthed={(u) => {
          setHasUsers(true);
          setUser(u);
        }}
      />
    );
  }

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center p-8">
        <div className="card max-w-md p-6">
          <h2 className="text-[22px]">The API is not responding</h2>
          <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
            Start the dev server with <code className="mono rounded bg-line2 px-1">bun run dev</code> and reload. If it is
            already running, check the terminal for the first error.
          </p>
          <p className="mono mt-4 rounded-lg bg-line2/70 p-3 text-faint">{error}</p>
          <button className="btn btn-primary mt-4" onClick={() => void load()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!boot) {
    return (
      <div className="grid min-h-screen place-items-center text-muted">
        <div className="flex items-center gap-2 text-[13px]" role="status">
          <Loader2 size={16} className="animate-spin" /> Loading your workspace…
        </div>
      </div>
    );
  }

  const ctx: Ctx = { boot, reload: load, notify, go };

  return (
    <div className="min-h-dvh">
      <div className="mx-auto flex max-w-[1440px]">
        <aside className="sticky top-0 hidden h-screen w-[228px] shrink-0 flex-col border-r border-line bg-paper px-4 py-6 md:flex">
          <div className="px-2">
            <div className="flex items-baseline gap-1.5">
              <span className="font-serif text-[25px] leading-none tracking-tight">Founding</span>
              <span className="h-1.5 w-1.5 rounded-full bg-forest" />
            </div>
            <p className="mt-1 text-[11.5px] leading-snug text-faint">cold outreach for Indian startups</p>
          </div>

          <nav className="mt-8 flex flex-col gap-0.5">
            {NAV.map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              const badge =
                id === "review" && boot.counts.drafts > 0
                  ? boot.counts.drafts
                  : id === "outreach" && boot.counts.sent > 0
                    ? boot.counts.sent
                    : null;
              return (
                <button
                  key={id}
                  onClick={() => go(id)}
                  className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition ${
                    active ? "bg-forestsoft font-medium text-forest" : "text-ink2 hover:bg-line2/70"
                  }`}
                >
                  <Icon size={15.5} strokeWidth={active ? 2.1 : 1.7} />
                  <span className="flex-1">{label}</span>
                  {badge ? (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10.5px] tabular-nums ${
                        active ? "bg-forest/10 text-forest" : "bg-line2 text-muted"
                      }`}
                    >
                      {badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="mt-auto space-y-2 px-1">
            <div className="rounded-lg border border-line bg-surface/70 p-2.5">
              <p className="text-[10.5px] uppercase tracking-[0.09em] text-faint">Your database</p>
              <p className="mt-1 text-[12.5px] leading-snug text-ink2">
                {boot.dataset.startups} Indian startups
                <br />
                {boot.dataset.founders} founders
              </p>
              <p className="mono mt-1.5 text-faint">seed {boot.dataset.version}</p>
            </div>

            <div className="rounded-lg border border-line bg-surface/70 p-2.5">
              <div className="flex items-center gap-2">
                <Avatar name={boot.user.name} size={24} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-medium leading-tight">{boot.user.name}</p>
                  <p className="truncate text-[10.5px] text-faint">{boot.user.email}</p>
                </div>
                <button onClick={() => void logout()} className="text-faint hover:text-brick" aria-label="Sign out">
                  <LogOut size={13} />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 px-1 py-1">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  boot.settings.guardrails.redirectAll ? "bg-forest" : "bg-amber"
                }`}
              />
              <span className="text-[11px] text-muted">
                {boot.settings.guardrails.redirectAll ? "Test mode: all sends redirect" : "Live sending enabled"}
              </span>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-5 pb-24 pt-6 sm:px-8 md:pt-8">
          {/* Mobile nav: edge-to-edge scroll, with vertical room so the chips
              never sit flush against the top of the page. */}
          <div className="no-scrollbar -mx-5 mb-6 mt-1 flex gap-1.5 overflow-x-auto px-5 py-1.5 sm:-mx-8 sm:px-8 md:hidden">
            {NAV.map(({ id, label }) => (
              <button
                key={id}
                onClick={() => go(id)}
                className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] transition ${
                  tab === id ? "border-forest bg-forest text-white" : "border-line bg-surface text-muted"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "today" && <Dashboard ctx={ctx} />}
          {tab === "profile" && <ProfilePage ctx={ctx} />}
          {tab === "people" && <People ctx={ctx} />}
          {tab === "review" && <Drafts ctx={ctx} focusId={focusDraft} />}
          {tab === "outreach" && <Outreach ctx={ctx} />}
          {tab === "settings" && <SettingsPage ctx={ctx} />}
        </main>
      </div>

      {toast ? <Toast message={toast.message} tone={toast.tone} /> : null}
    </div>
  );
}
