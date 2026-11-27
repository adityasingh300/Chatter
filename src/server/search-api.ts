import { sanitizeRoomName } from "../constants.ts";
import { db, type Message } from "../db/database.ts";

export const searchMessages = async (
  query: string | null,
  startDate: string | null,
  endDate: string | null,
  room: string | null = null,
): Promise<Message[]> => {
  let sql = `
    SELECT m.*, u.username
    FROM messages m
    LEFT JOIN users u ON m.user_id = u.id
    WHERE 1=1
  `;
  const params: unknown[] = [];

  if (room && room.trim()) {
    sql += ` AND m.room = ?`;
    params.push(sanitizeRoomName(room));
  }

  if (query && query.trim()) {
    sql += ` AND (m.content LIKE ? OR u.username LIKE ? OR m.bot_name LIKE ?)`;
    const pattern = `%${query.trim()}%`;
    params.push(pattern, pattern, pattern);
  }

  if (startDate) {
    sql += ` AND m.created_at >= ?`;
    params.push(startDate);
  }

  if (endDate) {
    sql += ` AND m.created_at <= ?`;
    params.push(endDate);
  }

  sql += ` ORDER BY m.created_at DESC, m.id DESC LIMIT 100`;

  const stmt = db.prepare(sql);
  const messages = stmt.all(...params) as Array<
    Message & { is_bot: number | boolean }
  >;

  return messages.map((msg) => ({
    ...msg,
    is_bot: Boolean(msg.is_bot),
    username: msg.is_bot ? msg.bot_name : msg.username,
  }));
};

export async function handleSearchRequest(
  req: Request,
  user: unknown,
): Promise<Response> {
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = new URL(req.url);
  const query = url.searchParams.get("query");
  const startDate = url.searchParams.get("startDate");
  const endDate = url.searchParams.get("endDate");
  const room = url.searchParams.get("room");

  try {
    const messages = await searchMessages(query, startDate, endDate, room);
    return new Response(JSON.stringify(messages), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Search error:", error);
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Search failed",
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
}
