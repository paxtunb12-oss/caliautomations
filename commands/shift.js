const { SlashCommandBuilder } = require('discord.js');
const db = require('../database');
const shifts = require('../services/shifts');
const { assertAccess } = require('../services/permissions');
const { audit } = require('../services/logs');
const { setRole } = require('../services/ra');
const { embed, button, row, reply, stamp, duration, UserError, EPHEMERAL } = require('../utils/ui');

const panel = () => ({
  embeds: [embed('Staff Shift Panel', 'Use the buttons below to manage your shift. Break time does not count toward your total.')],
  components: [row(button('shift:start', 'Start Shift', 'success'), button('shift:break', 'Break'), button('shift:end', 'End Shift', 'danger'))],
});

async function act(i, action) {
  assertAccess(i, `shift ${action}`, 'staff');
  await i.deferReply({ flags: EPHEMERAL });
  const g = i.guildId;
  const u = i.user.id;
  let title;
  let text;
  if (action === 'start') {
    const { onRa } = shifts.start(g, u);
    await setRole(i.guild, u, 'role_onduty', true);
    title = 'Shift started';
    text = onRa ? 'Note: you are currently on Reduced Activity.' : 'Your time is now being tracked.';
  } else if (action === 'break') {
    const r = shifts.toggleBreak(g, u);
    title = r.onBreak ? 'Break started' : 'Break ended';
    text = `Total completed break time: ${duration(r.breakMs)}`;
  } else {
    const r = shifts.end(g, u);
    await setRole(i.guild, u, 'role_onduty', false);
    title = 'Shift ended';
    text = `Worked: ${duration(r.total)}\nBreaks: ${duration(r.breakMs)}`;
  }
  await audit(i.guild, 'shifts', u, title, text);
  return i.editReply({ embeds: [embed(title, text, 'success')] });
}

module.exports = {
  data: new SlashCommandBuilder().setName('shift').setDescription('Staff shifts')
    .addSubcommand((s) => s.setName('active').setDescription('Who is on shift'))
    .addSubcommand((s) => s.setName('break').setDescription('Start or end your break'))
    .addSubcommand((s) => s.setName('end').setDescription('End your shift'))
    .addSubcommand((s) => s.setName('leaderboard').setDescription('Leaderboard')
      .addStringOption((o) => o.setName('period').setDescription('Period').addChoices(...['weekly', 'monthly', 'all-time'].map((p) => ({ name: p, value: p })))))
    .addSubcommand((s) => s.setName('panel').setDescription('Deploy the shift panel')),
  level: { active: 'staff', break: 'staff', end: 'staff', leaderboard: 'staff', panel: 'management' },
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'break' || sub === 'end') return act(i, sub);
    if (sub === 'active') {
      const text = shifts.active(i.guildId).map((s) => `<@${s.user_id}> · ${s.break_started ? 'On break' : 'On duty'} · ${duration(shifts.worked(s))} · since ${stamp(s.started_at, 't')}`).join('\n');
      return reply(i, 'Active staff', text || 'Nobody is on shift.');
    }
    if (sub === 'leaderboard') {
      const period = i.options.getString('period') || 'weekly';
      const text = shifts.leaderboard(i.guildId, period).map((r, n) => `**${n + 1}.** <@${r.user_id}> · ${duration(r.total)} (${r.count} shifts)`).join('\n');
      return i.reply({ embeds: [embed(`Shift leaderboard · ${period}`, text || 'No completed shifts yet.')] });
    }
    await i.deferReply({ flags: EPHEMERAL });
    const msg = await i.channel.send(panel());
    db.run('INSERT OR REPLACE INTO panels VALUES (?,?,?,?,?)', msg.id, i.guildId, i.channelId, 'shift', Date.now());
    return i.editReply(`Panel posted: ${msg.url}`);
  },
  components: {
    async shift(i, [action]) {
      if (!['start', 'break', 'end'].includes(action)) throw new UserError('Unknown action.');
      return act(i, action);
    },
  },
};
