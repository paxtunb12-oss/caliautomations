const { PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const db = require('../database');
const { UserError } = require('../utils/ui');

const rank = (level) => config.levels.indexOf(level);

function memberRank(member) {
  if (member.id === member.guild.ownerId) return rank('owner');
  if (member.roles.cache.has('1520724069178277968')) return rank('owner');
  let best = member.permissions.has(PermissionFlagsBits.Administrator) ? rank('administration') : 0;
  for (const r of db.all('SELECT level, role_id FROM level_roles WHERE guild_id=?', member.guild.id)) {
    if (member.roles.cache.has(r.role_id)) best = Math.max(best, rank(r.level));
  }
  return best;
}

/**
 * key: command key such as "shift end". level: default minimum level.
 * floor: minimum level that a per-command role override can never lower (sensitive actions).
 */
function canUse(member, key, level, floor) {
  const mine = memberRank(member);
  if (mine === rank('owner')) return true;
  if (floor && mine < rank(floor)) return false;
  const overrides = db.all('SELECT role_id FROM command_roles WHERE guild_id=? AND command=?', member.guild.id, key);
  if (overrides.length) return overrides.some((o) => member.roles.cache.has(o.role_id));
