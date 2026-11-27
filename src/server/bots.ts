import { createMessage, getChatStats, type User } from "../db/database.ts";

export interface TopicPublisher {
  publish(topic: string, data: string): void;
}

export interface Bot {
  name: string;
  patterns: {
    regex: RegExp;
    response: (
      match: RegExpMatchArray,
      username: string,
      room: string,
    ) => Promise<string> | string;
  }[];
}

const bots: Bot[] = [];
let publisherInstance: TopicPublisher | null = null;

export function initBots(publisher: TopicPublisher): void {
  publisherInstance = publisher;
}

export function registerBot(bot: Bot): void {
  if (!bots.some((b) => b.name === bot.name)) {
    bots.push(bot);
  }
}

export function clearBots(): void {
  bots.length = 0;
}

export async function handleMessage(
  content: string,
  user: User,
  timestamp: string,
  room: string = "general",
): Promise<void> {
  if ("isBot" in user && (user as User & { isBot?: boolean }).isBot) {
    return;
  }

  for (const bot of bots) {
    for (const pattern of bot.patterns) {
      const match = content.match(pattern.regex);
      if (match) {
        const response = await pattern.response(match, user.username, room);
        if (response) {
          const botTimestamp = new Date(
            new Date(timestamp).getTime() + 1,
          ).toISOString();

          await createMessage(response, {
            room,
            isBot: true,
            botName: bot.name,
            timestamp: botTimestamp,
          });

          publisherInstance?.publish(
            "chat",
            JSON.stringify({
              type: "message",
              room,
              username: bot.name,
              content: response,
              timestamp: botTimestamp,
              created_at: botTimestamp,
              isBot: true,
            }),
          );
        }
      }
    }
  }
}

export const echoBot: Bot = {
  name: "EchoBot",
  patterns: [
    {
      regex: /^!echo (.+)$/i,
      response: (match) => match[1].trim(),
    },
  ],
};

export const timeBot: Bot = {
  name: "TimeBot",
  patterns: [
    {
      regex: /^!time$/i,
      response: () =>
        `🕒 Server time is **${new Date().toLocaleTimeString()}** (${new Date().toISOString().slice(0, 10)})`,
    },
  ],
};

export const greetBot: Bot = {
  name: "GreetBot",
  patterns: [
    {
      regex: /^!hello$/i,
      response: (_, username) => `👋 Hello **${username}**! Welcome to Chatter.`,
    },
  ],
};

export const utilityBot: Bot = {
  name: "ChatterBot",
  patterns: [
    {
      regex: /^!help$/i,
      response: () =>
        [
          "**Available Bot Commands:**",
          "- `!hello` — Friendly greeting",
          "- `!time` — Current server time",
          "- `!echo <text>` — Echo back text",
          "- `!roll [sides]` — Roll a dice (default 6, max 1000)",
          "- `!flip` — Flip a coin (Heads or Tails)",
          "- `!stats` — Show live user & channel message counts",
        ].join("\n"),
    },
    {
      regex: /^!roll(?:\s+(\d+))?$/i,
      response: (match, username) => {
        const rawSides = match[1] ? parseInt(match[1], 10) : 6;
        const sides = Math.min(Math.max(rawSides || 6, 2), 1000);
        const result = Math.floor(Math.random() * sides) + 1;
        return `🎲 **${username}** rolled a **${result}** (1–${sides})`;
      },
    },
    {
      regex: /^!flip$/i,
      response: (_, username) => {
        const side = Math.random() < 0.5 ? "Heads" : "Tails";
        return `🪙 **${username}** flipped **${side}**!`;
      },
    },
    {
      regex: /^!stats$/i,
      response: async (_, __, room) => {
        const stats = await getChatStats(room);
        return `📊 **#${room} Stats:** ${stats.onlineUsers}/${stats.totalUsers} users online · ${stats.roomMessages} messages in #${room} (${stats.totalMessages} total)`;
      },
    },
  ],
};
