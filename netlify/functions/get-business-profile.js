const { createClient } = require('@supabase/supabase-js');
const { isManager } = require('./auth');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const PUBLIC_FIELDS = ['id', 'name', 'tagline', 'email', 'phone', 'address', 'city', 'state', 'zip'];

exports.handler = async (event) => {
  const { data, error } = await supabase.from('business_profile').select('*').eq('id', 1).single();
  if (error) return { statusCode: 502, body: JSON.stringify({ error: error.message }) };

  let body;
  if (isManager(event)) {
    body = { ...data, gcal_refresh_token: data.gcal_refresh_token ? 'connected' : null };
  } else {
    body = Object.fromEntries(PUBLIC_FIELDS.filter((k) => k in data).map((k) => [k, data[k]]));
  }
  return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
};
