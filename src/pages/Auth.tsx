/**
 * Sign in, or create an account. Every account on one install shares the same
 * workspace, and the sample credentials always sign in.
 */
import { useState } from "react";
import { Loader2, ArrowRight, CornerDownLeft } from "lucide-react";
import { api, post } from "../lib/api";
import type { User } from "../lib/types";

export default function AuthPage({ hasUsers, onAuthed }: { hasUsers: boolean; onAuthed: (u: User) => void }) {
  const [mode, setMode] = useState<"register" | "login">(hasUsers ? "login" : "register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isRegister = mode === "register";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = isRegister
        ? await post<{ user: User }>("/api/auth/register", { name, email, password })
        : await post<{ user: User }>("/api/auth/login", { email, password });
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="hidden flex-col justify-between border-r border-line bg-paper p-10 lg:flex">
        <div className="flex items-baseline gap-1.5">
          <span className="font-serif text-[27px] leading-none tracking-tight">Founding</span>
          <span className="h-1.5 w-1.5 rounded-full bg-forest" />
        </div>

        <div className="max-w-md">
          <h1 className="text-[42px] leading-[1.1]">
            A cold email that
            <br />
            sounds like you
            <br />
            wrote it.
          </h1>
          <p className="mt-4 text-[13.5px] leading-relaxed text-muted">
            Add your background. Founding ranks 292 founders at 148 Indian startups against it, shows you the exact
            reason each one is relevant, and writes one grounded opening line per person. You review every email before
            it leaves.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <span className="chip chip-green">no API keys</span>
            <span className="chip">local model</span>
            <span className="chip">test inbox by default</span>
          </div>
        </div>

        <p className="text-[11.5px] leading-relaxed text-faint">
          Every account shares one workspace. Your profile, drafts and sends live in the app's own database on this machine.
        </p>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-baseline gap-1.5 lg:hidden">
            <span className="font-serif text-[26px] leading-none">Founding</span>
            <span className="h-1.5 w-1.5 rounded-full bg-forest" />
          </div>

          <h2 className="text-[27px] leading-tight">{isRegister ? "Create your account" : "Welcome back"}</h2>
          <p className="mt-1 text-[13px] text-muted">
            {isRegister
              ? "Any address works. Every account on this install shares one workspace."
              : "Sign in to your outreach workspace."}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-3.5">
            {isRegister ? (
              <label className="block">
                <span className="label">Your name</span>
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  placeholder="Poorna"
                  required
                />
              </label>
            ) : null}

            <label className="block">
              <span className="label">Email</span>
              <input
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                placeholder="you@example.com"
                required
              />
            </label>

            <label className="block">
              <span className="label">Password</span>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isRegister ? "new-password" : "current-password"}
                placeholder={isRegister ? "At least 8 characters" : "••••••••"}
                required
              />
            </label>

            {error ? (
              <p className="rounded-lg border border-brick/20 bg-bricksoft px-3 py-2 text-[12px] text-brick">{error}</p>
            ) : null}

            <button className="btn btn-primary w-full py-2.5" disabled={busy} type="submit">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} />}
              {isRegister ? "Create account" : "Sign in"}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between text-[12px]">
            <button
              type="button"
              className="text-muted hover:text-ink"
              onClick={() => {
                setMode(isRegister ? "login" : "register");
                setError("");
              }}
            >
              {isRegister ? "I already have an account" : hasUsers ? "Create a new account" : "Create the first account"}
            </button>
            <button
              type="button"
              className="flex items-center gap-1 text-faint hover:text-ink"
              onClick={() => {
                setEmail("poorna@example.com");
                setPassword("password123");
                if (!hasUsers) setName("Poorna");
                setMode(hasUsers ? "login" : "register");
              }}
            >
              <CornerDownLeft size={11} /> sample credentials
            </button>
          </div>

          <p className="mt-6 border-t border-line pt-4 text-[11px] leading-relaxed text-faint">
            Passwords are hashed with PBKDF2-SHA256 (120,000 iterations) and stored in the local database. Sessions are
            HttpOnly cookies. There is no third-party auth service.
          </p>
        </div>
      </div>
    </div>
  );
}

export async function checkAuth() {
  return api<{ hasUsers: boolean; user: User | null }>("/api/auth/status");
}
