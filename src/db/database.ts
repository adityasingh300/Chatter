import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  LIMITS,
  sanitizeRoomName,
  validateInput,
  validatePassword,
  validateUsername,
} from "../constants.ts";
import { openSqliteDatabase, type SqlDatabase } from "./sqlite.ts";

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), "chat.db");
const SCHEMA_PATH =
  process.env.SCHEMA_PATH || path.join(process.cwd(), "src", "db", "schema.sql");

export const db: SqlDatabase = await openSqliteDatabase(DB_PATH);

function initializeSchema(): void {
  const schema = fs.readFileSync(SCHEMA_PATH, "utf8");
  db.exec(schema);

  // Safe migration for existing databases created before rooms support
  const columns = db.prepare("PRAGMA table_info(messages)").all() as Array<{
    name: string;
  }>;
  if (!columns.some((col) => col.name === "room")) {
    db.exec("ALTER TABLE messages ADD COLUMN room TEXT NOT NULL DEFAULT 'general';");
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_messages_room_created ON messages (room, created_at DESC);",
    );
  }

  const defaultRooms: Array<[string, string]> = [
    ["general", "Main community channel for announcements and chat"],
    ["random", "Casual conversations, off-topic links, and fun"],
    ["tech", "Engineering, code snippets, and architecture notes"],
  ];
  const insertRoom = db.prepare(
    "INSERT OR IGNORE INTO rooms (name, description) VALUES (?, ?)",
  );
  for (const [name, desc] of defaultRooms) {
    insertRoom.run(name, desc);
  }
}

try {
  initializeSchema();
} catch (err) {
  console.error("Failed to initialize database schema:", err);
  throw err;
}

export interface User {
  id: number;
  username: string;
  created_at: string;
}

export interface Room {
  name: string;
  description: string;
  created_at: string;
}

export interface Message {
  id: number;
  user_id?: number;
  room: string;
  content: string;
  created_at: string;
  username?: string;
  is_bot?: boolean;
  bot_name?: string;
}

async function hashPassword(password: string): Promise<string> {
  try {
    const bcrypt = await import("bcryptjs");
    return await bcrypt.hash(password, 10);
  } catch {
    const salt = crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(password, salt, 64).toString("hex");
    return `scrypt:${salt}:${derived}`;
  }
}

async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (storedHash.startsWith("scrypt:")) {
    const [, salt, expectedHex] = storedHash.split(":");
    if (!salt || !expectedHex) return false;
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  }
  const bcrypt = await import("bcryptjs");
  return await bcrypt.compare(password, storedHash);
}

export const createUser = async (
  rawUsername: string,
  rawPassword: string,
): Promise<User | null> => {
  const username = validateUsername(rawUsername);
  const password = validatePassword(rawPassword);
  const hashedPassword = await hashPassword(password);

  try {
    const stmt = db.prepare(
      "INSERT INTO users (username, password) VALUES (?, ?)",
    );
    const result = stmt.run(username, hashedPassword);

    if (result.lastInsertRowid) {
      return {
        id: Number(result.lastInsertRowid),
        username,
        created_at: new Date().toISOString(),
      };
    }
    return null;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("UNIQUE constraint failed")) {
      return null;
    }
    throw err;
  }
};

export const verifyUser = async (
  rawUsername: string,
  rawPassword: string,
): Promise<User | null> => {
  const username = validateInput(rawUsername, LIMITS.USERNAME_MAX_LENGTH);
  const password = validateInput(rawPassword, LIMITS.PASSWORD_MAX_LENGTH);

  const stmt = db.prepare("SELECT * FROM users WHERE username = ?");
  const row = stmt.get(username) as
    | { id: number; username: string; password: string; created_at: string }
    | undefined;

  if (!row) {
    return null;
  }

  const valid = await verifyPassword(password, row.password);
  if (!valid) {
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    created_at: row.created_at,
  };
};

export const listRooms = async (): Promise<Room[]> => {
  const stmt = db.prepare(
    "SELECT name, description, created_at FROM rooms ORDER BY CASE WHEN name = 'general' THEN 0 ELSE 1 END, name ASC",
  );
  return stmt.all() as Room[];
};

export const createRoom = async (
  rawName: string,
  description = "",
  userId?: number,
): Promise<Room> => {
  const name = sanitizeRoomName(rawName);
  const cleanDesc = description.trim().slice(0, 140);
  const existing = db
    .prepare("SELECT name, description, created_at FROM rooms WHERE name = ?")
    .get(name) as Room | undefined;
  if (existing) {
    return existing;
  }
  db.prepare(
    "INSERT INTO rooms (name, description, created_by) VALUES (?, ?, ?)",
  ).run(name, cleanDesc, userId ?? null);

  return {
    name,
    description: cleanDesc,
    created_at: new Date().toISOString(),
  };
};

export const createMessage = async (
  rawContent: string,
  options: {
    userId?: number;
    room?: string;
    isBot?: boolean;
    botName?: string;
    timestamp?: string;
  },
): Promise<Message> => {
  const content = validateInput(rawContent, LIMITS.MESSAGE_MAX_LENGTH);
  const room = options.room ? sanitizeRoomName(options.room) : "general";
  const createdAt = options.timestamp || new Date().toISOString();

  // Ensure target room exists
  db.prepare("INSERT OR IGNORE INTO rooms (name, description) VALUES (?, '')").run(
    room,
  );

  const stmt = db.prepare(
    "INSERT INTO messages (user_id, room, content, is_bot, bot_name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const result = stmt.run(
    options.userId ?? null,
    room,
    content,
    Boolean(options.isBot),
    options.botName ?? null,
    createdAt,
  );

  return {
    id: Number(result.lastInsertRowid),
    user_id: options.userId,
    room,
    content,
    created_at: createdAt,
    is_bot: Boolean(options.isBot),
    bot_name: options.botName,
  };
};

export const getRecentMessages = async (
  limit: number = 50,
  room: string = "general",
): Promise<Message[]> => {
  const safeRoom = sanitizeRoomName(room);
  const stmt = db.prepare(`
    SELECT m.*, u.username
    FROM messages m
    LEFT JOIN users u ON m.user_id = u.id
    WHERE m.room = ?
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ?
  `);
  const messages = stmt.all(safeRoom, limit) as Array<
    Message & { is_bot: number | boolean }
  >;

  return messages.map((msg) => ({
    ...msg,
    is_bot: Boolean(msg.is_bot),
    username: msg.is_bot ? msg.bot_name : msg.username,
  }));
};

export const getChatStats = async (room: string): Promise<{
  totalUsers: number;
  onlineUsers: number;
  roomMessages: number;
  totalMessages: number;
}> => {
  const safeRoom = sanitizeRoomName(room);
  const totalUsers = (
    db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }
  ).c;
  const onlineUsers = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM user_status WHERE status = 'online' AND last_seen >= datetime('now', '-10 minutes')",
      )
      .get() as { c: number }
  ).c;
  const roomMessages = (
    db
      .prepare("SELECT COUNT(*) as c FROM messages WHERE room = ?")
      .get(safeRoom) as { c: number }
  ).c;
  const totalMessages = (
    db.prepare("SELECT COUNT(*) as c FROM messages").get() as { c: number }
  ).c;

  return { totalUsers, onlineUsers, roomMessages, totalMessages };
};
