const crypto = require('node:crypto');

// A minimal in-memory stand-in for the Supabase JS client, scoped to exactly
// the query shapes src/db.js uses (select/insert/update + eq/gte/lte/order +
// single/maybeSingle). This tests our own query logic (filters, defaults,
// error propagation) in isolation from the network — RLS itself is verified
// separately via live SQL role-simulation, not here.
function createFakeSupabase(seedTables = {}) {
  const tables = {};
  for (const [name, rows] of Object.entries(seedTables)) tables[name] = rows.map((r) => ({ ...r }));

  function from(tableName) {
    if (!tables[tableName]) tables[tableName] = [];
    const rows = tables[tableName];
    const filters = [];
    let orderSpec = null;
    let pendingInsert = null;
    let pendingUpdate = null;

    async function resolve(mode) {
      if (pendingInsert) {
        const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...pendingInsert };
        rows.push(row);
        return { data: mode === 'single' ? row : [row], error: null };
      }
      if (pendingUpdate) {
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        matched.forEach((r) => Object.assign(r, pendingUpdate));
        return { data: mode === 'single' ? matched[0] || null : matched, error: null };
      }
      let result = rows.filter((r) => filters.every((f) => f(r)));
      if (orderSpec) {
        const dir = orderSpec.ascending ? 1 : -1;
        result = [...result].sort((a, b) => (a[orderSpec.col] > b[orderSpec.col] ? dir : a[orderSpec.col] < b[orderSpec.col] ? -dir : 0));
      }
      if (mode === 'single') return { data: result[0] || null, error: null };
      if (mode === 'maybeSingle') return { data: result[0] || null, error: null };
      return { data: result, error: null };
    }

    const builder = {
      select: () => builder,
      eq: (col, val) => { filters.push((r) => r[col] === val); return builder; },
      gte: (col, val) => { filters.push((r) => r[col] >= val); return builder; },
      lte: (col, val) => { filters.push((r) => r[col] <= val); return builder; },
      order: (col, { ascending = true } = {}) => { orderSpec = { col, ascending }; return builder; },
      insert: (obj) => { pendingInsert = { ...obj }; return builder; },
      update: (obj) => { pendingUpdate = { ...obj }; return builder; },
      single: () => resolve('single'),
      maybeSingle: () => resolve('maybeSingle'),
      then: (onFulfilled, onRejected) => resolve('list').then(onFulfilled, onRejected),
    };
    return builder;
  }

  return { from, _tables: tables };
}

module.exports = { createFakeSupabase };
