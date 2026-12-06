/**
 * Accounts and sessions: PBKDF2 password hashes, random session tokens in an
 * httpOnly cookie, and the small helpers the routes use to identify the caller.
 */
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { db, type User } from "./db.ts";

const COOKIE = "founding_session";
const DAYS = 30;

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  const hash = pbkdf2Sync(password, salt, 120_000, 32, "sha256").toString("hex");
  return { hash, salt };
}

export function verifyPassword(password: string, salt: string, expected: string) {
  const { hash } = hashPassword(password, salt);
  return hash === expected;
}

export function createSession(userId: string) {
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + DAYS * 24 * 60 * 60 * 1000);
  db.query("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(
    token,
    userId,
    now.toISOString(),
    expires.toISOString(),
  );
  return { token, expires };
}

export function sessionCookie(token: string, expires: Date) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}`;
}

export function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function cookieFrom(header: string | null | undefined, name = COOKIE) {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

export function userFromCookie(header: string | null | undefined): User | null {
  const token = cookieFrom(header);
  if (!token) return null;
  const row = db
    .query(
      `SELECT u.id, u.name, u.email, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .get(token) as (User & { expires_at: string }) | null;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.query("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  return { id: row.id, name: row.name, email: row.email, created_at: row.created_at };
}

export function userCount() {
  return (db.query("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
}
