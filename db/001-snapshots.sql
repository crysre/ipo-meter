-- The app accesses this schema only through its server-side database connection.
CREATE SCHEMA IF NOT EXISTS ipo_meter;

CREATE TABLE IF NOT EXISTS ipo_meter.snapshots (
  fetched_at timestamptz PRIMARY KEY,
  payload jsonb NOT NULL CHECK (
    jsonb_typeof(payload) = 'object'
    AND payload ? 'fetchedAt' AND (payload->>'fetchedAt')::timestamptz = fetched_at
    AND payload ? 'ipos' AND jsonb_typeof(payload->'ipos') = 'array'
  )
);

ALTER TABLE ipo_meter.snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA ipo_meter FROM PUBLIC;
REVOKE ALL ON ipo_meter.snapshots FROM PUBLIC;
