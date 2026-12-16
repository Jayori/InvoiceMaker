// Manager sign-in for the dashboard/scheduler API.
// verify-pin hands out a signed token (valid 30 days); every manager-only function is
// wrapped with protect(), which rejects requests without a valid token.
// The signing key is derived from MANAGER_PIN + a server secret, so changing the PIN
// signs everyone out. No new environment variable is needed (MANAGER_TOKEN_SECRET is optional).
const crypto = require('crypto');
const { trackEmailFailures } = require('./mailer');

const TTL_MS = 30 * 24 * 60 * 60 * 1000;

function signingKey() {
  const pin = process.env.MANAGER_PIN || '';
  const secret = process.env.MANAGER_TOKEN_SECRET || process.env.SUPABASE_SERVICE_KEY || '';
  if (!pin || !secret) return null;
  return crypto.createHash('sha256').update(`invoicemepro-manager|${secret}|${pin}`).digest();
}

function sign(payload, key) {
  return crypto.createHmac('sha256', key).update(payload).digest('base64url');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function pinMatches(pin) {
  const real = process.env.MANAGER_PIN || '';
  return !!real && typeof pin === 'string' && safeEqual(pin, real);
}

function issueToken() {
  const key = signingKey();
  if (!key) return null;
  const exp = String(Date.now() + TTL_MS);
  return `${exp}.${sign(exp, key)}`;
}

function verifyToken(token) {
  const key = signingKey();
  if (!key || typeof token !== 'string') return false;
  const [exp, sig] = token.split('.');
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  return safeEqual(sig, sign(exp, key));
}

function tokenFrom(event) {
  const h = event.headers || {};
  const bearer = (h.authorization || h.Authorization || '').replace(/^Bearer\s+/i, '');
  return h['x-manager-token'] || h['X-Manager-Token'] || bearer || (event.queryStringParameters || {}).t || '';
}

const isManager = (event) => verifyToken(tokenFrom(event));

// Wrap a Netlify handler so only a signed-in manager can call it.
function protect(handler) {
  return async (event, context) => {
    if (!isManager(event)) {
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Please sign in again.', signIn: true }),
      };
    }
    // Tell the dashboard about any email that didn't go out (shown as a banner there)
    const { result, failed } = await trackEmailFailures(() => handler(event, context));
    if (failed.length && result && typeof result === 'object') {
      result.headers = { ...(result.headers || {}), 'X-Email-Failed': encodeURIComponent(failed.join(', ')) };
    }
    return result;
  };
}

module.exports = { issueToken, verifyToken, pinMatches, isManager, protect };
