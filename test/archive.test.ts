import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it } from "vitest";
import { read, save, snapshots } from "../db/archive.mjs";
import snapshot from "../data/ipos.json";

it("migrates an isolated PostgreSQL database twice, keeps history and rejects future reads", async () => {
  const client = new PGlite();
  try {
    const ddl = readFileSync("db/001-snapshots.sql", "utf8");
    await client.exec(ddl);
    await client.exec(ddl);
    const db = drizzle(client);
    const time = Date.parse(snapshot.fetchedAt);
    const older = { ...snapshot, fetchedAt: new Date(time - 10000).toISOString() };
    await save(db, snapshot);
    await save(db, older);
    await save(db, snapshot);
    expect(await db.select().from(snapshots)).toHaveLength(2);
    expect(await read(db, time)).toEqual(snapshot);
    expect(await read(db, time - 1)).toEqual(older);
    expect(await read(db, time - 20000)).toBeNull();
  } finally {
    await client.close();
  }
});
