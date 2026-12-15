const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const { stripCodes } = require('./co-clients');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' };
  const { passcode } = JSON.parse(event.body || '{}');
  if (!passcode) return { statusCode: 400, body: JSON.stringify({ error: 'Passcode required' }) };

  const code = passcode.toUpperCase().trim();

  // Primary: look up by client passcode — returns full profile
  const { data: client } = await supabase
    .from('clients')
    .select('*')
    .eq('passcode', code)
    .maybeSingle();

  if (client) {
    const asCoClient = JSON.stringify([{ email: client.email.toLowerCase() }]);
    const [invoicesResult, estimatesResult, coClientInvoicesResult, coClientEstimatesResult] = await Promise.all([
      supabase.from('invoices').select('*').eq('client_email', client.email).order('created_at', { ascending: false }),
      supabase.from('estimates').select('*').eq('client_email', client.email).order('created_at', { ascending: false }),
      supabase.from('invoices').select('*').filter('co_clients', 'cs', asCoClient).order('created_at', { ascending: false }),
      supabase.from('estimates').select('*').filter('co_clients', 'cs', asCoClient).order('created_at', { ascending: false }),
    ]);
    // Before the estimates migration runs, the co_clients column doesn't exist; just skip shared estimates.
    if (coClientEstimatesResult.error) console.error('Co-client estimates lookup failed:', coClientEstimatesResult.error.message);

    // Merge primary + co-client invoices, deduplicated, sorted newest first
    const primaryIds = new Set((invoicesResult.data || []).map(i => i.id));
    const allInvoices = [
      ...(invoicesResult.data || []),
      ...(coClientInvoicesResult.data || []).filter(i => !primaryIds.has(i.id)),
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    // Merge primary + co-client estimates the same way
    const primaryEstIds = new Set((estimatesResult.data || []).map(e => e.id));
    const estimates = [
      ...(estimatesResult.data || []),
      ...(coClientEstimatesResult.data || []).filter(e => !primaryEstIds.has(e.id)),
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    let estimatesWithMessages = estimates;
    if (estimates.length > 0) {
      const { data: allMessages } = await supabase
        .from('estimate_messages')
        .select('*')
        .in('estimate_id', estimates.map(e => e.id))
        .order('created_at');
      estimatesWithMessages = estimates.map(est => ({
        ...est,
        messages: (allMessages || []).filter(m => m.estimate_id === est.id),
      }));
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      // Access codes are stripped so a co-client can't see (and log in with) anyone else's code
      body: JSON.stringify({ mode: 'profile', client, invoices: allInvoices.map(stripCodes), estimates: estimatesWithMessages.map(stripCodes) }),
    };
  }

  // Fallback: old per-invoice passcode (for invoices created before this update)
  const { data: invoice, error } = await supabase
    .from('invoices')
    .select('*')
    .eq('passcode', code)
    .maybeSingle();

  if (error || !invoice) {
    return { statusCode: 404, body: JSON.stringify({ error: 'Code not found. Check your access code and try again.' }) };
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'invoice', ...invoice }),
  };
};
