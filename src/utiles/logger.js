function nowIso() {
  return new Date().toISOString();
}

function log(level, message, extra) {
  const base = `[${nowIso()}] [${level}] ${message}`;
  if (extra !== undefined) {
    console.log(base, extra);
    return;
  }
  console.log(base);
}

module.exports = {
  info: (m, e) => log('INFO', m, e),
  warn: (m, e) => log('WARN', m, e),
  error: (m, e) => log('ERROR', m, e),
  debug: (m, e) => {
    if (process.env.VERBOSE === '1') {
      log('DEBUG', m, e);
    }
  }
};
