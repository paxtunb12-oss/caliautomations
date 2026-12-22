const { SlashCommandBuilder } = require('discord.js');
const db = require('../database');
const { assertAccess } = require('../services/permissions');
const { audit, sendTo, dm } = require('../services/logs');
const { finish, setRole } = require('../services/ra');
const { embed, button, row, modal, stamp, UserError, EPHEMERAL } = require('../utils/ui');

const request = {
  data: new SlashCommandBuilder().setName('ra').setDescription('Request Reduced Activity'),
  level: 'staff',
  execute: (i) => i.showModal(modal('ra:submit', 'Reduced Activity request', [
    { id: 'days', label: 'Duration in days (1-90)', max: 2 },
    { id: 'reason', label: 'Reason', long: true },
  ])),
  components: {
    async ra(i, [action, id]) {
      if (action === 'submit') {
        assertAccess(i, 'ra', 'staff');
        const days = Number(i.fields.getTextInputValue('days'));
        if (!Number.isInteger(days) || days < 1 || days > 90) throw new UserError('Duration must be a whole number from 1 to 90.');
        if (db.get("SELECT 1 FROM ra_requests WHERE guild_id=? AND user_id=? AND status IN ('pending','active')", i.guildId, i.user.id)) throw new UserError('You already have a pending or active request.');
        const why = i.fields.getTextInputValue('reason');
        await i.deferReply({ flags: EPHEMERAL });
        db.ensureStaff(i.guildId, i.user.id);
        const rid = Number(db.run('INSERT INTO ra_requests (guild_id,user_id,reason,days,created_at) VALUES (?,?,?,?,?)', i.guildId, i.user.id, why, days, Date.now()).lastInsertRowid);
        try {
          await sendTo(i.guild, 'channel_ra', {
            embeds: [embed(`RA request #${rid}`, why, 'warning', [['Staff member', `<@${i.user.id}>`, true], ['Duration', `${days} day(s)`, true]])],
            components: [row(button(`ra:approve:${rid}`, 'Approve', 'success'), button(`ra:deny:${rid}`, 'Deny', 'danger'))],
          });
        } catch (e) {
          db.run('DELETE FROM ra_requests WHERE id=?', rid);
          throw e;
        }
        await audit(i.guild, 'ra', i.user.id, 'RA requested', `#${rid}, ${days} day(s)`);
        return i.editReply(`Request #${rid} sent to management.`);
      }
      assertAccess(i, 'ra-admin', 'management', 'management');
      const r = db.get("SELECT * FROM ra_requests WHERE id=? AND guild_id=? AND status='pending'", id, i.guildId);
      if (!r) throw new UserError('This request has already been handled.');
      if (r.user_id === i.user.id) throw new UserError('You cannot review your own request.');
      const approved = action === 'approve';
      const ends = approved ? Date.now() + r.days * 86400000 : null;
      db.run('UPDATE ra_requests SET status=?, decided_by=?, ends_at=? WHERE id=?', approved ? 'active' : 'denied', i.user.id, ends, r.id);
      await i.deferUpdate();
      if (approved) {
        db.run("UPDATE staff_members SET status='reduced' WHERE guild_id=? AND user_id=?", i.guildId, r.user_id);
        await setRole(i.guild, r.user_id, 'role_ra', true);
      }
      const summary = approved ? `Approved until ${stamp(ends)}` : 'Denied';
      await i.editReply({ embeds: [embed(`RA request #${r.id}`, `<@${r.user_id}>: ${summary} by <@${i.user.id}>`, approved ? 'success' : 'danger')], components: [] });
      await dm(i.client, r.user_id, { embeds: [embed(`RA request #${r.id}`, summary)] });
      await audit(i.guild, 'ra', i.user.id, `RA ${approved ? 'approved' : 'denied'}`, `#${r.id} for <@${r.user_id}>`);
    },
  },
};

const admin = {
  data: new SlashCommandBuilder().setName('ra-admin').setDescription('Force-end Reduced Activity')
    .addUserOption((o) => o.setName('staff').setDescription('Staff member').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(400)),
  level: 'management',
  floor: 'management',
  async execute(i) {
    const user = i.options.getUser('staff');
    const r = db.get("SELECT * FROM ra_requests WHERE guild_id=? AND user_id=? AND status='active'", i.guildId, user.id);
    if (!r) throw new UserError('That member is not on Reduced Activity.');
    await i.deferReply({ flags: EPHEMERAL });
    await finish(i.guild, r, i.user.id, i.options.getString('reason'));
    await i.editReply({ embeds: [embed('Reduced Activity ended', `<@${user.id}>`, 'success')] });
  },
};

module.exports = [request, admin];
