const { createSupabaseClient } = require('./supabaseClient');

const ACCESS_COOKIE = 'sb_access_token';
const REFRESH_COOKIE = 'sb_refresh_token';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days; bounded in practice by refresh token validity

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    // A malformed %-sequence in any cookie would otherwise throw and 500
    // every page for that visitor until they clear cookies.
    try {
      out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
    } catch { /* skip undecodable cookie */ }
  }
  return out;
}

function cookieFlags() {
  return process.env.NODE_ENV === 'production' ? '; Secure' : '';
}

function setSessionCookies(res, session) {
  const flags = cookieFlags();
  res.setHeader('Set-Cookie', [
    `${ACCESS_COOKIE}=${encodeURIComponent(session.access_token)}; HttpOnly; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${flags}`,
    `${REFRESH_COOKIE}=${encodeURIComponent(session.refresh_token)}; HttpOnly; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${flags}`,
  ]);
}

function clearSessionCookies(res) {
  res.setHeader('Set-Cookie', [
    `${ACCESS_COOKIE}=; HttpOnly; Path=/; Max-Age=0`,
    `${REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0`,
  ]);
}

// Resolves the current request's identity. Returns a fresh Supabase client
// (unauthenticated if there's no valid session) and the user, or null.
// setSession() transparently refreshes an expired access token using the
// refresh token, so on a refresh we re-set the cookies with the new pair.
async function getRequestContext(req, res) {
  const supabase = createSupabaseClient();
  const cookies = parseCookies(req);
  const access_token = cookies[ACCESS_COOKIE];
  const refresh_token = cookies[REFRESH_COOKIE];
  if (!access_token || !refresh_token) return { supabase, user: null };

  const { data, error } = await supabase.auth.setSession({ access_token, refresh_token });
  if (error || !data.session) {
    clearSessionCookies(res);
    return { supabase, user: null };
  }
  if (data.session.access_token !== access_token) {
    setSessionCookies(res, data.session);
  }
  return { supabase, user: data.session.user };
}

async function requireAuth(req, res, next) {
  const { supabase, user } = await getRequestContext(req, res);
  if (!user) return res.redirect('/login');
  req.supabase = supabase;
  req.user = user;
  next();
}

async function requireWorker(req, res, next) {
  const { supabase, user } = await getRequestContext(req, res);
  if (!user) return res.redirect('/login');
  const { data: worker } = await supabase.from('workers').select().eq('id', user.id).maybeSingle();
  if (!worker) return res.redirect('/profile/new');
  req.supabase = supabase;
  req.user = user;
  req.worker = worker;
  next();
}

module.exports = {
  parseCookies,
  setSessionCookies,
  clearSessionCookies,
  getRequestContext,
  requireAuth,
  requireWorker,
};
