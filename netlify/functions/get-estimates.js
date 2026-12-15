const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const { attachCodes } = require('./co-clients');

exports.handler = async (event) => {
  const status = event.queryStringParameters?.status || '';
  let query = supabase.from('estimates').select('*').order('created_at', { ascending: false });
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) return { statusCode: 502, body: JSON.stringify({ error: error.message }) };
  return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await attachCodes(supabase, data || [])) };
};

// Manager-only: requires the dashboard sign-in token (see auth.js)
exports.handler = require('./auth').protect(exports.handler);
