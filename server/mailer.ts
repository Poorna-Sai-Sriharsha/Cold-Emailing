/**
 * Sending. With SMTP configured the message goes out; without it the message is
 * written to data/outbox/ as an .eml, so the whole flow can be demonstrated
 * without an account. The redirect guardrail is applied by the caller, which
 * keeps the intended recipient recorded separately from the real one.
 */
import nodemailer from "nodemailer";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Settings } from "./db.ts";

const OUTBOX = join(process.cwd(), "data", "outbox");
mkdirSync(OUTBOX, { recursive: true });

const PIXEL_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export type SendResult = {
  transport: "smtp" | "captured";
  actualTo: string;
  intendedTo: string;
  detail: string;
  file?: string;
};

export function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function toHtml(text: string, opts: { pixelUrl?: string; unsubscribeUrl?: string; token?: string; appUrl?: string }) {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");

  const footer = opts.unsubscribeUrl
    ? `<p style="margin:18px 0 0;font-size:12px;color:#8a8f98">You received this because I wrote to you directly. <a href="${opts.unsubscribeUrl}" style="color:#8a8f98">Unsubscribe</a></p>`
    : "";

  const pixel = opts.pixelUrl
    ? `<img src="${opts.pixelUrl}" width="1" height="1" alt="" style="display:block;border:0;outline:none;height:1px;width:1px">`
    : "";

  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1c20;max-width:560px">${paragraphs}${footer}${pixel}</body></html>`;
}

/** Rewrite http(s) links through the click tracker. */
function trackLinks(html: string, token: string, appUrl: string) {
  return html.replace(/href="(https?:\/\/[^"]+)"/g, (_m, url: string) => {
    return `href="${appUrl}/t/c/${token}?u=${encodeURIComponent(url)}"`;
  });
}

export async function sendMail(args: {
  settings: Settings;
  contactId: string;
  token: string;
  intendedTo: string;
  subject: string;
  text: string;
}): Promise<SendResult> {
  const { settings, contactId, token, intendedTo, subject, text } = args;
  const appUrl = settings.appUrl.replace(/\/$/, "");

  let actualTo = intendedTo;
  if (settings.guardrails.redirectAll) {
    if (!settings.testInbox) {
      throw new Error(
        "Guardrail is on and no test inbox is set. Add your own email in Settings, or switch the guardrail off deliberately.",
      );
    }
    actualTo = settings.testInbox;
  }

  const pixelUrl = `${appUrl}/t/o/${token}.gif`;
  const unsubscribeUrl = `${appUrl}/u/${token}`;
  const html = trackLinks(toHtml(text, { pixelUrl, unsubscribeUrl }), token, appUrl);
  const subjectLine = settings.guardrails.redirectAll && actualTo !== intendedTo
    ? `[test → ${intendedTo}] ${subject}`
    : subject;

  const fromName = settings.smtp.fromName || settings.senderName || "Founding";
  const fromEmail = settings.smtp.fromEmail || settings.senderEmail;

  // No SMTP configured: capture the message locally so the full flow still runs
  // end to end, without ever touching a real inbox.
  if (!settings.smtp.host) {
    const file = join(OUTBOX, `${contactId}.eml`);
    const eml = [
      `From: ${fromName} <${fromEmail || "you@localhost"}>`,
      `To: ${actualTo}`,
      `Subject: ${subjectLine}`,
      `List-Unsubscribe: <${unsubscribeUrl}>`,
      `Date: ${new Date().toUTCString()}`,
      `Content-Type: text/html; charset=utf-8`,
      ``,
      html,
    ].join("\r\n");
    await Bun.write(file, eml);
    return {
      transport: "captured",
      actualTo,
      intendedTo,
      detail: "No SMTP configured — message captured to data/outbox instead of being sent.",
      file,
    };
  }

  const transporter = nodemailer.createTransport({
    host: settings.smtp.host,
    port: Number(settings.smtp.port) || 587,
    secure: Boolean(settings.smtp.secure),
    auth: settings.smtp.user
      ? { user: settings.smtp.user, pass: settings.smtp.pass }
      : undefined,
  });

  await transporter.sendMail({
    from: `"${fromName}" <${fromEmail || settings.smtp.user}>`,
    to: actualTo,
    subject: subjectLine,
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });

  return {
    transport: "smtp",
    actualTo,
    intendedTo,
    detail: settings.guardrails.redirectAll
      ? `Guardrail redirected this to ${actualTo} instead of ${intendedTo}.`
      : `Sent to ${actualTo}.`,
  };
}

export function pixel() {
  return new Response(PIXEL_GIF, {
    headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0" },
  });
}
