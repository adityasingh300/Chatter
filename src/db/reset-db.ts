import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { openSqliteDatabase } from "./sqlite.ts";

async function resetDatabase(): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  console.log(
    "\x1b[31m%s\x1b[0m",
    "WARNING: This will delete all data in the database!",
  );
  console.log("This action will:");
  console.log("1. Drop all existing tables");
  console.log("2. Recreate tables from schema");
  console.log("3. Remove all existing data");

  const confirm1 = await rl.question(
    "Are you sure you want to continue? (yes/no): ",
  );
  if (confirm1.toLowerCase() !== "yes") {
    console.log("Database reset cancelled.");
    rl.close();
    return;
  }

  const confirm2 = await rl.question('Type "RESET" to confirm: ');
  if (confirm2 !== "RESET") {
    console.log("Database reset cancelled.");
    rl.close();
    return;
  }

  rl.close();

  const dbPath = process.env.DB_PATH || path.join(process.cwd(), "chat.db");
  const db = await openSqliteDatabase(dbPath);

  try {
    const schema = fs.readFileSync(
      path.join(process.cwd(), "src", "db", "schema.sql"),
      "utf-8",
    );

    console.log("Dropping existing tables...");
    db.exec("DROP TABLE IF EXISTS user_status");
    db.exec("DROP TABLE IF EXISTS sessions");
    db.exec("DROP TABLE IF EXISTS messages");
    db.exec("DROP TABLE IF EXISTS rooms");
    db.exec("DROP TABLE IF EXISTS users");

    console.log("Recreating tables from schema...");
    db.exec(schema);

    console.log("\x1b[32m%s\x1b[0m", "Database reset successfully!");
  } catch (error) {
    console.error("\x1b[31m%s\x1b[0m", "Error resetting database:", error);
    throw error;
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  resetDatabase();
}
