import { db } from "../db/database.ts";

export interface UserStatus {
  username: string;
  status: "online" | "offline";
  lastSeen: string;
}

export async function setUserStatus(
  userId: number,
  status: "online" | "offline",
): Promise<void> {
  const stmt = db.prepare(`
    INSERT INTO user_status (user_id, status, last_seen)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      status = excluded.status,
      last_seen = excluded.last_seen
  `);
  stmt.run(userId, status);
}

export async function getUserStatus(
  userId: number,
): Promise<UserStatus | null> {
  const stmt = db.prepare(`
    SELECT us.*, u.username
    FROM user_status us
    JOIN users u ON us.user_id = u.id
    WHERE us.user_id = ?
  `);
  const status = stmt.get(userId) as
    | { username: string; status: "online" | "offline"; last_seen: string }
    | undefined;

  if (!status) {
    return null;
  }

  return {
    username: status.username,
    status: status.status,
    lastSeen: status.last_seen,
  };
}

export async function getRecentUserStatuses(
  limit: number = 50,
): Promise<UserStatus[]> {
  const stmt = db.prepare(`
    SELECT u.username,
           CASE
             WHEN us.status = 'online' AND us.last_seen >= datetime('now', '-10 minutes') THEN 'online'
             ELSE 'offline'
           END as status,
           COALESCE(us.last_seen, u.created_at) as last_seen
    FROM users u
    LEFT JOIN user_status us ON u.id = us.user_id
    ORDER BY CASE
      WHEN us.status = 'online' AND us.last_seen >= datetime('now', '-10 minutes') THEN 0
      ELSE 1
    END,
    last_seen DESC
    LIMIT ?
  `);

  const statuses = stmt.all(limit) as Array<{
    username: string;
    status: "online" | "offline";
    last_seen: string;
  }>;

  return statuses.map((status) => ({
    username: status.username,
    status: status.status,
    lastSeen: status.last_seen,
  }));
}

export async function setAllUsersOffline(): Promise<void> {
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO user_status (user_id, status, last_seen)
    SELECT id, 'offline', datetime('now')
    FROM users
  `);
  stmt.run();
}

// Mark users as offline if they haven't been seen in 10 minutes
const offlineTimer = setInterval(() => {
  try {
    db.prepare(`
      UPDATE user_status
      SET status = 'offline'
      WHERE status = 'online'
      AND last_seen < datetime('now', '-10 minutes')
    `).run();
  } catch {
    // Ignore if DB closed during shutdown
  }
}, 60000);
offlineTimer.unref?.();
