const { SlashCommandBuilder } = require('discord.js');
const db = require('../database');
const gw = require('../services/giveaways');
const { audit } = require('../services/logs');
const { embed, reply, stamp, UserError, EPHEMERAL } = require('../utils/ui');

const parseDuration = (s) => {
  const m = /^(\d+)\s*([mhd])$/i.exec(s.trim());
  if (!m) return null;
  const ms = Number(m[1]) * { m: 60000, h: 3600000, d: 86400000 }[m[2].toLowerCase()];
  return ms >= 60000 && ms <= 60 * 86400000 ? ms : null;
};
const id = (o) => o.setName('id').setDescription('Giveaway ID').setRequired(true).setAutocomplete(true);

module.exports = {
  data: new SlashCommandBuilder().setName('giveaway').setDescription('Giveaways')
    .addSubcommand((s) => s.setName('create').setDescription('Start a giveaway')
      .addStringOption((o) => o.setName('prize').setDescription('Prize').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('duration').setDescription('10m, 2h or 3d').setRequired(true))
      .addIntegerOption((o) => o.setName('winners').setDescription('Winner count').setRequired(true).setMinValue(1).setMaxValue(20))
      .addRoleOption((o) => o.setName('required_role').setDescription('Role required to enter'))
      .addIntegerOption((o) => o.setName('min_account_days').setDescription('Minimum account age').setMinValue(0))
      .addIntegerOption((o) => o.setName('min_member_days').setDescription('Minimum days in server').setMinValue(0)))
    .addSubcommand((s) => s.setName('end').setDescription('End now').addIntegerOption(id))
    .addSubcommand((s) => s.setName('reroll').setDescription('Reroll').addIntegerOption(id)
      .addIntegerOption((o) => o.setName('winners').setDescription('How many').setMinValue(1).setMaxValue(20))),
  level: 'administration',
  autocomplete(i) {
    const status = i.options.getSubcommand() === 'end' ? 'active' : 'ended';
    const typed = String(i.options.getFocused()).toLowerCase();
    const list = db.all('SELECT id,prize FROM giveaways WHERE guild_id=? AND status=? ORDER BY id DESC LIMIT 100', i.guildId, status)
      .filter((g) => `${g.id} ${g.prize}`.toLowerCase().includes(typed)).slice(0, 25);
    return i.respond(list.map((g) => ({ name: `#${g.id} ${g.prize}`.slice(0, 100), value: g.id })));
  },
  async execute(i) {
    const sub = i.options.getSubcommand();
    await i.deferReply({ flags: EPHEMERAL });
    if (sub === 'create') {
      const ms = parseDuration(i.options.getString('duration'));
      if (!ms) throw new UserError('Use a duration from 1m to 60d, such as 30m, 2h or 3d.');
      const res = db.run(`INSERT INTO giveaways (guild_id,channel_id,host_id,prize,winner_count,required_role,min_account_days,min_member_days,ends_at,status) VALUES (?,?,?,?,?,?,?,?,?,'starting')`,
        i.guildId, i.channelId, i.user.id, i.options.getString('prize'), i.options.getInteger('winners'), i.options.getRole('required_role')?.id || null,
        i.options.getInteger('min_account_days') || 0, i.options.getInteger('min_member_days') || 0, Date.now() + ms);
      const giveawayId = Number(res.lastInsertRowid);
      let msg;
      try { msg = await i.channel.send(gw.view({ ...gw.fetch(giveawayId, i.guildId), status: 'active' })); } catch (e) {
        db.run('DELETE FROM giveaways WHERE id=?', giveawayId);
        throw e;
      }
      db.run("UPDATE giveaways SET message_id=?, status='active' WHERE id=?", msg.id, giveawayId);
      await audit(i.guild, 'giveaways', i.user.id, 'Giveaway created', `#${giveawayId}, ends ${stamp(Date.now() + ms)}`);
      return i.editReply(`Giveaway #${giveawayId} started: ${msg.url}`);
    }
    const winners = sub === 'end'
      ? await gw.end(i.guild, i.options.getInteger('id'), i.user.id)
      : await gw.reroll(i.guild, i.options.getInteger('id'), i.options.getInteger('winners') || 1, i.user.id);
    return i.editReply({ embeds: [embed(sub === 'end' ? 'Giveaway ended' : 'Giveaway rerolled', winners.map((w) => `<@${w}>`).join(', ') || 'No valid entries.', 'success')] });
  },
  components: {
    async gw(i, [, giveawayId]) {
      const g = gw.fetch(giveawayId, i.guildId);
      gw.enter(g, i.member);
      await reply(i, 'Entry recorded', `You are entered for **${g.prize}**.`, 'success');
      await i.message.edit(gw.view(g)).catch(() => {});
    },
  },
};
