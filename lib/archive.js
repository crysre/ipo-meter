'use strict';

const { validate } = require('./validate');
const archiveReads = new WeakSet();

// Database failures must not prevent the existing cache and Git backups
// from serving prices. Never include the connection string or SQL in logs.
async function useArchive(operation) {
  if (!process.env.DATABASE_URL) return null;
  let connection;
  try {
    const archive = await import('../db/archive.mjs');
    connection = archive.connect();
    return await operation(archive, connection.db);
  } catch (err) {
    console.warn('[archive] using snapshot fallback', err.cause?.code || err.code || err.name);
    return null;
  } finally {
    if (connection) await connection.client.end({ timeout: 1 }).catch(() => {});
  }
}

function archiveSnapshot(snapshot) {
  return useArchive(async (archive, db) => {
    validate(snapshot);
    await archive.save(db, snapshot);
    return true;
  });
}

async function newestSnapshot(disk, now = Date.now()) {
  const data = await useArchive(async (archive, db) => {
    const snapshot = await archive.read(db, now);
    if (!snapshot || Date.parse(snapshot.fetchedAt) > now ||
        (disk && Date.parse(snapshot.fetchedAt) <= Date.parse(disk.fetchedAt))) return null;
    validate(snapshot);
    return snapshot;
  });
  if (data) archiveReads.add(data);
  return data || disk;
}

module.exports = { archiveSnapshot, newestSnapshot, fromArchive: snapshot => archiveReads.has(snapshot) };
