const crypto = require('node:crypto');
const db = require('../database');
const { audit } = require('./logs');
const { embed, button, row, stamp, UserError } = require('../utils/ui');
const logger = require('../utils/logger');

function pick(pool, count) {
  const items = [...pool];
  const out = [];
  while (items.length && out.length < count) out.push(items.splice(crypto.randomInt(items.length), 1)[0]);
  return out;
}

const fetch = (id, guildId) => db.get('SELECT * FROM giveaways WHERE id=? AND guild_id=?', id, guildId);

function view(g) {
  const entries = db.get('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id=?', g.id).n;
  const winners = db.all('SELECT user_id FROM giveaway_winners WHERE giveaway_id=?', g.id).map((w) => `<@${w.user_id}>`);
  const reqs = [g.required_role && `Role: <@&${g.required_role}>`, g.min_account_days && `Account age: ${g.min_account_days}+ days`,
    g.min_member_days && `In server: ${g.min_member_days}+ days`].filter(Boolean).join('\n');
  const done = g.status === 'ended';
  return {
    embeds: [embed(`Giveaway: ${g.prize}`, done ? 'This giveaway has ended.' : 'Press **Enter** to take part.', done ? 'success' : 'primary', [
      [done ? 'Ended' : 'Ends', done ? stamp(g.ends_at) : stamp(g.ends_at, 'R'), true],
      ['Winners', String(g.winner_count), true], ['Entries', String(entries), true],
      ['Hosted by', `<@${g.host_id}>`, true], ['Requirements', reqs || 'None', true],
      ...(done ? [['All winners so far', winners.join(', ') || 'No valid entries']] : []),
      ['Giveaway ID', String(g.id), true],
    ])],
    components: [row(button(`gw:enter:${g.id}`, done ? 'Closed' : 'Enter', 'primary').setDisabled(done))],
  };
}

function enter(g, member, now = Date.now()) {
  if (!g || g.status !== 'active' || g.ends_at <= now) throw new UserError('This giveaway has ended.');
  if (g.required_role && !member.roles.cache.has(g.required_role)) throw new UserError('You do not have the required role.');
  if (now - member.user.createdTimestamp < g.min_account_days * 86400000) throw new UserError('Your account is too new to enter.');
  if (now - member.joinedTimestamp < g.min_member_days * 86400000) throw new UserError('You have not been in this server long enough.');
  const res = db.run('INSERT OR IGNORE INTO giveaway_entries VALUES (?,?)', g.id, member.id);
  if (!res.changes) throw new UserError('You have already entered.');
}

/** Draws from entrants who are still in the server and have not already won. */
async function draw(guild, g, count) {
  const pool = db.all(`SELECT user_id FROM giveaway_entries WHERE giveaway_id=? AND user_id NOT IN
    (SELECT user_id FROM giveaway_winners WHERE giveaway_id=?)`, g.id, g.id).map((r) => r.user_id);
  const winners = [];
  for (const id of pick(pool, pool.length)) {
    if (winners.length >= count) break;
    const member = await guild.members.fetch(id).catch(() => null);
    if (!member || (g.required_role && !member.roles.cache.has(g.required_role))) continue;
    db.run('INSERT INTO giveaway_winners VALUES (?,?)', g.id, id);
    winners.push(id);
  }
  return winners;
}

async function refresh(guild, g, announcement, winners = []) {
  try {
    const channel = await guild.channels.fetch(g.channel_id);
    const message = await channel.messages.fetch(g.message_id);
    await message.edit(view(fetch(g.id, g.guild_id)));
    if (announcement) await channel.send({ content: announcement, allowedMentions: { users: winners } });
  } catch (err) {
    logger.error(`Giveaway ${g.id} message update failed:`, err.message);
  }
}

async function end(guild, id, actorId) {
  const claimed = db.run("UPDATE giveaways SET status='ended', ends_at=MIN(ends_at, ?) WHERE id=? AND guild_id=? AND status='active'", Date.now(), id, guild.id);
  if (!claimed.changes) throw new UserError('That giveaway is not active.');
  const g = fetch(id, guild.id);
  const winners = await draw(guild, g, g.winner_count);
  await refresh(guild, g, winners.length ? `Congratulations ${winners.map((w) => `<@${w}>`).join(', ')}, you won **${g.prize}**.` : `No valid entries for **${g.prize}**.`, winners);
  await audit(guild, 'giveaways', actorId, 'Giveaway ended', `#${g.id} ${g.prize}: ${winners.map((w) => `<@${w}>`).join(', ') || 'no winners'}`);
  return winners;
}

async function reroll(guild, id, count, actorId) {
  const g = fetch(id, guild.id);
  if (!g || g.status !== 'ended') throw new UserError('Only an ended giveaway can be rerolled.');
  const winners = await draw(guild, g, count);
  if (!winners.length) throw new UserError('There are no eligible entrants left who have not already won.');
  await refresh(guild, g, `Reroll: congratulations ${winners.map((w) => `<@${w}>`).join(', ')}, you won **${g.prize}**.`, winners);
  await audit(guild, 'giveaways', actorId, 'Giveaway rerolled', `#${g.id}: ${winners.map((w) => `<@${w}>`).join(', ')}`);
  return winners;
}

module.exports = { pick, fetch, view, enter, draw, end, reroll };
