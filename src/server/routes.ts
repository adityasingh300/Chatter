import fs from "node:fs";
import path from "node:path";
import { sanitizeRoomName } from "../constants.ts";
import {
  createRoom,
  createUser,
  getChatStats,
  getRecentMessages,
  listRooms,
  verifyUser,
  type User,
} from "../db/database.ts";
import { MediaManager } from "../media.ts";
import { type TopicPublisher } from "./bots.ts";
import { generateLinkPreview } from "./linkPreview.ts";
import { handleSearchRequest } from "./search-api.ts";
import { createSession, deleteSession } from "./session.ts";

const VIEWS_DIR = path.resolve(process.cwd(), "src", "views");
const PUBLIC_DIR = path.resolve(process.cwd(), "public");
const MEDIA_DIR = path.resolve(process.cwd(), "media");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".webmanifest": "application/manifest+json",
};

// Sliding-window rate limiter for auth endpoints (20 attempts per minute per IP)
const authAttempts = new Map<string, number[]>();
const AUTH_WINDOW_MS = 60_000;
const AUTH_MAX_REQUESTS = 30;

function isRateLimited(clientKey: string): boolean {
  const now = Date.now();
  const timestamps = (authAttempts.get(clientKey) ?? []).filter(
    (t) => now - t < AUTH_WINDOW_MS,
  );
  if (timestamps.length >= AUTH_MAX_REQUESTS) {
    authAttempts.set(clientKey, timestamps);
    return true;
  }
  timestamps.push(now);
  authAttempts.set(clientKey, timestamps);
  return false;
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || "application/octet-stream";
}

function resolveSafePath(baseDir: string, requestSubpath: string): string | null {
  const decoded = decodeURIComponent(requestSubpath).replace(/^\/+/, "");
  const resolved = path.resolve(baseDir, decoded);
  if (!resolved.startsWith(baseDir + path.sep) && resolved !== baseDir) {
    return null;
  }
  return resolved;
}

function serveStaticFile(absPath: string, contentType?: string): Response {
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    return new Response("Not Found", { status: 404 });
  }
  const bytes = fs.readFileSync(absPath);
  return new Response(bytes, {
    headers: {
      "Content-Type": contentType || getMimeType(absPath),
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

export async function handleRequest(
  req: Request,
  server: { upgrade?: (req: Request, opts: unknown) => boolean } & Partial<TopicPublisher>,
  user: User | null,
  clientIp = "local",
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, Authorization, X-Requested-With",
      },
    });
  }

  const url = new URL(req.url);

  const addSecurityAndCorsHeaders = (response: Response): Response => {
    const headers = new Headers(response.headers);
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS",
    );
    headers.set(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Requested-With",
    );
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "SAMEORIGIN");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  // Serve uploaded media safely (prevents path traversal)
  if (url.pathname.startsWith("/media/")) {
    const safePath = resolveSafePath(MEDIA_DIR, url.pathname.slice("/media/".length));
    if (!safePath) {
      return addSecurityAndCorsHeaders(new Response("Forbidden", { status: 403 }));
    }
    return addSecurityAndCorsHeaders(serveStaticFile(safePath));
  }

  // Serve public assets safely (prevents path traversal)
  if (url.pathname.startsWith("/public/")) {
    const safePath = resolveSafePath(PUBLIC_DIR, url.pathname.slice("/public/".length));
    if (!safePath) {
      return addSecurityAndCorsHeaders(new Response("Forbidden", { status: 403 }));
    }
    return addSecurityAndCorsHeaders(serveStaticFile(safePath));
  }

  // WebSocket upgrade (Bun native path)
  if (url.pathname === "/ws") {
    if (!user) {
      return new Response("Unauthorized", { status: 401 });
    }
    if (typeof server.upgrade === "function") {
      const upgraded = server.upgrade(req, { data: { user } });
      return upgraded
        ? (undefined as unknown as Response)
        : addSecurityAndCorsHeaders(
            new Response("WebSocket upgrade failed", { status: 400 }),
          );
    }
    return addSecurityAndCorsHeaders(
      new Response("WebSocket upgrade unsupported on this transport", { status: 400 }),
    );
  }

  switch (url.pathname) {
    case "/":
      return addSecurityAndCorsHeaders(
        serveStaticFile(path.join(VIEWS_DIR, "index.html"), "text/html; charset=utf-8"),
      );

    case "/health":
      if (req.method === "GET") {
        return addSecurityAndCorsHeaders(
          jsonResponse({ status: "ok", application: "Chatter" }),
        );
      }
      return addSecurityAndCorsHeaders(new Response("Method not allowed", { status: 405 }));

    case "/login":
      if (req.method === "POST") {
        if (isRateLimited(`login:${clientIp}`)) {
          return addSecurityAndCorsHeaders(
            jsonResponse(
              { success: false, error: "Too many login attempts. Please wait a minute." },
              429,
            ),
          );
        }
        try {
          const body = (await req.json()) as { username?: string; password?: string };
          const verified = await verifyUser(body.username ?? "", body.password ?? "");

          if (verified) {
            const sessionId = await createSession(verified);
            return addSecurityAndCorsHeaders(
              jsonResponse({ success: true, user: verified }, 200, {
                "Set-Cookie": `sessionId=${sessionId}; HttpOnly; SameSite=Lax; Path=/`,
              }),
            );
          }

          return addSecurityAndCorsHeaders(
            jsonResponse(
              { success: false, error: "Invalid username or password" },
              401,
            ),
          );
        } catch (error) {
          return addSecurityAndCorsHeaders(
            jsonResponse(
              {
                success: false,
                error:
                  error instanceof Error
                    ? error.message
                    : "Invalid request format",
              },
              400,
            ),
          );
        }
      }
      return addSecurityAndCorsHeaders(
        serveStaticFile(path.join(VIEWS_DIR, "login.html"), "text/html; charset=utf-8"),
      );

    case "/signup":
      if (req.method === "POST") {
        if (isRateLimited(`signup:${clientIp}`)) {
          return addSecurityAndCorsHeaders(
            jsonResponse(
              { success: false, error: "Too many signup attempts. Please wait a minute." },
              429,
            ),
          );
        }
        try {
          const body = (await req.json()) as { username?: string; password?: string };
          const created = await createUser(body.username ?? "", body.password ?? "");

          if (created) {
            return addSecurityAndCorsHeaders(jsonResponse({ success: true }, 201));
          }

          return addSecurityAndCorsHeaders(
            jsonResponse(
              { success: false, error: "Username already exists" },
              409,
            ),
          );
        } catch (error) {
          return addSecurityAndCorsHeaders(
            jsonResponse(
              {
                success: false,
                error:
                  error instanceof Error
                    ? error.message
                    : "Invalid request format",
              },
              400,
            ),
          );
        }
      }
      return addSecurityAndCorsHeaders(
        serveStaticFile(path.join(VIEWS_DIR, "signup.html"), "text/html; charset=utf-8"),
      );

    case "/logout": {
      const sessionId = req.headers
        .get("Cookie")
        ?.split(";")
        .find((c) => c.trim().startsWith("sessionId="))
        ?.split("=")[1];

      if (sessionId) {
        await deleteSession(sessionId);
      }

      const redirectHtml = `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="refresh" content="0;url=/login">
  <title>Logging out...</title>
</head>
<body>
  <p>Logging out... If you are not redirected, <a href="/login">click here</a>.</p>
  <script>window.location.href = "/login";</script>
</body>
</html>`;

      return addSecurityAndCorsHeaders(
        new Response(redirectHtml, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Set-Cookie":
              "sessionId=; HttpOnly; SameSite=Lax; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          },
        }),
      );
    }

    case "/me":
      if (!user) {
        return addSecurityAndCorsHeaders(jsonResponse({ error: "Unauthorized" }, 401));
      }
      return addSecurityAndCorsHeaders(jsonResponse(user));

    case "/rooms":
      if (!user) {
        return addSecurityAndCorsHeaders(jsonResponse({ error: "Unauthorized" }, 401));
      }
      if (req.method === "GET") {
        const rooms = await listRooms();
        return addSecurityAndCorsHeaders(jsonResponse(rooms));
      }
      if (req.method === "POST") {
        try {
          const body = (await req.json()) as { name?: string; description?: string };
          const room = await createRoom(
            body.name ?? "",
            body.description ?? "",
            user.id,
          );
          server.publish?.(
            "chat",
            JSON.stringify({ type: "room_created", room }),
          );
          return addSecurityAndCorsHeaders(jsonResponse(room, 201));
        } catch (error) {
          return addSecurityAndCorsHeaders(
            jsonResponse(
              {
                error:
                  error instanceof Error ? error.message : "Invalid room name",
              },
              400,
            ),
          );
        }
      }
      return addSecurityAndCorsHeaders(new Response("Method not allowed", { status: 405 }));

    case "/messages": {
      if (!user) {
        return addSecurityAndCorsHeaders(new Response("Unauthorized", { status: 401 }));
      }
      const roomParam = url.searchParams.get("room") || "general";
      const limitParam = Math.min(
        Math.max(parseInt(url.searchParams.get("limit") || "50", 10) || 50, 1),
        200,
      );
      const room = sanitizeRoomName(roomParam);
      const messages = await getRecentMessages(limitParam, room);
      return addSecurityAndCorsHeaders(jsonResponse(messages));
    }

    case "/stats": {
      if (!user) {
        return addSecurityAndCorsHeaders(jsonResponse({ error: "Unauthorized" }, 401));
      }
      const room = sanitizeRoomName(url.searchParams.get("room") || "general");
      const stats = await getChatStats(room);
      return addSecurityAndCorsHeaders(jsonResponse(stats));
    }

    case "/link-preview": {
      if (!user) {
        return addSecurityAndCorsHeaders(jsonResponse({ error: "Unauthorized" }, 401));
      }
      const targetUrl = url.searchParams.get("url") || "";
      const preview = await generateLinkPreview(targetUrl);
      if (!preview) {
        return addSecurityAndCorsHeaders(jsonResponse({ error: "Unable to preview URL" }, 400));
      }
      return addSecurityAndCorsHeaders(jsonResponse(preview));
    }

    case "/search":
      return addSecurityAndCorsHeaders(await handleSearchRequest(req, user));

    case "/upload": {
      if (!user) {
        return addSecurityAndCorsHeaders(new Response("Unauthorized", { status: 401 }));
      }
      if (req.method !== "POST") {
        return addSecurityAndCorsHeaders(
          new Response("Method not allowed", { status: 405 }),
        );
      }
      try {
        const formData = await req.formData();
        const image = formData.get("image");

        if (!image || !(image instanceof File)) {
          return addSecurityAndCorsHeaders(
            new Response("No image provided", { status: 400 }),
          );
        }

        const buffer = await image.arrayBuffer();
        const result = await MediaManager.getInstance().processAndSaveImage(
          Buffer.from(buffer),
          image.name,
        );

        return addSecurityAndCorsHeaders(jsonResponse({ url: result.url }));
      } catch (error) {
        console.error("Upload error:", error);
        return addSecurityAndCorsHeaders(
          jsonResponse(
            {
              error: error instanceof Error ? error.message : "Upload failed",
            },
            500,
          ),
        );
      }
    }

    default:
      return addSecurityAndCorsHeaders(new Response("Not Found", { status: 404 }));
  }
}
