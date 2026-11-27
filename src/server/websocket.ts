import {
  LIMITS,
  sanitizeRoomName,
  validateInput,
} from "../constants.ts";
import { createMessage, type User } from "../db/database.ts";
import {
  clearBots,
  echoBot,
  greetBot,
  handleMessage,
  initBots,
  registerBot,
  timeBot,
  utilityBot,
  type TopicPublisher,
} from "./bots.ts";
import { getRecentUserStatuses, setUserStatus } from "./status.ts";

export interface SocketPeer {
  data: { user: User };
  send(data: string): void;
  subscribe(topic: string): void;
  unsubscribe(topic: string): void;
}

export function createWebSocketHandler() {
  const typingByRoom = new Map<string, Set<string>>();
  const wsUsers = new WeakMap<SocketPeer, User>();
  let publisherInstance: TopicPublisher | null = null;

  function formatTypingMessage(room: string): string {
    const typing = Array.from(typingByRoom.get(room) ?? []);
    if (typing.length === 0) return "";
    if (typing.length === 1) return `${typing[0]} is typing...`;
    if (typing.length === 2) return `${typing[0]} and ${typing[1]} are typing...`;
    if (typing.length === 3) {
      return `${typing[0]}, ${typing[1]}, and ${typing[2]} are typing...`;
    }
    return `${typing[0]}, ${typing[1]}, ${typing[2]}, and ${typing.length - 3} others are typing...`;
  }

  function clearUserTyping(username: string): void {
    for (const [room, users] of typingByRoom.entries()) {
      if (users.delete(username)) {
        publisherInstance?.publish(
          "chat",
          JSON.stringify({
            type: "typing",
            room,
            message: formatTypingMessage(room),
          }),
        );
      }
    }
  }

  const handler = {
    open(ws: SocketPeer) {
      const user = ws.data.user;
      wsUsers.set(ws, user);
      ws.subscribe("chat");
      ws.subscribe("status");

      getRecentUserStatuses().then((statuses) => {
        ws.send(
          JSON.stringify({
            type: "initial_status",
            users: statuses,
          }),
        );

        setUserStatus(user.id, "online").then(() => {
          publisherInstance?.publish(
            "status",
            JSON.stringify({
              type: "status_update",
              username: user.username,
              status: "online",
              lastSeen: new Date().toISOString(),
            }),
          );
        });
      });
    },

    async message(ws: SocketPeer, rawMessage: string | Buffer) {
      const user = wsUsers.get(ws);
      if (!user) return;

      let data: Record<string, unknown>;
      try {
        const text =
          typeof rawMessage === "string"
            ? rawMessage
            : rawMessage.toString("utf8");
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        ws.send(
          JSON.stringify({
            type: "error",
            message: "Invalid JSON payload",
          }),
        );
        return;
      }

      const room =
        typeof data.room === "string" && data.room.trim()
          ? sanitizeRoomName(data.room)
          : "general";

      switch (data.type) {
        case "ping":
          await setUserStatus(user.id, "online");
          break;

        case "message":
          try {
            const validatedContent = validateInput(
              String(data.content ?? ""),
              LIMITS.MESSAGE_MAX_LENGTH,
            );
            const timestamp = new Date().toISOString();
            const msg = await createMessage(validatedContent, {
              userId: user.id,
              room,
              timestamp,
            });

            clearUserTyping(user.username);

            publisherInstance?.publish(
              "chat",
              JSON.stringify({
                type: "message",
                id: msg.id,
                room,
                username: user.username,
                content: validatedContent,
                timestamp,
                created_at: timestamp,
                isBot: false,
              }),
            );

            await handleMessage(validatedContent, user, timestamp, room);
          } catch (error) {
            ws.send(
              JSON.stringify({
                type: "error",
                message:
                  error instanceof Error
                    ? error.message
                    : "Failed to send message",
              }),
            );
          }
          break;

        case "typing": {
          if (!typingByRoom.has(room)) {
            typingByRoom.set(room, new Set());
          }
          const roomTyping = typingByRoom.get(room)!;
          if (data.isTyping) {
            roomTyping.add(user.username);
          } else {
            roomTyping.delete(user.username);
          }

          publisherInstance?.publish(
            "chat",
            JSON.stringify({
              type: "typing",
              room,
              message: formatTypingMessage(room),
            }),
          );
          break;
        }

        case "get_statuses": {
          const limit =
            typeof data.limit === "number" ? Math.min(data.limit, 100) : 50;
          const statuses = await getRecentUserStatuses(limit);
          ws.send(
            JSON.stringify({
              type: "status_list",
              statuses,
            }),
          );
          break;
        }
      }
    },

    close(ws: SocketPeer) {
      const user = wsUsers.get(ws);
      if (!user) return;

      clearUserTyping(user.username);
      setUserStatus(user.id, "offline");

      publisherInstance?.publish(
        "status",
        JSON.stringify({
          type: "status_update",
          username: user.username,
          status: "offline",
          lastSeen: new Date().toISOString(),
        }),
      );

      wsUsers.delete(ws);
      ws.unsubscribe("chat");
      ws.unsubscribe("status");
    },
  };

  return {
    handler,
    setServer: (publisher: TopicPublisher) => {
      publisherInstance = publisher;
      clearBots();
      initBots(publisher);
      registerBot(echoBot);
      registerBot(timeBot);
      registerBot(greetBot);
      registerBot(utilityBot);
    },
  };
}
