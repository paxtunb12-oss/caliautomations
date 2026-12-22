const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config');

let db;

const schema = `
CREATE TABLE IF NOT EXISTS settings (guild_id TEXT, key TEXT, value TEXT, PRIMARY KEY (guild_id, key));
CREATE TABLE IF NOT EXISTS level_roles (guild_id TEXT, level TEXT, role_id TEXT, PRIMARY KEY (guild_id, level, role_id));
CREATE TABLE IF NOT EXISTS command_roles (guild_id TEXT, command TEXT, role_id TEXT, PRIMARY KEY (guild_id, command, role_id));
CREATE TABLE IF NOT EXISTS staff_members (guild_id TEXT, user_id TEXT, status TEXT NOT NULL DEFAULT 'active', joined_at INTEGER, PRIMARY KEY (guild_id, user_id));
CREATE TABLE IF NOT EXISTS app_types (id INTEGER PRIMARY KEY, guild_id TEXT, name TEXT COLLATE NOCASE, description TEXT, requirements TEXT, role_id TEXT, active INTEGER DEFAULT 1, UNIQUE (guild_id, name));
CREATE TABLE IF NOT EXISTS app_questions (type_id INTEGER REFERENCES app_types(id) ON DELETE CASCADE, position INTEGER, text TEXT, PRIMARY KEY (type_id, position));
CREATE TABLE IF NOT EXISTS applications (id INTEGER PRIMARY KEY, guild_id TEXT, type_id INTEGER REFERENCES app_types(id), user_id TEXT, status TEXT DEFAULT 'draft', answers TEXT DEFAULT '[]', created_at INTEGER, decided_by TEXT, decided_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_app ON applications (type_id, user_id) WHERE status IN ('draft','pending','accepted');
CREATE TABLE IF NOT EXISTS infractions (id INTEGER PRIMARY KEY, guild_id TEXT, user_id TEXT, type TEXT, reason TEXT, evidence TEXT, issued_by TEXT, created_at INTEGER, revoked_by TEXT, revoked_at INTEGER, revoke_reason TEXT,
  FOREIGN KEY (guild_id, user_id) REFERENCES staff_members(guild_id, user_id));
CREATE TABLE IF NOT EXISTS appeals (id INTEGER PRIMARY KEY, guild_id TEXT, user_id TEXT, infraction_id INTEGER REFERENCES infractions(id), statement TEXT, status TEXT DEFAULT 'pending', created_at INTEGER, decided_by TEXT, decided_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_appeal ON appeals (infraction_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS ra_requests (id INTEGER PRIMARY KEY, guild_id TEXT, user_id TEXT, reason TEXT, days INTEGER, status TEXT DEFAULT 'pending', created_at INTEGER, ends_at INTEGER, decided_by TEXT, ended_by TEXT, end_reason TEXT,
  FOREIGN KEY (guild_id, user_id) REFERENCES staff_members(guild_id, user_id));
CREATE UNIQUE INDEX IF NOT EXISTS one_open_ra ON ra_requests (guild_id, user_id) WHERE status IN ('pending','active');
CREATE TABLE IF NOT EXISTS shifts (id INTEGER PRIMARY KEY, guild_id TEXT, user_id TEXT, started_at INTEGER, ended_at INTEGER, break_started INTEGER, break_ms INTEGER DEFAULT 0, duration_ms INTEGER,
  FOREIGN KEY (guild_id, user_id) REFERENCES staff_members(guild_id, user_id));
CREATE UNIQUE INDEX IF NOT EXISTS one_open_shift ON shifts (guild_id, user_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS giveaways (id INTEGER PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, host_id TEXT, prize TEXT, winner_count INTEGER, required_role TEXT, min_account_days INTEGER DEFAULT 0, min_member_days INTEGER DEFAULT 0, ends_at INTEGER, status TEXT DEFAULT 'active');
CREATE TABLE IF NOT EXISTS giveaway_entries (giveaway_id INTEGER REFERENCES giveaways(id) ON DELETE CASCADE, user_id TEXT, PRIMARY KEY (giveaway_id, user_id));
CREATE TABLE IF NOT EXISTS giveaway_winners (giveaway_id INTEGER REFERENCES giveaways(id) ON DELETE CASCADE, user_id TEXT, PRIMARY KEY (giveaway_id, user_id));
CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY, guild_id TEXT, user_id TEXT, incident TEXT, location TEXT, description TEXT, involved TEXT, status TEXT DEFAULT 'open', handled_by TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS call_actions (guild_id TEXT, call_number INTEGER, started_at INTEGER, status TEXT, user_id TEXT, updated_at INTEGER, PRIMARY KEY (guild_id, call_number, started_at));
CREATE TABLE IF NOT EXISTS global_bans (user_id TEXT PRIMARY KEY, reason TEXT, issued_by TEXT, origin_guild TEXT, created_at INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS tickets (channel_id TEXT PRIMARY KEY, guild_id TEXT, user_id TEXT, subject TEXT, status TEXT DEFAULT 'open', created_at INTEGER);
CREATE TABLE IF NOT EXISTS info_sections (guild_id TEXT, title TEXT COLLATE NOCASE, body TEXT, PRIMARY KEY (guild_id, title));
CREATE TABLE IF NOT EXISTS panels (message_id TEXT PRIMARY KEY, guild_id TEXT, channel_id TEXT, kind TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY, guild_id TEXT, host_id TEXT, kind TEXT, details TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY, guild_id TEXT, category TEXT, actor_id TEXT, action TEXT, details TEXT, created_at INTEGER);
`;

function init(file = config.databasePath) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(schema);
}

const run = (sql, ...p) => db.prepare(sql).run(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);
const close = () => { db?.close(); db = null; };

const getSetting = (g, key) => get('SELECT value FROM settings WHERE guild_id=? AND key=?', g, key)?.value ?? null;
const setSetting = (g, key, value) => (value === null
  ? run('DELETE FROM settings WHERE guild_id=? AND key=?', g, key)
  : run('INSERT INTO settings VALUES (?,?,?) ON CONFLICT (guild_id,key) DO UPDATE SET value=excluded.value', g, key, String(value)));
const ensureStaff = (g, u) => run('INSERT OR IGNORE INTO staff_members (guild_id,user_id,joined_at) VALUES (?,?,?)', g, u, Date.now());

module.exports = { init, run, get, all, close, getSetting, setSetting, ensureStaff };
