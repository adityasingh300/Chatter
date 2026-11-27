/**
 * Zero-dependency RFC 6455 WebSocket server + HTTP bridge for Node.js 24+.
 */

import crypto from "node:crypto";
import http from "node:http";
import type { Duplex } from "node:stream";
import type { User } from "../db/database.ts";
import type { TopicPublisher } from "./bots.ts";
import type { SocketPeer } from "./websocket.ts";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
}

export class NodeWebSocketBridge implements TopicPublisher {
  private topics = new Map<string, Set<NodeSocketPeer>>();

  publish(topic: string, data: string): void {
    const subscribers = this.topics.get(topic);
    if (!subscribers) return;
    for (const peer of subscribers) {
      peer.send(data);
    }
  }

  subscribe(topic: string, peer: NodeSocketPeer): void {
    if (!this.topics.has(topic)) {
      this.topics.set(topic, new Set());
    }
    this.topics.get(topic)!.add(peer);
  }

  unsubscribe(topic: string, peer: NodeSocketPeer): void {
    this.topics.get(topic)?.delete(peer);
  }
}

class NodeSocketPeer implements SocketPeer {
  data: { user: User };
  private socket: Duplex;
  private bridge: NodeWebSocketBridge;
  private closed = false;

  constructor(socket: Duplex, user: User, bridge: NodeWebSocketBridge) {
    this.socket = socket;
    this.data = { user };
    this.bridge = bridge;
  }

  send(data: string): void {
    if (this.closed || this.socket.destroyed) return;
    const frame = encodeFrame(0x1, Buffer.from(data, "utf8"));
    this.socket.write(frame);
  }

  sendPong(payload: Buffer): void {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(encodeFrame(0xA, payload));
  }

  markClosed(): void {
    this.closed = true;
  }

  subscribe(topic: string): void {
    this.bridge.subscribe(topic, this);
  }

  unsubscribe(topic: string): void {
    this.bridge.unsubscribe(topic, this);
  }
}

export function attachNodeWebSocketUpgrade(
  httpServer: http.Server,
  bridge: NodeWebSocketBridge,
  authenticateRequest: (headers: http.IncomingHttpHeaders) => Promise<User | null>,
  wsHandler: {
    open(ws: SocketPeer): void;
    message(ws: SocketPeer, msg: string | Buffer): Promise<void> | void;
    close(ws: SocketPeer): void;
  },
): void {
  httpServer.on("upgrade", async (req, socket, head) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    if (reqUrl.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    const user = await authenticateRequest(req.headers);
    if (!user) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    const key = req.headers["sec-websocket-key"];
    if (!key || typeof key !== "string") {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash("sha1")
      .update(key + WS_GUID)
      .digest("base64");

    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "\r\n",
      ].join("\r\n"),
    );

    const peer = new NodeSocketPeer(socket, user, bridge);
    let buffer = head.length ? Buffer.from(head) : Buffer.alloc(0);
    let closed = false;

    const handleClose = () => {
      if (closed) return;
      closed = true;
      peer.markClosed();
      wsHandler.close(peer);
    };

    wsHandler.open(peer);

    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const firstByte = buffer[0];
        const secondByte = buffer[1];
        const opcode = firstByte & 0x0f;
        const masked = (secondByte & 0x80) !== 0;
        let payloadLen = secondByte & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buffer.length < 10) return;
          payloadLen = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }

        const maskLen = masked ? 4 : 0;
        if (buffer.length < offset + maskLen + payloadLen) return;

        let maskKey: Buffer | null = null;
        if (masked) {
          maskKey = buffer.subarray(offset, offset + 4);
          offset += 4;
        }

        const payload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
        if (maskKey) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= maskKey[i % 4];
          }
        }
        buffer = buffer.subarray(offset + payloadLen);

        if (opcode === 0x8) {
          // Close frame
          socket.end(encodeFrame(0x8, Buffer.alloc(0)));
          handleClose();
          return;
        } else if (opcode === 0x9) {
          // Ping -> Pong
          peer.sendPong(payload);
        } else if (opcode === 0x1 || opcode === 0x2) {
          void wsHandler.message(peer, payload.toString("utf8"));
        }
      }
    });

    socket.on("close", handleClose);
    socket.on("error", handleClose);
  });
}

export function nodeReqToWebRequest(
  req: http.IncomingMessage,
  port: number | string,
): Promise<Request> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const host = req.headers.host || `localhost:${port}`;
      const url = `http://${host}${req.url || "/"}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) {
          headers.set(k, v.join(", "));
        } else if (v !== undefined) {
          headers.set(k, v);
        }
      }
      const method = req.method || "GET";
      const hasBody = !["GET", "HEAD"].includes(method.toUpperCase());
      const body = hasBody ? Buffer.concat(chunks) : undefined;
      resolve(new Request(url, { method, headers, body }));
    });
    req.on("error", reject);
  });
}

export async function sendWebResponse(
  res: http.ServerResponse,
  webRes: Response,
): Promise<void> {
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const arrayBuf = await webRes.arrayBuffer();
  res.end(Buffer.from(arrayBuf));
}
