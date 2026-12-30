import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { desc, lte } from 'drizzle-orm';
import { pgSchema, jsonb, timestamp } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';

export const snapshots = pgSchema('ipo_meter').table('snapshots', {
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).primaryKey(),
  payload: jsonb('payload').notNull(),
});

export function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Missing database configuration');
  const host = new URL(url).hostname;
  const ssl = host.endsWith('.supabase.com') || host.endsWith('.supabase.co')
    ? { rejectUnauthorized: true, ca: readFileSync(new URL('./supabase-ca.crt', import.meta.url)) }
    : { rejectUnauthorized: true };
  // Transaction poolers can change connections between statements.
  const client = postgres(url, { ssl, prepare: false, max: 1, connect_timeout: 6,
    idle_timeout: 10, onnotice: () => {} });
  return { client, db: drizzle(client) };
}

export async function save(db, snapshot) {
  await db.insert(snapshots).values({
    fetchedAt: new Date(snapshot.fetchedAt), payload: snapshot,
  }).onConflictDoNothing();
}

export async function read(db, now = Date.now()) {
  const [row] = await db.select().from(snapshots)
    .where(lte(snapshots.fetchedAt, new Date(now)))
    .orderBy(desc(snapshots.fetchedAt)).limit(1);
  return row?.payload ?? null;
}
