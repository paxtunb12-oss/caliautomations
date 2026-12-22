const db = require('../database');
const { audit, dm } = require('./logs');
const { embed } = require('../utils/ui');

async function setRole(guild, userId, settingKey, add) {
  const roleId = db.getSetting(guild.id, settingKey);
  if (!roleId) return true;
  try {
    const member = await guild.members.fetch(userId);
    await member.roles[add ? 'add' : 'remove'](roleId);
    return true;
  } catch { return false; }
}

async function finish(guild, request, actorId, reason) {
  const res = db.run("UPDATE ra_requests SET status='ended', ended_by=?, end_reason=?, ends_at=MIN(ends_at, ?) WHERE id=? AND status='active'",
    actorId, reason, Date.now(), request.id);
  if (!res.changes) return false;
  db.run("UPDATE staff_members SET status='active' WHERE guild_id=? AND user_id=?", guild.id, request.user_id);
  const roleOk = await setRole(guild, request.user_id, 'role_ra', false);
  await dm(guild.client, request.user_id, { embeds: [embed('Reduced Activity ended', reason)] });
  await audit(guild, 'ra', actorId, 'Reduced Activity ended', `<@${request.user_id}>: ${reason}${roleOk ? '' : '\nThe RA role could not be removed; check role order.'}`);
  return true;
}

module.exports = { finish, setRole };
