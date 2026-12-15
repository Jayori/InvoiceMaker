const { pinMatches, issueToken } = require('./auth');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' };
  let pin;
  try { ({ pin } = JSON.parse(event.body || '{}')); } catch { pin = null; }
  if (pinMatches(pin)) {
    const token = issueToken();
    if (token) return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: true, token }) };
  }
  await new Promise((r) => setTimeout(r, 1000)); // slows down guessing
  return { statusCode: 401, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false }) };
};
