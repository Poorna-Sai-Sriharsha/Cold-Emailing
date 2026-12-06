/**
 * Settings: sender identity, the test-inbox guardrail, SMTP, the local model,
 * and the template every draft starts from. Saved as one row per workspace.
 */
import { useState } from "react";
import { Check, Loader2, ShieldCheck, Server, Sparkles, AlertTriangle, RotateCcw } from "lucide-react";
import type { Ctx } from "../App";
import { patch, post } from "../lib/api";
import type { Settings } from "../lib/types";
import { Button, Card, Field } from "../components/ui";

export default function SettingsPage({ ctx }: { ctx: Ctx }) {
  const { boot, reload, notify } = ctx;
  const [s, setS] = useState<Settings>(boot.settings);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<"smtp" | "ai" | null>(null);
  // Two separate results: a model test must not overwrite the SMTP verdict.
  const [testResult, setTestResult] = useState<{ smtp?: { ok: boolean; detail: string }; ai?: { ok: boolean; detail: string } }>({});

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setS((prev) => ({ ...prev, [key]: value }));

  async function save() {
    setSaving(true);
    try {
      const res = await patch<{ settings: Settings }>("/api/settings", s);
      setS(res.settings);
      await reload();
      notify("Settings saved.");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not save", "err");
    } finally {
      setSaving(false);
    }
  }

  async function test(kind: "smtp" | "ai") {
    setTesting(kind);
    setTestResult((prev) => ({ ...prev, [kind]: undefined }));
    try {
      await save();
      const res = await post<{ ok: boolean; detail: string }>(`/api/settings/test-${kind}`);
      setTestResult((prev) => ({ ...prev, [kind]: res }));
    } catch (e) {
      setTestResult((prev) => ({ ...prev, [kind]: { ok: false, detail: e instanceof Error ? e.message : "Failed" } }));
    } finally {
      setTesting(null);
    }
  }

  const variables = [
    "{{firstName}}",
    "{{startup}}",
    "{{sector}}",
    "{{city}}",
    "{{connection}}",
    "{{myName}}",
    "{{headline}}",
    "{{proof}}",
    "{{signature}}",
  ];

  return (
    <div className="rise grid gap-5 xl:grid-cols-[1.5fr_1fr]">
      <div className="space-y-5">
        <header>
          <h1 className="text-[32px] leading-tight">Settings</h1>
          <p className="mt-1 text-[13.5px] text-muted">
            Sending identity, guardrails, the local model, and the template every draft starts from.
          </p>
        </header>

        <Card className="p-5">
          <h2 className="text-[19px]">Who the email comes from</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <Field label="Your name">
              <input className="input" value={s.senderName} onChange={(e) => set("senderName", e.target.value)} />
            </Field>
            <Field label="Reply-to address">
              <input className="input" value={s.senderEmail} onChange={(e) => set("senderEmail", e.target.value)} />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Signature" hint="Rendered at {{signature}} in the template.">
              <textarea
                className="input min-h-[80px]"
                value={s.signature}
                onChange={(e) => set("signature", e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Public URL of this app" hint="Used for tracking pixels, click redirects and unsubscribe links.">
              <input className="input" value={s.appUrl} onChange={(e) => set("appUrl", e.target.value)} />
            </Field>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-[19px]">
                <ShieldCheck size={17} className="text-forest" /> Safety guardrail
              </h2>
              <p className="mt-0.5 max-w-lg text-[12.5px] leading-relaxed text-muted">
                With this on, every send is redirected to one inbox you control. The recipient is recorded as intended,
                but the message never reaches them. This is what makes the tool safe to demo.
              </p>
            </div>
            <button
              onClick={() => set("guardrails", { ...s.guardrails, redirectAll: !s.guardrails.redirectAll })}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                s.guardrails.redirectAll ? "bg-forest" : "bg-line"
              }`}
              aria-label="Toggle test mode"
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                  s.guardrails.redirectAll ? "left-[22px]" : "left-0.5"
                }`}
              />
            </button>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Test inbox" hint="Your own address. Required while the guardrail is on.">
              <input
                className="input"
                value={s.testInbox}
                onChange={(e) => set("testInbox", e.target.value)}
                placeholder="you@example.com"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Daily cap">
                <input
                  className="input"
                  type="number"
                  value={s.guardrails.dailyCap}
                  onChange={(e) => set("guardrails", { ...s.guardrails, dailyCap: Number(e.target.value) })}
                />
              </Field>
              <Field label="Gap (seconds)">
                <input
                  className="input"
                  type="number"
                  value={s.guardrails.delaySeconds}
                  onChange={(e) => set("guardrails", { ...s.guardrails, delaySeconds: Number(e.target.value) })}
                />
              </Field>
            </div>
          </div>

          {!s.guardrails.redirectAll ? (
            <p className="mt-3 flex items-start gap-1.5 rounded-lg border border-amber/25 bg-ambersoft px-3 py-2 text-[11.5px] leading-relaxed text-amber">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              Live mode is on. Only do this with a real SMTP account and people who expect your email.
            </p>
          ) : null}
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-[19px]">
            <Server size={16} /> SMTP
          </h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Optional. Without it, sends are captured to <span className="mono">data/outbox</span> and the flow still runs.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <Field label="Host">
              <input className="input" value={s.smtp.host} onChange={(e) => set("smtp", { ...s.smtp, host: e.target.value })} placeholder="smtp.gmail.com" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Port">
                <input
                  className="input"
                  type="number"
                  value={s.smtp.port}
                  onChange={(e) => set("smtp", { ...s.smtp, port: Number(e.target.value) })}
                />
              </Field>
              <Field label="TLS">
                <select
                  className="input"
                  value={s.smtp.secure ? "1" : "0"}
                  onChange={(e) => set("smtp", { ...s.smtp, secure: e.target.value === "1" })}
                >
                  <option value="0">STARTTLS (587)</option>
                  <option value="1">Implicit TLS (465)</option>
                </select>
              </Field>
            </div>
            <Field label="Username">
              <input className="input" value={s.smtp.user} onChange={(e) => set("smtp", { ...s.smtp, user: e.target.value })} />
            </Field>
            <Field label="Password / app password" hint="Stored in the local SQLite file only. Never in the repo.">
              <input
                className="input"
                type="password"
                value={s.smtp.pass}
                onChange={(e) => set("smtp", { ...s.smtp, pass: e.target.value })}
                placeholder={s.hasPass ? "saved" : ""}
              />
            </Field>
            <Field label="From name">
              <input className="input" value={s.smtp.fromName} onChange={(e) => set("smtp", { ...s.smtp, fromName: e.target.value })} />
            </Field>
            <Field label="From address">
              <input className="input" value={s.smtp.fromEmail} onChange={(e) => set("smtp", { ...s.smtp, fromEmail: e.target.value })} />
            </Field>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <Button size="sm" onClick={() => void test("smtp")} disabled={testing === "smtp"}>
              {testing === "smtp" ? <Loader2 size={12} className="animate-spin" /> : null} Test connection
            </Button>
            {testResult.smtp ? (
              <span className={`text-[11.5px] ${testResult.smtp.ok ? "text-forest" : "text-brick"}`}>
                {testResult.smtp.detail}
              </span>
            ) : null}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-[19px]">
            <Sparkles size={16} className="text-forest" /> The model
          </h2>
          <p className="mt-0.5 max-w-xl text-[12.5px] leading-relaxed text-muted">
            No API key, no vendor. Point this at Ollama or any OpenAI-compatible server running an open model. It writes
            one sentence per email, from the facts the ranker already chose. If it is offline, the grounded template
            takes over silently.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <Field label="Enabled">
              <select
                className="input"
                value={s.ai.enabled ? "1" : "0"}
                onChange={(e) => set("ai", { ...s.ai, enabled: e.target.value === "1" })}
              >
                <option value="1">Use the model when available</option>
                <option value="0">Always use the grounded template</option>
              </select>
            </Field>
            <Field label="Protocol">
              <select
                className="input"
                value={s.ai.provider}
                onChange={(e) => set("ai", { ...s.ai, provider: e.target.value as Settings["ai"]["provider"] })}
              >
                <option value="ollama">Ollama</option>
                <option value="openai-compatible">OpenAI-compatible</option>
              </select>
            </Field>
            <Field label="Base URL">
              <input className="input" value={s.ai.baseUrl} onChange={(e) => set("ai", { ...s.ai, baseUrl: e.target.value })} />
            </Field>
            <Field label="Model">
              <input className="input" value={s.ai.model} onChange={(e) => set("ai", { ...s.ai, model: e.target.value })} />
            </Field>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <Button size="sm" onClick={() => void test("ai")} disabled={testing === "ai"}>
              {testing === "ai" ? <Loader2 size={12} className="animate-spin" /> : null} Test model
            </Button>
            {testResult.ai ? (
              <span className={`text-[11.5px] ${testResult.ai.ok ? "text-forest" : "text-brick"}`}>
                {testResult.ai.detail}
              </span>
            ) : null}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-[19px]">Template</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Most of every email is fixed text you can read and edit. One line is generated per person; the rest never
            changes, which is what keeps it true.
          </p>
          <div className="mt-3">
            <Field label="Subject">
              <input
                className="input"
                value={s.template?.subject ?? "{{firstName}} — a question about {{startup}}"}
                onChange={(e) =>
                  set("template", { subject: e.target.value, body: s.template?.body ?? defaultBodyText() })
                }
              />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Body">
              <textarea
                className="input min-h-[220px] font-mono text-[12px] leading-relaxed"
                value={s.template?.body ?? defaultBodyText()}
                onChange={(e) =>
                  set("template", { subject: s.template?.subject ?? "{{firstName}} — a question about {{startup}}", body: e.target.value })
                }
              />
            </Field>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {variables.map((v) => (
              <span key={v} className="chip mono">
                {v}
              </span>
            ))}
            <span className="chip mono">{"{a|b}"}</span>
            <span className="chip mono">{"{{#if x}}…{{/if}}"}</span>
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              onClick={async () => {
                await post("/api/template/reset");
                await reload();
                setS((prev) => ({ ...prev, template: null }));
                notify("Template reset.");
              }}
            >
              <RotateCcw size={12} /> Reset to default
            </Button>
          </div>
        </Card>

        <div className="sticky bottom-4 flex items-center justify-between rounded-xl border border-line bg-surface/95 p-3 shadow-sm backdrop-blur">
          <p className="text-[12px] text-muted">
            {s.guardrails.redirectAll ? "Test mode" : "Live mode"} · {s.smtp.host ? "SMTP configured" : "no SMTP (capture)"}
          </p>
          <Button variant="primary" onClick={() => void save()} disabled={saving}>
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save settings
          </Button>
        </div>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
        <Card className="p-5">
          <h3 className="text-[17px]">Where things are stored</h3>
          <ul className="mt-2 space-y-2 text-[12px] leading-relaxed text-muted">
            <li>
              <span className="mono text-ink2">data/app.db</span> — profile, drafts, sends, events. SQLite, one file.
            </li>
            <li>
              <span className="mono text-ink2">data/outbox/</span> — captured messages when SMTP is off.
            </li>
            <li>
              <span className="mono text-ink2">data/startups.json</span> — the curated dataset.
            </li>
          </ul>
          <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
            Nothing leaves this machine except the request to your own model server and, if you configure it, SMTP.
          </p>
        </Card>

        <Card className="p-5">
          <h3 className="text-[17px]">Danger zone</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            Clears drafts, sends, events and the suppression list. Your profile and the dataset stay.
          </p>
          <Button
            size="sm"
            className="mt-3"
            onClick={async () => {
              if (!window.confirm("Clear all drafts, sends and events?")) return;
              await post("/api/reset");
              await reload();
              notify("Workspace cleared.");
            }}
          >
            <RotateCcw size={12} /> Reset outreach data
          </Button>
        </Card>

        <Card className="p-5">
          <h3 className="text-[17px]">A note on honesty</h3>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
            Founder roles drift, and a pattern guess is not an address. The dataset marks itself as curated, not live;
            every candidate is labelled unverified until you check it. That is deliberate — the cost of a wrong email
            is higher than the cost of a check.
          </p>
        </Card>
      </aside>
    </div>
  );
}

/** The body a fresh workspace starts with; Settings stores an override. */
function defaultBodyText() {
  return `Hi {{firstName}},

{{connection}}

I'm {{myName}}{{#if headline}}, {{headline}}{{/if}}. {{#if proof}}{{proof}} {{/if}}I'm trying to learn how teams like {{startup}} are actually run, and I'd rather ask you than guess.

Would you have 15 minutes in the next couple of weeks? I'll work around whatever your calendar looks like.

{{signature}}`;
}
