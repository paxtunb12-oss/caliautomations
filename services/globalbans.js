const db = require('../database');
const logger = require('../utils/logger');
const { audit } = require('./logs');

/** A server takes part only after its own executives opt in with /config global-bans. */
const participating = (client) => [...client.guilds.cache.values()].filter((g) => db.getSetting(g.id, 'global_bans') === '1');

async function sync(client, userId, reason, remove = false) {
  const ok = [];
  const failed = [];
  for (const guild of participating(client)) {
    try {
      if (remove) await guild.bans.remove(userId, reason);
      else {
        if (guild.ownerId === userId) throw new Error('target owns this server');
        await guild.bans.create(userId, { reason: `[Global ban] ${reason}`.slice(0, 500) });
      }
      ok.push(guild.name);
    } catch (err) {
      failed.push(`${guild.name}: ${err.message}`);
      logger.error(`Global ban sync failed in ${guild.id}:`, err.message);
    }
  }
  return { ok, failed };
}

/** Re-applies active global bans when someone joins a participating server. */
async function enforce(member) {
  if (db.getSetting(member.guild.id, 'global_bans') !== '1') return;
  const ban = db.get('SELECT * FROM global_bans WHERE user_id=? AND active=1', member.id);
  if (!ban) return;
  await member.guild.bans.create(member.id, { reason: `[Global ban] ${ban.reason}`.slice(0, 500) });
  await audit(member.guild, 'globalbans', member.client.user.id, 'Global ban enforced on join', `<@${member.id}>: ${ban.reason}`);
}

module.exports = { participating, sync, enforce };
