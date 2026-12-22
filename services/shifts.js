const db = require('../database');
const { UserError } = require('../utils/ui');

const current = (g, u) => db.get('SELECT * FROM shifts WHERE guild_id=? AND user_id=? AND ended_at IS NULL', g, u);

/** Active working time, excluding breaks. */
const worked = (s, now = Date.now()) => (s.ended_at ?? now) - s.started_at - s.break_ms - (s.break_started ? now - s.break_started : 0);

function start(g, u, now = Date.now()) {
  if (current(g, u)) throw new UserError('You already have an active shift.');
  const ra = db.get("SELECT 1 FROM ra_requests WHERE guild_id=? AND user_id=? AND status='active'", g, u);
  db.ensureStaff(g, u);
  db.run('INSERT INTO shifts (guild_id,user_id,started_at) VALUES (?,?,?)', g, u, now);
  return { onRa: !!ra };
}

function toggleBreak(g, u, now = Date.now()) {
  const s = current(g, u);
  if (!s) throw new UserError('You do not have an active shift.');
  if (s.break_started) {
    db.run('UPDATE shifts SET break_ms=break_ms+?, break_started=NULL WHERE id=?', now - s.break_started, s.id);
    return { onBreak: false, breakMs: s.break_ms + now - s.break_started };
  }
  db.run('UPDATE shifts SET break_started=? WHERE id=?', now, s.id);
  return { onBreak: true, breakMs: s.break_ms };
}

function end(g, u, now = Date.now()) {
  const s = current(g, u);
  if (!s) throw new UserError('You do not have an active shift.');
  const breakMs = s.break_ms + (s.break_started ? now - s.break_started : 0);
  const total = now - s.started_at - breakMs;
  db.run('UPDATE shifts SET ended_at=?, break_ms=?, break_started=NULL, duration_ms=? WHERE id=?', now, breakMs, total, s.id);
  return { total, breakMs };
}

const active = (g) => db.all('SELECT * FROM shifts WHERE guild_id=? AND ended_at IS NULL ORDER BY started_at', g);

function leaderboard(g, period, now = Date.now()) {
  const days = { weekly: 7, monthly: 30 }[period];
  return db.all(`SELECT user_id, SUM(duration_ms) AS total, COUNT(*) AS count FROM shifts
    WHERE guild_id=? AND ended_at IS NOT NULL AND ended_at>=? GROUP BY user_id ORDER BY total DESC LIMIT 15`,
  g, days ? now - days * 86400000 : 0);
}

module.exports = { current, worked, start, toggleBreak, end, active, leaderboard };
