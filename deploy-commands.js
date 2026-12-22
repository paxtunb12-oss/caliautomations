const config = require('./config');
const register = require('./handlers/register');

config.validate();
register().then((n) => console.log(`Registered ${n} commands`)).catch((e) => { console.error(e); process.exit(1); });
