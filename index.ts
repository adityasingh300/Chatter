import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  attachNodeWebSocketUpgrade,
  NodeWebSocketBridge,
  nodeReqToWebRequest,
  sendWebResponse,
} from "./src/server/node-ws.ts";
import { handleRequest } from "./src/server/routes.ts";
import { getSession } from "./src/server/session.ts";
import { setAllUsersOffline } from "./src/server/status.ts";
import { createWebSocketHandler } from "./src/server/websocket.ts";

// Lightweight .env loader (avoids hard failure if dotenv isn't installed)
function loadDotEnv(): void {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function extractSessionId(cookieHeader: string | null | undefined): string | undefined {
  return cookieHeader
    ?.split(";")
    .find((c) => c.trim().startsWith("sessionId="))
    ?.split("=")[1];
}

export async function startChatterServer(
  requestedPort: number | string = process.env.PORT || 5177,
): Promise<{ port: number; stop: () => Promise<void> }> {
  await setAllUsersOffline();
  const wsHandler = createWebSocketHandler();

  const bunGlobal = (globalThis as Record<string, unknown>).Bun as
    | { serve: (opts: unknown) => { port: number; publish: (t: string, d: string) => void; stop: () => void } }
    | undefined;

  if (bunGlobal) {
    const server = bunGlobal.serve({
      port: Number(requestedPort),
      async fetch(req: Request) {
        const sessionId = extractSessionId(req.headers.get("Cookie"));
        const user = sessionId ? await getSession(sessionId) : null;
        return handleRequest(req, server as never, user);
      },
      websocket: wsHandler.handler,
    });

    wsHandler.setServer(server);
    return {
      port: server.port,
      stop: async () => server.stop(),
    };
  }

  // Node.js 24+ native HTTP + RFC 6455 WebSocket server
  const bridge = new NodeWebSocketBridge();
  wsHandler.setServer(bridge);

  const httpServer = http.createServer(async (req, res) => {
    try {
      const address = httpServer.address();
      const activePort =
        typeof address === "object" && address ? address.port : requestedPort;
      const webReq = await nodeReqToWebRequest(req, activePort);
      const sessionId = extractSessionId(req.headers.cookie);
      const user = sessionId ? await getSession(sessionId) : null;
      const clientIp = req.socket.remoteAddress || "local";
      const webRes = await handleRequest(webReq, bridge, user, clientIp);
      await sendWebResponse(res, webRes);
    } catch (err) {
      console.error("HTTP request error:", err);
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  });

  attachNodeWebSocketUpgrade(
    httpServer,
    bridge,
    async (headers) => {
      const sessionId = extractSessionId(headers.cookie);
      return sessionId ? await getSession(sessionId) : null;
    },
    wsHandler.handler,
  );

  await new Promise<void>((resolve) => {
    httpServer.listen(Number(requestedPort), () => resolve());
  });

  const address = httpServer.address();
  const boundPort =
    typeof address === "object" && address ? address.port : Number(requestedPort);

  return {
    port: boundPort,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

if (import.meta.main) {
  const { port } = await startChatterServer();
  console.log(`Chatter server running at http://localhost:${port}`);
}
