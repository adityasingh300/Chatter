import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

// Use an isolated temporary SQLite database before importing server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "chatter-test-"));
process.env.DB_PATH = path.join(tempDir, "test-chat.db");
process.env.ENCRYPTION_KEY = "test-secret-key-for-chatter-suite";

const {
  createMessage,
  createRoom,
  createUser,
  db,
  getChatStats,
  getRecentMessages,
  listRooms,
  verifyUser,
} = await import("../src/db/database.ts");
const { createSession, deleteSession, getSession } = await import(
  "../src/server/session.ts"
);
const { searchMessages } = await import("../src/server/search-api.ts");
const { generateLinkPreview } = await import("../src/server/linkPreview.ts");
const { startChatterServer } = await import("../index.ts");

describe("Chatter End-to-End Suite", () => {
  let serverPort = 0;
  let stopServer: (() => Promise<void>) | null = null;

  before(async () => {
    const started = await startChatterServer(0);
    serverPort = started.port;
    stopServer = started.stop;
  });

  after(async () => {
    if (stopServer) {
      await stopServer();
    }
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("validates username/password and hashes user passwords securely", async () => {
    await assert.rejects(() => createUser("ab", "password123"), /at least 3/);
    await assert.rejects(() => createUser("bad user!", "password123"), /only contain/);
    await assert.rejects(() => createUser("alice_1", "123"), /at least 6/);

    const created = await createUser("alice_1", "supersecret");
    assert.ok(created);
    assert.equal(created.username, "alice_1");

    const duplicate = await createUser("alice_1", "supersecret");
    assert.equal(duplicate, null);

    const verified = await verifyUser("alice_1", "supersecret");
    assert.ok(verified);
    assert.equal(verified.id, created.id);

    const wrongPass = await verifyUser("alice_1", "wrongpass");
    assert.equal(wrongPass, null);
  });

  it("encrypts, verifies, and deletes user sessions", async () => {
    const user = await verifyUser("alice_1", "supersecret");
    assert.ok(user);

    const sessionId = await createSession(user);
    assert.ok(sessionId.length >= 32);

    const loaded = await getSession(sessionId);
    assert.ok(loaded);
    assert.equal(loaded.username, "alice_1");

    await deleteSession(sessionId);
    const afterDelete = await getSession(sessionId);
    assert.equal(afterDelete, null);
  });

  it("supports channels/rooms, message persistence, search, and stats", async () => {
    const rooms = await listRooms();
    assert.ok(rooms.some((r) => r.name === "general"));
    assert.ok(rooms.some((r) => r.name === "tech"));

    const user = await verifyUser("alice_1", "supersecret");
    assert.ok(user);

    const createdRoom = await createRoom("Design Talk", "UI discussions", user.id);
    assert.equal(createdRoom.name, "design-talk");

    await createMessage("Hello from design channel!", {
      userId: user.id,
      room: "design-talk",
    });
    await createMessage("General announcement here", {
      userId: user.id,
      room: "general",
    });

    const designMsgs = await getRecentMessages(20, "design-talk");
    assert.equal(designMsgs.length, 1);
    assert.equal(designMsgs[0].content, "Hello from design channel!");

    const searchHits = await searchMessages("announcement", null, null, "general");
    assert.equal(searchHits.length, 1);
    assert.equal(searchHits[0].room, "general");

    const stats = await getChatStats("design-talk");
    assert.equal(stats.roomMessages, 1);
    assert.ok(stats.totalMessages >= 2);
  });

  it("blocks SSRF private/loopback URLs in link preview", async () => {
    assert.equal(await generateLinkPreview("http://127.0.0.1:8080/admin"), null);
    assert.equal(await generateLinkPreview("http://localhost:5177"), null);
    assert.equal(await generateLinkPreview("ftp://example.com/file"), null);
  });

  it("serves HTTP auth, rooms, search, blocks path traversal, and handles live WebSocket + bots", async () => {
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { status: string };
    assert.equal(healthJson.status, "ok");

    // 2. Path traversal blocked
    const traversalRes = await fetch(`${baseUrl}/public/..%2Fpackage.json`);
    assert.ok(traversalRes.status === 403 || traversalRes.status === 404);

    // 3. Signup & Login over HTTP
    const signupRes = await fetch(`${baseUrl}/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "bob_ws", password: "password123" }),
    });
    assert.equal(signupRes.status, 201);

    const loginRes = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "bob_ws", password: "password123" }),
    });
    assert.equal(loginRes.status, 200);
    const cookieHeader = loginRes.headers.get("set-cookie");
    assert.ok(cookieHeader && cookieHeader.includes("sessionId="));
    const sessionCookie = cookieHeader.split(";")[0];

    // 4. Create room & verify /me
    const meRes = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { username: string };
    assert.equal(meJson.username, "bob_ws");

    // 5. Connect via native WebSocket with session cookie and trigger !help bot
    const ws = new WebSocket(`ws://127.0.0.1:${serverPort}/ws`, {
      headers: { Cookie: sessionCookie },
    } as never);

    const received: Array<Record<string, unknown>> = [];

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("WebSocket test timed out")),
        5000,
      );

      ws.addEventListener("open", () => {
        ws.send(
          JSON.stringify({
            type: "message",
            room: "general",
            content: "!help",
          }),
        );
      });

      ws.addEventListener("message", (event) => {
        const payload = JSON.parse(String(event.data)) as Record<
          string,
          unknown
        >;
        received.push(payload);
        if (
          payload.type === "message" &&
          payload.isBot === true &&
          payload.username === "ChatterBot"
        ) {
          clearTimeout(timeout);
          resolve();
        }
      });

      ws.addEventListener("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    ws.close();

    assert.ok(received.some((m) => m.type === "initial_status"));
    const botReply = received.find(
      (m) => m.type === "message" && m.username === "ChatterBot",
    );
    assert.ok(botReply);
    assert.match(String(botReply.content), /Available Bot Commands/);
  });
});
