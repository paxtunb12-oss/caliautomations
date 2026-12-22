const db = require('../database');
const logger = require('../utils/logger');
const { embed } = require('../utils/ui');

/** Stores an audit record, then posts it to the configured channel for that category. */
async function audit(guild, category, actorId, action, details = '') {
  db.run('INSERT INTO audit_logs (guild_id,category,actor_id,action,details,created_at) VALUES (?,?,?,?,?,?)',
    guild.id, category, actorId, action, details, Date.now());
  const channelId = db.getSetting(guild.id, `log_${category}`) || db.getSetting(guild.id, 'log_admin');
  if (!channelId) return;
  try {
    const channel = await guild.channels.fetch(channelId);
    await channel.send({ embeds: [embed(action, details, 'primary', [['By', `<@${actorId}>`, true], ['Category', category, true]])] });
  } catch (err) {
    logger.error(`Log channel for ${category} is unavailable:`, err.message);
  }
}

/** Sends to a configured channel. Throws a readable error if it is not set up. */
async function sendTo(guild, settingKey, payload) {
  const { UserError } = require('../utils/ui');
  const id = db.getSetting(guild.id, settingKey);
  if (!id) throw new UserError(`This is not set up yet. An executive needs to run \`/config channel\` for **${settingKey.replace('channel_', '')}**.`);
  const channel = await guild.channels.fetch(id).catch(() => null);
  if (!channel) throw new UserError('The configured channel no longer exists.');
  return channel.send(payload);
}

async function dm(client, userId, payload) {
  try { await (await client.users.fetch(userId)).send(payload); return true; } catch { return false; }
}

module.exports = { audit, sendTo, dm };
