const db = require('./db');

// ponytail: plain (unsigned) cookie identity, no password. Good enough for a
// single-user demo; real deployment needs real auth (or AA consent, which
// doubles as identity assurance once Phase 2 lands — see src/aa/connector.js).
function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  }
  return out;
}

function setWorkerCookie(res, workerId) {
  const maxAge = 60 * 60 * 24 * 365;
  res.setHeader('Set-Cookie', `workerId=${encodeURIComponent(workerId)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax`);
}

function requireWorker(req, res, next) {
  const workerId = parseCookies(req).workerId;
  const worker = workerId ? db.getWorker(workerId) : null;
  if (!worker) return res.redirect('/profile/new');
  req.worker = worker;
  next();
}

module.exports = { parseCookies, setWorkerCookie, requireWorker };
