const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const config = require('../config');

const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s || '—'; };
const stamp = (ms, style = 'f') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const duration = (ms) => {
  const m = Math.floor(Math.max(0, ms) / 60000);
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};

function embed(title, description, color = 'primary', fields = []) {
  const e = new EmbedBuilder()
    .setColor(config.colors[color])
    .setTitle(cut(title, 256))
    .setFooter({ text: config.name })
    .setTimestamp();
  if (description) e.setDescription(cut(description, 4000));
  if (fields.length) {
    e.addFields(fields.slice(0, 25).map(([name, value, inline]) => ({ name: cut(name, 256), value: cut(value, 1024), inline: !!inline })));
  }
  return e;
}

const STYLES = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
const button = (id, label, style = 'secondary') => new ButtonBuilder().setCustomId(id).setLabel(cut(label, 80)).setStyle(STYLES[style]);
const row = (...items) => new ActionRowBuilder().addComponents(...items);

function modal(id, title, inputs) {
  return new ModalBuilder().setCustomId(id).setTitle(cut(title, 45)).addComponents(inputs.map((i) => {
    const t = new TextInputBuilder()
      .setCustomId(i.id)
      .setLabel(cut(i.label, 45))
      .setStyle(i.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(i.required !== false)
      .setMaxLength(i.max || (i.long ? 1000 : 200));
    if (i.value) t.setValue(i.value);
    return row(t);
  }));
}

/** Ephemeral reply that works whether or not the interaction was already acknowledged. */
function reply(interaction, title, description, color = 'primary') {
  const payload = { embeds: [embed(title, description, color)], flags: MessageFlags.Ephemeral };
  return interaction.deferred || interaction.replied ? interaction.followUp(payload) : interaction.reply(payload);
}

/** An error whose message is safe to show to the user. */
class UserError extends Error {}

module.exports = { cut, stamp, duration, embed, button, row, modal, reply, UserError, EPHEMERAL: MessageFlags.Ephemeral };
