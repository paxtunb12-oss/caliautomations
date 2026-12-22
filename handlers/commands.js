const fs = require('node:fs');
const path = require('node:path');

function load() {
  const commands = new Map();
  const components = new Map();
  const dir = path.join(__dirname, '..', 'commands');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    for (const cmd of [].concat(require(path.join(dir, file)))) {
      commands.set(cmd.data.name, cmd);
      for (const [prefix, fn] of Object.entries(cmd.components || {})) components.set(String(prefix), fn);
    }
  }
  const keys = new Set();
  for (const cmd of commands.values()) {
    const json = cmd.data.toJSON();
    const subs = (json.options || []).filter((o) => o.type === 1);
    if (!subs.length) keys.add(json.name);
    for (const s of subs) keys.add(cmd.key ? cmd.key(s.name) : `${json.name} ${s.name}`);
  }
  return { commands, components, keys: [...keys].sort() };
}

const json = () => [...load().commands.values()].map((c) => ({ ...c.data.toJSON(), contexts: [0] }));

module.exports = { load, json };
