/**
 * Cross-runtime SQLite adapter supporting both Bun (`bun:sqlite`) and Node.js 24+ (`node:sqlite`).
 */

export interface SqlStatement {
  run(...params: unknown[]): { lastInsertRowid?: number | bigint; changes?: number };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface SqlDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqlStatement;
  close(): void;
}

const isBun = typeof (globalThis as Record<string, unknown>).Bun !== "undefined";

function normalizeParams(params: unknown[]): unknown[] {
  return params.map((p) => {
    if (typeof p === "boolean") return p ? 1 : 0;
    if (p === undefined) return null;
    return p;
  });
}

export async function openSqliteDatabase(dbPath: string): Promise<SqlDatabase> {
  if (isBun) {
    const modName = "bun:sqlite";
    const { Database } = await import(/* @vite-ignore */ modName);
    const db = new Database(dbPath);
    if (dbPath !== ":memory:") {
      db.run("PRAGMA journal_mode = WAL;");
    }
    db.run("PRAGMA foreign_keys = ON;");
    return {
      exec(sql: string) {
        db.run(sql);
      },
      prepare(sql: string): SqlStatement {
        const stmt = db.prepare(sql);
        return {
          run: (...params: unknown[]) => stmt.run(...normalizeParams(params)),
          get: (...params: unknown[]) => stmt.get(...normalizeParams(params)),
          all: (...params: unknown[]) => stmt.all(...normalizeParams(params)),
        };
      },
      close() {
        db.close();
      },
    };
  }

  const nodeSqliteName = "node:sqlite";
  const { DatabaseSync } = await import(/* @vite-ignore */ nodeSqliteName);
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");

  return {
    exec(sql: string) {
      db.exec(sql);
    },
    prepare(sql: string): SqlStatement {
      const stmt = db.prepare(sql);
      return {
        run: (...params: unknown[]) => stmt.run(...normalizeParams(params)),
        get: (...params: unknown[]) => stmt.get(...normalizeParams(params)),
        all: (...params: unknown[]) => stmt.all(...normalizeParams(params)),
      };
    },
    close() {
      db.close();
    },
  };
}
