/**
 * Founder-email helpers for the edge build.
 *
 * The local build resolves MX records with node:dns. On Workers there is no
 * DNS socket, so this uses DNS-over-HTTPS (Cloudflare's resolver, no key, no
 * quota), which returns the same records. The raw SMTP RCPT probe needs an
 * outbound port 25 connection and is deliberately not attempted here: the app
 * reports `mx-ok` (domain accepts mail, mailbox not proven) instead of
 * pretending a mailbox check happened.
 */

const ROLE_ACCOUNTS = [
  "info", "hello", "hi", "contact", "support", "careers", "jobs", "admin",
  "sales", "team", "press", "hr", "founders", "founder", "noreply", "no-reply",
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

async function resolveMx(domain: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
      { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(6000) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { Answer?: { type: number; data: string }[] };
    return (data.Answer ?? [])
      .filter((a) => a.type === 15)
      .map((a) => a.data.replace(/\.$/, "").split(/\s+/).slice(1).join(" "))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function verifyEmail(address: string): Promise<VerifyResult> {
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

  const mx = await resolveMx(domain);
  checks.push({
    label: "Domain mail (MX)",
    state: mx.length ? "pass" : "fail",
    detail: mx.length
      ? `${mx.slice(0, 2).join(", ")}${mx.length > 2 ? ` +${mx.length - 2} more` : ""}`
      : "Domain cannot receive mail at all",
  });

  let status: VerifyResult["status"] = "unknown";
  if (!syntax || !mx.length) status = "invalid";
  else if (disposable) status = "risky";
  else status = "mx-ok";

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

export const EMAIL_COST_MODEL = [
  { step: "Domain + pattern guess", unit: "free", per1000: "$0", note: "What this app does by default" },
  { step: "MX / DNS check", unit: "free", per1000: "$0", note: "Public DNS-over-HTTPS, no key" },
  { step: "SMTP mailbox probe", unit: "free", per1000: "$0", note: "Needs a VPS with port 25 open (local build)" },
  { step: "Paid verifier (bounce-grade)", unit: "~$0.0004", per1000: "~$0.40", note: "e.g. a bulk verification service" },
  { step: "Contact enrichment API", unit: "~$0.01–0.02", per1000: "$10–$20", note: "Apollo/Hunter-style lookup when patterns fail" },
  { step: "Manual fallback", unit: "2 min / person", per1000: "~33 hours", note: "Website, press kit, GitHub commits" },
];
