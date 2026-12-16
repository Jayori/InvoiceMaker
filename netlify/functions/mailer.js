// Every email the app sends goes through sendMail():
//  - the sender shows the business name ("Everything Fix'd <billing@...>"), not a bare address
//  - Reply goes to the business email (or to whoever is given as replyTo)
//  - a send Resend refuses is logged and recorded, so the dashboard can say so
const { Resend } = require('resend');
const { AsyncLocalStorage } = require('async_hooks');

let resend; // created on first send, so loading this file never fails (auth.js loads it)
const failureLog = new AsyncLocalStorage();

const isEmail = (s) => typeof s === 'string' && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(s.trim());

function fromHeader(name) {
  const from = (process.env.FROM_EMAIL || '').trim();
  if (!from || from.includes('<')) return from; // already has a display name
  const clean = String(name || '').replace(/["\\<>\r\n]/g, '').trim();
  return clean ? `"${clean}" <${from}>` : from;
}

// Returns true when Resend accepted the email. Never throws, so one bad address
// doesn't stop the emails to the other people on the same estimate or invoice.
async function sendMail({ business, fromName, to, replyTo, subject, html }) {
  const opts = { from: fromHeader(fromName || (business && business.name)), to, subject, html };
  const reply = replyTo || (business && business.email);
  if (isEmail(reply)) opts.replyTo = reply.trim();

  let error;
  try {
    resend = resend || new Resend(process.env.RESEND_API_KEY);
    ({ error } = await resend.emails.send(opts));
  } catch (err) { error = err; }
  if (!error) return true;

  console.error(`Email "${subject}" to ${to} was not sent:`, (error && error.message) || error);
  const failed = failureLog.getStore();
  if (failed) failed.push(String(to));
  return false;
}

// Runs fn and returns its result plus the addresses whose email failed while it ran.
async function trackEmailFailures(fn) {
  const failed = [];
  const result = await failureLog.run(failed, fn);
  return { result, failed: [...new Set(failed)] };
}

module.exports = { sendMail, trackEmailFailures, fromHeader };
