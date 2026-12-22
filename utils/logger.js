const fs = require('node:fs');

function write(level, args) {
  const text = args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  const line = `${new Date().toISOString()} [${level}] ${text}`;
  console[level === 'ERROR' ? 'error' : 'log'](line);
  if (level === 'ERROR') {
    try { fs.mkdirSync('logs', { recursive: true }); fs.appendFileSync('logs/error.log', `${line}\n`); } catch { /* console already has it */ }
  }
}

module.exports = { info: (...a) => write('INFO', a), error: (...a) => write('ERROR', a) };
