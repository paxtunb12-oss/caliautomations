const { SlashCommandBuilder } = require('discord.js');
const db = require('../database');
const config = require('../config');
const gb = require('../services/globalbans');
const { assertOutranks, memberRank } = require('../services/permissions');
const { audit, sendTo, dm } = require('../services/logs');
const { embed, button, row, modal, reply, UserError, EPHEMERAL } = require('../utils/ui');

const isGlobalAdmin = (id) => config.globalBanAdmins.includes(id);
const pendingGlobal = new Map(); // confirmation only; expires on restart by design

const ban = {
  data: new SlashCommandBuilder().setName('ban').setDescription('Ban users')
    .addSubcommand((s) => s.setName('member').setDescription('Ban from this server')
      .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Reason').setMaxLength(400))
      .addIntegerOption((o) => o.setName('delete_days').setDescription('Delete message history (days)').setMinValue(0).setMaxValue(7)))
    .addSubcommand((s) => s.setName('global').setDescription('Ban across all participating servers')
      .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(400)))
    .addSubcommand((s) => s.setName('global-remove').setDescription('Lift a global ban')
      .addStringOption((o) => o.setName('user_id').setDescription('Discord user ID').setRequired(true))),
  level: { member: 'moderation', global: 'executive', 'global-remove': 'executive' },
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub !== 'member' && !isGlobalAdmin(i.user.id)) throw new UserError('Global bans are limited to the IDs in GLOBAL_BAN_ADMIN_IDS.');

    if (sub === 'global-remove') {
      const id = i.options.getString('user_id').trim();
      if (!db.get('SELECT 1 FROM global_bans WHERE user_id=? AND active=1', id)) throw new UserError('There is no active global ban for that ID.');
      await i.deferReply({ flags: EPHEMERAL });
      db.run('UPDATE global_bans SET active=0 WHERE user_id=?', id);
      const res = await gb.sync(i.client, id, `Global ban lifted by ${i.user.id}`, true);
      await audit(i.guild, 'globalbans', i.user.id, 'Global ban lifted', `<@${id}>. Unbanned in ${res.ok.length} server(s).`);
      return i.editReply({ embeds: [embed('Global ban lifted', `Unbanned in ${res.ok.length}. Failed: ${res.failed.join('; ') || 'none'}`, 'success')] });
    }

    const user = i.options.getUser('user');
    const reason = i.options.getString('reason') || 'No reason provided';
    if (user.id === i.user.id || user.id === i.client.user.id) throw new UserError('You cannot ban that user.');
    if (user.id === i.guild.ownerId) throw new UserError('You cannot ban the server owner.');
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (member) {
      assertOutranks(i.member, member);
      if (i.user.id !== i.guild.ownerId && member.roles.highest.comparePositionTo(i.member.roles.highest) >= 0) throw new UserError('Their highest role is not below yours.');
      if (!member.bannable) throw new UserError('I cannot ban that member. Move my role above theirs.');
    }

    if (sub === 'global') {
      if (isGlobalAdmin(user.id)) throw new UserError('Global ban administrators cannot be globally banned.');
      pendingGlobal.set(`${i.user.id}:${user.id}`, reason);
      return i.reply({
        embeds: [embed('Confirm global ban', `Ban <@${user.id}> from **${gb.participating(i.client).length}** participating server(s)?\nReason: ${reason}`, 'danger')],
        components: [row(button(`gban:yes:${i.user.id}:${user.id}`, 'Confirm Global Ban', 'danger'), button(`gban:no:${i.user.id}:${user.id}`, 'Cancel'))],
        flags: EPHEMERAL,
      });
    }

    await i.deferReply();
    await dm(i.client, user.id, { embeds: [embed(`You were banned from ${i.guild.name}`, reason, 'danger')] });
    await i.guild.bans.create(user.id, { reason: `${reason} (by ${i.user.tag})`.slice(0, 500), deleteMessageSeconds: (i.options.getInteger('delete_days') || 0) * 86400 });
    await audit(i.guild, 'moderation', i.user.id, 'Member banned', `<@${user.id}>: ${reason}`);
    await i.editReply({ embeds: [embed('Member banned', `<@${user.id}>\n${reason}`, 'success')] });
  },
  components: {
    async gban(i, [choice, actor, target]) {
      if (i.user.id !== actor || !isGlobalAdmin(i.user.id)) throw new UserError('This confirmation is not yours.');
      const key = `${actor}:${target}`;
      const reason = pendingGlobal.get(key);
      pendingGlobal.delete(key);
      if (choice === 'no') return i.update({ embeds: [embed('Cancelled')], components: [] });
      if (!reason) throw new UserError('This confirmation expired. Run the command again.');
      await i.deferUpdate();
      db.run(`INSERT INTO global_bans VALUES (?,?,?,?,?,1) ON CONFLICT (user_id) DO UPDATE SET reason=excluded.reason,
        issued_by=excluded.issued_by, origin_guild=excluded.origin_guild, created_at=excluded.created_at, active=1`,
      target, reason, i.user.id, i.guildId, Date.now());
      const res = await gb.sync(i.client, target, reason);
      for (const guild of gb.participating(i.client)) await audit(guild, 'globalbans', i.user.id, 'Global ban', `<@${target}>: ${reason}`);
      await i.editReply({ embeds: [embed('Global ban complete', `Succeeded: ${res.ok.length}\nFailed: ${res.failed.join('\n') || 'none'}`, res.failed.length ? 'warning' : 'success')], components: [] });
    },
  },
};

const appeal = {
  data: new SlashCommandBuilder().setName('appeal').setDescription('Appeal a staff punishment'),
  level: 'everyone',
  cooldown: 30,
  async execute(i) {
    const { StringSelectMenuBuilder } = require('discord.js');
    const list = db.all(`SELECT * FROM infractions f WHERE guild_id=? AND user_id=? AND revoked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM appeals a WHERE a.infraction_id=f.id AND a.status='pending') ORDER BY id DESC LIMIT 25`, i.guildId, i.user.id);
    if (!list.length) return reply(i, 'Appeals', 'You have no punishments available to appeal.');
    const menu = new StringSelectMenuBuilder().setCustomId('appeal:pick').setPlaceholder('Choose a punishment')
      .addOptions(list.map((f) => ({ label: `#${f.id} ${f.type}`.slice(0, 100), description: f.reason.slice(0, 100), value: String(f.id) })));
    return i.reply({ embeds: [embed('Submit an appeal', 'Select the punishment you want to appeal.')], components: [row(menu)], flags: EPHEMERAL });
  },
  components: {
    async appeal(i, [type, id]) {
      if (type === 'pick') return i.showModal(modal(`appeal:submit:${i.values[0]}`, 'Appeal', [{ id: 'statement', label: 'Why should this be removed?', long: true }]));
      if (type === 'submit') {
        const f = db.get('SELECT * FROM infractions WHERE id=? AND guild_id=? AND user_id=? AND revoked_at IS NULL', id, i.guildId, i.user.id);
        if (!f) throw new UserError('That punishment cannot be appealed.');
        if (db.get("SELECT 1 FROM appeals WHERE infraction_id=? AND status='pending'", f.id)) throw new UserError('An appeal is already pending.');
        const statement = i.fields.getTextInputValue('statement');
        await i.deferReply({ flags: EPHEMERAL });
        const res = db.run('INSERT INTO appeals (guild_id,user_id,infraction_id,statement,created_at) VALUES (?,?,?,?,?)', i.guildId, i.user.id, f.id, statement, Date.now());
        const aid = Number(res.lastInsertRowid);
        try {
          await sendTo(i.guild, 'channel_appeals', {
            embeds: [embed(`Appeal #${aid}`, statement, 'warning', [['Staff member', `<@${i.user.id}>`, true], ['Infraction', `#${f.id} ${f.type}`, true], ['Original reason', f.reason]])],
            components: [row(button(`appeal:accept:${aid}`, 'Accept', 'success'), button(`appeal:deny:${aid}`, 'Deny', 'danger'))],
          });
        } catch (e) {
          db.run('DELETE FROM appeals WHERE id=?', aid);
          throw e;
        }
        await audit(i.guild, 'appeals', i.user.id, 'Appeal submitted', `Appeal #${aid} for infraction #${f.id}`);
        return i.editReply(`Appeal #${aid} submitted.`);
      }
      const { assertAccess } = require('../services/permissions');
      assertAccess(i, 'infract revoke', 'management', 'management');
      const a = db.get("SELECT * FROM appeals WHERE id=? AND guild_id=? AND status='pending'", id, i.guildId);
      if (!a) throw new UserError('This appeal has already been decided.');
      if (a.user_id === i.user.id) throw new UserError('You cannot decide your own appeal.');
      const status = type === 'accept' ? 'accepted' : 'denied';
      db.run('UPDATE appeals SET status=?, decided_by=?, decided_at=? WHERE id=?', status, i.user.id, Date.now(), a.id);
      if (type === 'accept') db.run('UPDATE infractions SET revoked_by=?, revoked_at=?, revoke_reason=? WHERE id=? AND revoked_at IS NULL', i.user.id, Date.now(), `Appeal #${a.id} accepted`, a.infraction_id);
      await i.update({ embeds: [embed(`Appeal #${a.id} ${status}`, a.statement, type === 'accept' ? 'success' : 'danger', [['Staff member', `<@${a.user_id}>`, true], ['Decided by', `<@${i.user.id}>`, true]])], components: [] });
      await dm(i.client, a.user_id, { embeds: [embed(`Your appeal #${a.id} was ${status}`)] });
      await audit(i.guild, 'appeals', i.user.id, `Appeal ${status}`, `Appeal #${a.id}`);
    },
  },
};

module.exports = [ban, appeal];
