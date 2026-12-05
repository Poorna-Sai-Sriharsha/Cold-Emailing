import { promises as dns } from "node:dns";
import net from "node:net";

/**
 * Founder emails are not in the dataset. We generate the patterns Indian
 * companies actually use, check the domain really receives mail (MX), and
 * optionally do a live SMTP RCPT probe. Everything is labelled with how it was
 * obtained so nothing is presented as verified when it is not.
 */

const ROLE_ACCOUNTS = [
  "info",
  "hello",
  "hi",
  "contact",
  "support",
  "careers",
  "jobs",
  "admin",
  "sales",
  "team",
  "press",
  "hr",
  "founders",
  "founder",
  "noreply",
  "no-reply",
];

const DISPOSABLE = ["tempmail", "mailinator", "guerrillamail", "10minutemail", "yopmail"];

export type Candidate = { address: string; pattern: string; rank: number; note: string };

export function emailCandidates(fullName: string, domain: string): Candidate[] {
  const parts = fullName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length || !domain) return [];

  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const combos: { local: string; pattern: string; rank: number }[] = [];

  if (last) {
    combos.push(
      { local: `${first}@`, pattern: "first@domain", rank: 1 },
      { local: `${first}.${last}@`, pattern: "first.last@domain", rank: 2 },
      { local: `${first[0]}${last}@`, pattern: "flast@domain", rank: 3 },
      { local: `${first}${last}@`, pattern: "firstlast@domain", rank: 4 },
      { local: `${first[0]}.${last}@`, pattern: "f.last@domain", rank: 5 },
      { local: `${last}@`, pattern: "last@domain", rank: 6 },
      { local: `${first}_${last}@`, pattern: "first_last@domain", rank: 7 },
      { local: `${first}${last[0]}@`, pattern: "firstl@domain", rank: 8 },
    );
  } else {
    combos.push({ local: `${first}@`, pattern: "first@domain", rank: 1 });
  }

  return combos.map((c) => ({
    address: `${c.local}${domain.replace(/^www\./, "")}`.replace(/@@/, "@"),
    pattern: c.pattern,
    rank: c.rank,
    note: "Pattern guess — not verified",
  }));
}

export type VerifyResult = {
  address: string;
  valid: string;
  syntax: boolean;
  role: boolean;
  disposable: boolean;
  domain: string;
  mx: string[];
  status: "deliverable" | "undeliverable" | "risky" | "mx-ok" | "unknown" | "invalid";
  checks: { label: string; state: "pass" | "warn" | "fail"; detail: string }[];
  cost: string;
};

export async function verifyEmail(address: string, opts: { smtp?: boolean } = {}): Promise<VerifyResult> {
  const checks: VerifyResult["checks"] = [];
  const trimmed = address.trim().toLowerCase();
  const syntax = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(trimmed);
  checks.push({
    label: "Syntax",
    state: syntax ? "pass" : "fail",
    detail: syntax ? "Well-formed address" : "Not a valid address",
  });

  const [local, domain = ""] = trimmed.split("@");
  const role = ROLE_ACCOUNTS.includes(local);
  const disposable = DISPOSABLE.some((d) => domain.includes(d));
  checks.push({
    label: "Role account",
    state: role ? "warn" : "pass",
    detail: role ? "Generic inbox — a human may never read it" : "Looks like a person",
  });
  checks.push({
    label: "Disposable domain",
    state: disposable ? "fail" : "pass",
    detail: disposable ? "Throwaway provider" : "Not on the throwaway list",
  });

  let mx: string[] = [];
  try {
    const records = await dns.resolveMx(domain);
    mx = records.sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
  } catch {
    try {
      const a = await dns.resolve(domain, "A");
      if (a.length) {
        mx = [`${domain} (A record, no MX)`];
      }
    } catch {
      /* nope */
    }
  }
  checks.push({
    label: "Domain mail (MX)",
    state: mx.length ? "pass" : "fail",
    detail: mx.length ? mx.slice(0, 2).join(", ") : "Domain cannot receive mail at all",
  });

  let status: VerifyResult["status"] = "unknown";
  if (!syntax || !mx.length) status = "invalid";
  else if (disposable) status = "risky";
  else status = "unknown";
  // MX alone proves the domain accepts mail, not that the mailbox exists.
  if (status === "unknown" && mx.length) status = "mx-ok";

  if (opts.smtp && syntax && mx.length && mx[0] && !mx[0].includes("A record")) {
    const probe = await smtpProbe(mx[0], trimmed);
    checks.push({
      label: "SMTP mailbox probe",
      state:
        probe.state === "deliverable"
          ? "pass"
          : probe.state === "undeliverable"
            ? "fail"
            : probe.state === "catch-all"
              ? "warn"
              : "warn",
      detail: probe.detail,
    });
    if (probe.state === "deliverable") status = "deliverable";
    else if (probe.state === "undeliverable") status = "undeliverable";
    else if (probe.state === "catch-all") status = "risky";
  } else if (opts.smtp) {
    checks.push({
      label: "SMTP mailbox probe",
      state: "warn",
      detail: "Skipped — no usable MX host",
    });
  }

  return {
    address: trimmed,
    valid: status,
    syntax,
    role,
    disposable,
    domain,
    mx,
    status,
    checks,
    cost: "~$0.0000 (DNS) / ~$0.0004 per address if you pay a verifier",
  };
}

function smtpProbe(
  host: string,
  address: string,
  timeoutMs = 7000,
): Promise<{ state: "deliverable" | "undeliverable" | "catch-all" | "blocked" | "unknown"; detail: string }> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (state: "deliverable" | "undeliverable" | "catch-all" | "blocked" | "unknown", detail: string) => {
      if (done) return;
      done = true;
      try {
        socket.destroy();
      } catch {}
      resolve({ state, detail });
    };

    const socket = net.connect({ host, port: 25, timeout: timeoutMs });
    let stage = 0;
    let buffer = "";

    socket.setTimeout(timeoutMs);
    socket.on("timeout", () => finish("unknown", "Timed out talking to the mail server"));
    socket.on("error", () =>
      finish("blocked", "Could not reach port 25 — most ISPs and clouds block outbound SMTP; run this from a server or use a verifier API"),
    );

    socket.on("connect", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\r\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const code = line.slice(0, 3);
        if (stage === 0 && code === "220") {
          stage = 1;
          socket.write(`EHLO founding.local\r\n`);
        } else if (stage === 1 && /^250/.test(code)) {
          stage = 2;
          socket.write(`MAIL FROM:<check@founding.local>\r\n`);
        } else if (stage === 2 && code.startsWith("250")) {
          stage = 3;
          socket.write(`RCPT TO:<${address}>\r\n`);
        } else if (stage === 3) {
          if (code === "250" || code === "251") finish("deliverable", "Mail server accepted the mailbox");
          else if (code === "550" || code === "551" || code === "553") finish("undeliverable", `Mailbox rejected (${code})`);
          else finish("unknown", `Unexpected reply ${code}`);
        }
      }
    });
  });
}

/**
 * Rough cost per 1,000 founder emails, shown in the UI so the trade-off is
 * explicit rather than a vague claim.
 */
export const EMAIL_COST_MODEL = [
  { step: "Domain + pattern guess", unit: "free", per1000: "$0", note: "What this app does by default" },
  { step: "MX / DNS check", unit: "free", per1000: "$0", note: "Public DNS, no quota" },
  { step: "SMTP mailbox probe", unit: "free", per1000: "$0", note: "Needs a server with port 25 open" },
  { step: "Paid verifier (bounce-grade)", unit: "~$0.0004", per1000: "~$0.40", note: "e.g. a bulk verification service" },
  { step: "Contact enrichment API", unit: "~$0.01–0.02", per1000: "$10–$20", note: "Apollo/Hunter-style lookup when patterns fail" },
  { step: "Manual fallback", unit: "2 min / person", per1000: "~33 hours", note: "Website, press kit, GitHub commits" },
];
