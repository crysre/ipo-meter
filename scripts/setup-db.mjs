import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { connect, save, read } from '../db/archive.mjs';
import store from '../lib/store.js';
import { validate } from '../lib/validate.js';

let connection;
try {
  const snapshot = store.readSnapshot();
  validate(snapshot);
  const ddl = readFileSync(new URL('../db/001-snapshots.sql', import.meta.url), 'utf8');
  connection = connect();
  await connection.db.transaction(async tx => {
    // One file of constant DDL. Send each statement separately to the pooler.
    for (const statement of ddl.split(';').map(part => part.trim()).filter(Boolean)) {
      await tx.execute(statement);
    }
    await save(tx, snapshot);
    const stored = await read(tx, Date.parse(snapshot.fetchedAt));
    if (!isDeepStrictEqual(stored, snapshot)) throw new Error('Snapshot round trip failed');
    validate(stored);
  });
  console.log('Private snapshot archive ready. Verified', snapshot.ipos.length, 'IPOs and', snapshot.listings.length, 'listings.');
} catch (error) {
  console.error('Database setup failed. Check the local DATABASE_URL and database permissions.',
    error.cause?.code || error.code || error.name);
  process.exitCode = 1;
} finally {
  if (connection) await connection.client.end({ timeout: 2 });
}
