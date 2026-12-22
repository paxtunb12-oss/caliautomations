const { SlashCommandBuilder } = require('discord.js');
const db = require('../database');
const { assertOutranks } = require('../services/permissions');
const { audit, dm } = require('../services/logs');
const { embed, stamp, cut, UserError, EPHEMERAL } = require('../utils/ui');

const TYPES = ['Notice', 'Warning', 'Strike', 'Suspension', 'Demotion', 'Termination'];
const member = (o) => o.setName('staff').setDescription('Staff member').setRequired(true);
const reason = (o) => o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(400);
const evidence = (o) => o.setName('evidence').setDescription('Evidence link').setMaxLength(300);
const issue = (s) => s.addUserOption(member)
  .addStringOption((o) => o.setName('type').setDescription('Type').setRequired(true).addChoices(...TYPES.map((t) => ({ name: t, value: t }))))
  .addStringOption(reason).addStringOption(evidence);

const line = (f) => `**#${f.id} ${f.type}** · ${stamp(f.created_at, 'd')} · by <@${f.issued_by}>\n${cut(f.reason, 200)}${f.evidence ? `\n[Evidence](${f.evidence})` : ''}${f.revoked_at ? `\nRevoked ${stamp(f.revoked_at, 'd')} by <@${f.revoked_by}>: ${cut(f.revoke_reason, 150)}` : ''}`;

module.exports = {
  data: new SlashCommandBuilder().setName('infract').setDescription('Staff infractions')
    .addSubcommand((s) => issue(s.setName('add').setDescription('Issue an infraction')))
    .addSubcommand((s) => issue(s.setName('give').setDescription('Give an infraction')))
    .addSubcommand((s) => s.setName('verbal').setDescription('Issue a verbal warning').addUserOption(member).addStringOption(reason).addStringOption(evidence))
    .addSubcommand((s) => s.setName('revoke').setDescription('Revoke an infraction')
      .addIntegerOption((o) => o.setName('id').setDescription('Infraction ID').setRequired(true).setAutocomplete(true)).addStringOption(reason))
    .addSubcommand((s) => s.setName('view').setDescription('View history').addUserOption(member)
      .addIntegerOption((o) => o.setName('page').setDescription('Page').setMinValue(1))),
  level: { add: 'administration', give: 'administration', verbal: 'moderation', revoke: 'management', view: 'moderation' },
  floor: { revoke: 'management' },
  autocomplete(i) {
    const typed = String(i.options.getFocused());
    const list = db.all('SELECT id,type,reason FROM infractions WHERE guild_id=? AND revoked_at IS NULL ORDER BY id DESC LIMIT 200', i.guildId)
      .filter((f) => `${f.id} ${f.type} ${f.reason}`.toLowerCase().includes(typed.toLowerCase())).slice(0, 25);
    return i.respond(list.map((f) => ({ name: cut(`#${f.id} ${f.type}: ${f.reason}`, 100), value: f.id })));
  },
  async execute(i) {
    const sub = i.options.getSubcommand();
    await i.deferReply({ flags: EPHEMERAL });

    if (sub === 'view') {
      const user = i.options.getUser('staff');
      const list = db.all('SELECT * FROM infractions WHERE guild_id=? AND user_id=? ORDER BY revoked_at IS NOT NULL, id DESC', i.guildId, user.id);
      const pages = Math.max(1, Math.ceil(list.length / 5));
      const page = Math.min(i.options.getInteger('page') || 1, pages);
      const activeCount = list.filter((f) => !f.revoked_at).length;
      return i.editReply({ embeds: [embed(`Staff record: ${user.username}`,
        `Active: ${activeCount} · Revoked: ${list.length - activeCount} · Page ${page}/${pages}\n\n${list.slice((page - 1) * 5, page * 5).map(line).join('\n\n') || 'No infractions.'}`)] });
    }

    if (sub === 'revoke') {
      const f = db.get('SELECT * FROM infractions WHERE id=? AND guild_id=?', i.options.getInteger('id'), i.guildId);
      if (!f || f.revoked_at) throw new UserError('No active infraction with that ID.');
      if (f.user_id === i.user.id) throw new UserError('You cannot revoke your own infraction.');
      const why = i.options.getString('reason');
      db.run('UPDATE infractions SET revoked_by=?, revoked_at=?, revoke_reason=? WHERE id=?', i.user.id, Date.now(), why, f.id);
      db.run("UPDATE appeals SET status='accepted', decided_by=?, decided_at=? WHERE infraction_id=? AND status='pending'", i.user.id, Date.now(), f.id);
      await audit(i.guild, 'infractions', i.user.id, 'Infraction revoked', `#${f.id} for <@${f.user_id}>: ${why}`);
      return i.editReply({ embeds: [embed(`Infraction #${f.id} revoked`, why, 'success')] });
    }

    const user = i.options.getUser('staff');
    if (user.bot) throw new UserError('Bots cannot receive infractions.');
    const target = await i.guild.members.fetch(user.id).catch(() => null);
    if (target) assertOutranks(i.member, target);
    else if (user.id === i.user.id) throw new UserError('You cannot use this on yourself.');
    const type = sub === 'verbal' ? 'Verbal Warning' : i.options.getString('type');
    const why = i.options.getString('reason');
    const proof = i.options.getString('evidence');
    if (proof && !/^https?:\/\/\S+$/i.test(proof)) throw new UserError('Evidence must be a single http(s) link.');
    db.ensureStaff(i.guildId, user.id);
    const res = db.run('INSERT INTO infractions (guild_id,user_id,type,reason,evidence,issued_by,created_at) VALUES (?,?,?,?,?,?,?)',
      i.guildId, user.id, type, why, proof, i.user.id, Date.now());
    const sent = await dm(i.client, user.id, { embeds: [embed(`${type} issued in ${i.guild.name}`, `${why}\n\nUse /appeal in the server to appeal.`, 'warning')] });
    await audit(i.guild, 'infractions', i.user.id, `${type} issued`, `#${res.lastInsertRowid} to <@${user.id}>: ${why}`);
    return i.editReply({ embeds: [embed(`${type} #${res.lastInsertRowid} saved`, `<@${user.id}>: ${why}${sent ? '' : '\n(Could not DM them.)'}`, 'success')] });
  },
};
