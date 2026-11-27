import crypto from "node:crypto";
import { db, type User } from "../db/database.ts";

const SESSION_EXPIRY_HOURS = 24 * 7 * 13; // 13 weeks (~ 3 months)
const IV_LENGTH = 16;

// Derive a 32-byte key from ENCRYPTION_KEY env var or a cryptographically random runtime secret
const RUNTIME_SECRET = crypto.randomBytes(32).toString("hex");
const RAW_SECRET = process.env.ENCRYPTION_KEY?.trim() || RUNTIME_SECRET;
const DERIVED_KEY = crypto.scryptSync(RAW_SECRET, "chatter-session-salt-v1", 32);

function encrypt(text: string): string {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-cbc", DERIVED_KEY, iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  return `${iv.toString("hex")}:${encrypted}`;
}

function decrypt(text: string): string {
  const [ivHex, encryptedHex] = text.split(":");
  if (!ivHex || !encryptedHex) {
    throw new Error("Malformed encrypted session payload");
  }
  const iv = Buffer.from(ivHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-cbc", DERIVED_KEY, iv);
  let decrypted = decipher.update(encryptedHex, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

export function generateSessionId(): string {
  return crypto.randomBytes(24).toString("hex");
}

export async function createSession(user: User): Promise<string> {
  const sessionId = generateSessionId();
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + SESSION_EXPIRY_HOURS);

  const sessionData = encrypt(
    JSON.stringify({
      userId: user.id,
      username: user.username,
    }),
  );

  const stmt = db.prepare(
    "INSERT INTO sessions (id, user_id, expires_at, data) VALUES (?, ?, ?, ?)",
  );
  stmt.run(sessionId, user.id, expiresAt.toISOString(), sessionData);

  return sessionId;
}

export async function getSession(sessionId: string): Promise<User | null> {
  if (!sessionId || typeof sessionId !== "string") {
    return null;
  }
  const stmt = db.prepare(
    "SELECT * FROM sessions WHERE id = ? AND expires_at > datetime('now')",
  );
  const session = stmt.get(sessionId) as
    | { data: string; created_at: string }
    | undefined;

  if (!session) {
    return null;
  }

  try {
    const decryptedData = decrypt(session.data);
    const userData = JSON.parse(decryptedData) as {
      userId: number;
      username: string;
    };
    return {
      id: userData.userId,
      username: userData.username,
      created_at: session.created_at,
    };
  } catch (error) {
    console.error("Failed to decrypt session data:", error);
    return null;
  }
}

export async function deleteSession(sessionId: string): Promise<void> {
  const stmt = db.prepare("DELETE FROM sessions WHERE id = ?");
  stmt.run(sessionId);
}

// Cleanup expired sessions periodically (unref so process can exit cleanly in tests)
const cleanupTimer = setInterval(
  () => {
    try {
      db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
    } catch {
      // Ignore if DB closed during shutdown
    }
  },
  1000 * 60 * 60,
);
cleanupTimer.unref?.();
