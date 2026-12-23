-- One row per warning a push notification has gone out for.
--
-- The alert check runs every minute, and two runs can overlap or read an old
-- copy: KV may serve a location its previous value for up to a minute after a
-- write, so KV alone could let the same warning wake every phone twice. An
-- insert here either claims the warning or finds it claimed. Nothing in this
-- table is about a subscriber.
CREATE TABLE push_sent (
  key TEXT PRIMARY KEY,   -- pushEventKey() in src/push.js: office.type.number[.threat], or the NWS alert id
  at  TEXT NOT NULL       -- when it was claimed, ISO
) WITHOUT ROWID;
