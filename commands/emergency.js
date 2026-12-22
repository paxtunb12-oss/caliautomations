const { SlashCommandBuilder, StringSelectMenuBuilder } = require('discord.js');
const db = require('../database');
const erlc = require('../integrations/erlc');
const { assertAccess } = require('../services/permissions');
const { audit, sendTo, dm } = require('../services/logs');
const { embed, button, row, modal, reply, stamp, cut, UserError, EPHEMERAL } = require('../utils/ui');

const PAGE = 8;
const action = (g, c) => db.get('SELECT * FROM call_actions WHERE guild_id=? AND call_number=? AND started_at=?', g, c.CallNumber, c.StartedAt);

async function callsView(guildId, page = 0) {
  const data = await erlc.getServer(guildId, ['EmergencyCalls', 'Players']);
  const names = new Map((data.Players || []).map((p) => { const [name, id] = String(p.Player).split(':'); return [id, name]; }));
  const calls = (data.EmergencyCalls || []).sort((a, b) => b.StartedAt - a.StartedAt);
  const pages = Math.max(1, Math.ceil(calls.length / PAGE));
  page = Math.min(Math.max(page, 0), pages - 1);
  const shown = calls.slice(page * PAGE, (page + 1) * PAGE);
  const fields = shown.map((c) => {
    const a = action(guildId, c);
    const caller = names.get(String(c.Caller)) || `[${c.Caller}](https://www.roblox.com/users/${c.Caller}/profile)`;
    const location = c.PositionDescriptor || (c.Position ? `X ${Math.round(c.Position[0])}, Z ${Math.round(c.Position[1])}` : 'Unknown');
    return [`Call #${c.CallNumber} · ${c.Team}`,
      `${cut(c.Description, 400)}\n**Caller:** ${caller}\n**Location:** ${location}\n**Time:** ${c.StartedAt ? stamp(c.StartedAt * 1000, 'R') : 'Unknown'}\n**Dispatch:** ${a ? `${a.status} by <@${a.user_id}>` : 'Unassigned'}`];
  });
  const components = [row(
    button(`911:page:${page - 1}`, 'Previous').setDisabled(page === 0),
    button(`911:refresh:${page}`, 'Refresh', 'primary'),
    button(`911:next:${page + 1}`, 'Next').setDisabled(page >= pages - 1),
  )];
  if (shown.length) {
    components.push(row(new StringSelectMenuBuilder().setCustomId(`911:manage:${page}`).setPlaceholder('Claim or close a call')
      .addOptions(shown.flatMap((c) => ['Claimed', 'Closed'].map((s) => ({
        label: `${s === 'Claimed' ? 'Claim' : 'Close'} call #${c.CallNumber}`, value: `${s}|${c.CallNumber}|${c.StartedAt}`,
      }))))));
  }
  return { embeds: [embed('Live 911 Calls', calls.length ? `Page ${page + 1} of ${pages} · ${calls.length} call(s)` : 'There are no active emergency calls.', 'primary', fields)], components };
}

const panel = () => ({
  embeds: [embed('911 Emergency Services', 'Submit an emergency report, or view live calls if you are emergency personnel.')],
  components: [row(button('911:view', 'View Live Calls', 'primary'), button('911:report', 'File Report', 'danger'), button('911:reports', 'Review Reports'))],
});

const reportModal = () => modal('911:submit', 'Emergency Report', [
  { id: 'incident', label: 'Incident type', max: 100 },
  { id: 'location', label: 'Location / postal', max: 100 },
  { id: 'description', label: 'What happened?', long: true },
  { id: 'involved', label: 'People or vehicles involved', long: true, required: false },
]);

const reportEmbed = (r) => embed(`Emergency Report #${r.id}`, r.description, r.status === 'resolved' ? 'success' : 'danger', [
  ['Incident', r.incident, true], ['Location', r.location, true], ['Involved', r.involved || 'None listed'],
  ['Reporter', `<@${r.user_id}>`, true], ['Status', r.status + (r.handled_by ? ` (<@${r.handled_by}>)` : ''), true],
]);
const reportButtons = (id) => [row(button(`911:rep:claimed:${id}`, 'Claim', 'primary'), button(`911:rep:resolved:${id}`, 'Resolve', 'success'))];

function build(name, withReport) {
  const data = new SlashCommandBuilder().setName(name).setDescription('911 emergency services')
    .addSubcommand((s) => s.setName('calls').setDescription('View live ER:LC 911 calls'))
    .addSubcommand((s) => s.setName('panel').setDescription('Deploy the 911 panel'));
  if (withReport) data.addSubcommand((s) => s.setName('report').setDescription('File an emergency report'));
  return {
    data,
    // Aliases share permission keys with /911
    key: (sub) => `911 ${sub}`,
    level: { calls: 'staff', panel: 'management', report: 'everyone' },
    cooldown: 5,
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'report') return i.showModal(reportModal());
      if (sub === 'calls') {
        await i.deferReply({ flags: EPHEMERAL });
        return i.editReply(await callsView(i.guildId));
      }
      await i.deferReply({ flags: EPHEMERAL });
      const msg = await i.channel.send(panel());
      db.run('INSERT OR REPLACE INTO panels VALUES (?,?,?,?,?)', msg.id, i.guildId, i.channelId, '911', Date.now());
      return i.editReply({ embeds: [embed('Panel deployed', msg.url, 'success')] });
    },
  };
}

const main = build('911', true);

main.components = {
  async 911(i, [type, a, b]) {
    if (type === 'report') return i.showModal(reportModal());
    if (type === 'submit') {
      const f = (id) => i.fields.getTextInputValue(id);
      await i.deferReply({ flags: EPHEMERAL });
      const res = db.run('INSERT INTO reports (guild_id,user_id,incident,location,description,involved,created_at) VALUES (?,?,?,?,?,?,?)',
        i.guildId, i.user.id, f('incident'), f('location'), f('description'), f('involved'), Date.now());
      const r = db.get('SELECT * FROM reports WHERE id=?', res.lastInsertRowid);
      await audit(i.guild, 'emergency', i.user.id, 'Emergency report filed', `Report #${r.id}: ${r.incident}`);
      let note = 'Staff have been notified.';
      try { await sendTo(i.guild, 'channel_reports', { embeds: [reportEmbed(r)], components: reportButtons(r.id) }); } catch (e) {
        if (!(e instanceof UserError)) throw e;
        note = 'It is saved, but no reports channel is configured yet.';
      }
      return i.editReply({ embeds: [embed(`Report #${r.id} submitted`, note, 'success')] });
    }
    if (type === 'reports') {
      assertAccess(i, '911 calls', 'staff');
      const list = db.all("SELECT * FROM reports WHERE guild_id=? AND status!='resolved' ORDER BY id DESC LIMIT 10", i.guildId);
      return reply(i, 'Open reports', list.map((r) => `**#${r.id}** ${r.incident} at ${r.location} · ${r.status}\n${cut(r.description, 200)}`).join('\n\n') || 'None.');
    }
    assertAccess(i, '911 calls', 'staff');
    if (type === 'rep') {
      const r = db.get('SELECT * FROM reports WHERE id=? AND guild_id=?', b, i.guildId);
      if (!r || r.status === 'resolved') throw new UserError('That report is already resolved.');
      db.run('UPDATE reports SET status=?, handled_by=? WHERE id=?', a, i.user.id, r.id);
      await i.update({ embeds: [reportEmbed({ ...r, status: a, handled_by: i.user.id })], components: a === 'resolved' ? [] : reportButtons(r.id) });
      await audit(i.guild, 'emergency', i.user.id, `Report ${a}`, `Report #${r.id}`);
      await dm(i.client, r.user_id, { embeds: [embed(`Your report #${r.id} was ${a}`)] });
      return;
    }
    if (type === 'view') await i.deferReply({ flags: EPHEMERAL });
    else await i.deferUpdate();
    if (type === 'manage') {
      const [status, number, started] = i.values[0].split('|');
      db.run(`INSERT INTO call_actions VALUES (?,?,?,?,?,?) ON CONFLICT (guild_id,call_number,started_at)
        DO UPDATE SET status=excluded.status, user_id=excluded.user_id, updated_at=excluded.updated_at`,
      i.guildId, Number(number), Number(started), status, i.user.id, Date.now());
      await audit(i.guild, 'emergency', i.user.id, `911 call ${status.toLowerCase()}`, `Call #${number}`);
    }
    return i.editReply(await callsView(i.guildId, Number(a) || 0));
  },
};

module.exports = [main, build('call911', false)];
