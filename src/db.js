// Every function takes the caller's request-scoped Supabase client (see
// src/auth.js) so queries run as that user and are RLS-scoped to their own
// rows -- there is no service-role bypass anywhere in this app.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Route params (:id) are user-controlled strings, not guaranteed to be
// well-formed UUIDs -- a malformed value would otherwise reach Postgres as an
// invalid uuid literal and throw a 500 instead of a clean "not found".
function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

async function createWorkerProfile(supabase, { id, name, phone }) {
  const { data, error } = await supabase.from('workers').insert({ id, name, phone }).select().single();
  if (error) throw error;
  return data;
}

async function getWorker(supabase, id) {
  if (!isUuid(id)) return null;
  const { data, error } = await supabase.from('workers').select().eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

async function createEarning(supabase, fields) {
  const { data, error } = await supabase.from('earnings').insert(fields).select().single();
  if (error) throw error;
  return data;
}

async function getEarning(supabase, id) {
  if (!isUuid(id)) return null;
  const { data, error } = await supabase.from('earnings').select().eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

async function setEarningStoredPath(supabase, id, storedPath) {
  const { data, error } = await supabase.from('earnings').update({ stored_path: storedPath }).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

async function updateEarning(supabase, id, fields) {
  const allowed = ['platform', 'amount', 'period_label', 'orders_count', 'payout_date'];
  const patch = {};
  for (const key of allowed) if (key in fields) patch[key] = fields[key];
  const { data, error } = await supabase.from('earnings').update(patch).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

// periodStart/periodEnd filter by upload date (created_at), not by the
// worker's actual pay period — see README "Known limitations".
async function listEarningsForWorker(supabase, workerId, { periodStart, periodEnd } = {}) {
  let query = supabase.from('earnings').select().eq('worker_id', workerId);
  if (periodStart) query = query.gte('created_at', `${periodStart}T00:00:00.000Z`);
  if (periodEnd) query = query.lte('created_at', `${periodEnd}T23:59:59.999Z`);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

async function createReport(supabase, { worker_id, period_start, period_end, canonical_json, hash }) {
  const { data, error } = await supabase
    .from('reports')
    .insert({ worker_id, period_start: period_start || null, period_end: period_end || null, canonical_json, hash })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function getReport(supabase, id) {
  if (!isUuid(id)) return null;
  const { data, error } = await supabase.from('reports').select().eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

module.exports = {
  createWorkerProfile,
  getWorker,
  createEarning,
  getEarning,
  updateEarning,
  setEarningStoredPath,
  listEarningsForWorker,
  createReport,
  getReport,
};
