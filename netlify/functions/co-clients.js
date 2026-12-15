// Shared helpers for estimates/invoices billed to more than one client.
// Co-clients are stored on the record as [{ name, email }]. Each person's access code
// lives only in the clients table, so one client can never see another's code.

function generatePasscode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

const norm = (email) => String(email || '').toLowerCase().trim();

// Find or create a client record (with a permanent access code) for each co-client.
// Skips blanks, duplicates, and the primary client. Returns [{ name, email, passcode }].
async function resolveCoClients(supabase, coClients, primaryEmail) {
  const seen = new Set([norm(primaryEmail)]);
  const resolved = [];
  for (const cc of Array.isArray(coClients) ? coClients : []) {
    const email = norm(cc && cc.email);
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);

    const { data: row } = await supabase.from('clients').select('id, name, passcode').eq('email', email).maybeSingle();
    let passcode = row && row.passcode;
    if (!passcode) {
      passcode = generatePasscode();
      if (row) await supabase.from('clients').update({ passcode }).eq('id', row.id);
      else await supabase.from('clients').insert({ name: (cc.name || '').trim() || email, email, passcode });
    }
    resolved.push({ name: (cc.name || '').trim() || (row && row.name) || '', email, passcode });
  }
  return resolved;
}

// What gets saved on the record: names and emails only, never access codes.
const forStorage = (resolved) => resolved.map(({ name, email }) => ({ name, email }));

// Everyone on a record: primary first, then co-clients. Looks up each person's access code.
async function recipientsWithCodes(supabase, record) {
  const people = [{ name: record.client_name, email: norm(record.client_email) }]
    .concat((record.co_clients || []).map((cc) => ({ name: cc.name || cc.email, email: norm(cc.email) })))
    .filter((p, i, all) => p.email && all.findIndex((q) => q.email === p.email) === i);
  const { data: rows } = await supabase.from('clients').select('email, passcode').in('email', people.map((p) => p.email));
  return people.map((p) => ({ ...p, passcode: ((rows || []).find((r) => norm(r.email) === p.email) || {}).passcode || '' }));
}

// Is this email the primary client or a co-client on the record?
function isOnRecord(record, email) {
  const e = norm(email);
  if (!e) return false;
  return norm(record.client_email) === e || (record.co_clients || []).some((cc) => norm(cc.email) === e);
}

// Remove access codes before a record is sent to a client's browser.
function stripCodes(record) {
  const { passcode, ...rest } = record;
  if (Array.isArray(rest.co_clients)) rest.co_clients = rest.co_clients.map(({ name, email }) => ({ name, email }));
  return rest;
}

module.exports = { generatePasscode, resolveCoClients, forStorage, recipientsWithCodes, isOnRecord, stripCodes };
