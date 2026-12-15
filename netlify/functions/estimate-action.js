const { Resend } = require('resend');
const { createClient } = require('@supabase/supabase-js');
const { SquareClient, SquareEnvironment } = require('square');
const crypto = require('crypto');
const { createCalendarEvent } = require('./gcal-client');
const { isOnRecord } = require('./co-clients');

const resend = new Resend(process.env.RESEND_API_KEY);
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const square = new SquareClient({
  token: process.env.SQUARE_ACCESS_TOKEN,
  environment: process.env.SQUARE_ENVIRONMENT === 'production' ? SquareEnvironment.Production : SquareEnvironment.Sandbox,
});

function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' };
  let body;
  try { body = JSON.parse(event.body); } catch { return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { estimateId, passcode, action, message, scheduledAt, scheduledDuration } = body;
  if (!estimateId || !passcode || !action) {
    return { statusCode: 400, body: JSON.stringify({ error: 'estimateId, passcode, and action required' }) };
  }

  // Verify passcode matches client on this estimate
  const { data: estimate } = await supabase.from('estimates').select('*').eq('id', estimateId).single();
  if (!estimate) return { statusCode: 404, body: JSON.stringify({ error: 'Estimate not found' }) };

  const code = passcode.toUpperCase().trim();

  // Look up client by passcode directly (avoids email case-mismatch issues)
  // The primary client or any co-client on the estimate may act on it
  const { data: client } = await supabase.from('clients').select('id, name, email').eq('passcode', code).maybeSingle();
  if (!client || !isOnRecord(estimate, client.email)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Invalid access code' }) };
  }
  const actorName = client.name || client.email;

  const { data: business } = await supabase.from('business_profile').select('*').eq('id', 1).single();
  const appUrl = process.env.APP_URL || '';

  if (action === 'approve' || action === 'reject') {
    const newStatus = action === 'approve' ? 'approved' : 'rejected';

    // If approving with a deposit amount, auto-create Square payment link
    let depositPaymentLink = null;
    if (action === 'approve' && estimate.deposit_amount && Number(estimate.deposit_amount) > 0 && !estimate.deposit_payment_link) {
      try {
        const result = await square.checkout.paymentLinks.create({
          idempotencyKey: crypto.randomUUID(),
          order: {
            locationId: process.env.SQUARE_LOCATION_ID,
            referenceId: `DEPOSIT-${estimate.estimate_number}`,
            lineItems: [{
              name: `Deposit — ${estimate.estimate_number}`.substring(0, 100),
              quantity: '1',
              basePriceMoney: { amount: BigInt(Math.round(Number(estimate.deposit_amount) * 100)), currency: 'USD' },
            }],
          },
          checkoutOptions: { redirectUrl: `${appUrl}/client.html?paid=1` },
        });
        depositPaymentLink = result.paymentLink.url;
      } catch (err) {
        console.error('Square deposit link error (non-fatal):', err);
      }
    }

    const updateFields = { status: newStatus };
    if (depositPaymentLink) {
      updateFields.deposit_payment_link = depositPaymentLink;
      updateFields.deposit_paid = false;
    }

    // Book Google Calendar event on approval
    if (action === 'approve') {
      // Client picks mode: use the slot they selected
      // Manager picks mode: use the scheduled_at already stored on the estimate
      const slotTime = scheduledAt || estimate.scheduled_at;
      const duration = scheduledDuration || estimate.scheduled_duration || 60;
      if (slotTime) {
        // Save selected slot if client picked it
        if (scheduledAt) {
          updateFields.scheduled_at = scheduledAt;
          updateFields.scheduled_duration = duration;
        }
        try {
          const eventId = await createCalendarEvent({
            title: `Job — ${estimate.client_name}`,
            description: `Estimate ${estimate.estimate_number}\n$${Number(estimate.total).toFixed(2)}`,
            scheduledAt: slotTime,
            durationMins: duration,
          });
          updateFields.gcal_event_id = eventId;
        } catch (err) {
          console.error('Google Calendar event creation failed (non-fatal):', err.message);
        }
      }
    }

    await supabase.from('estimates').update(updateFields).eq('id', estimateId);

    if (business?.email) {
      const word = action === 'approve' ? 'APPROVED ✓' : 'DECLINED';
      try {
        await resend.emails.send({
          from: process.env.FROM_EMAIL,
          to: business.email,
          subject: `Estimate ${word} — ${estimate.estimate_number} (${actorName})`,
          html: `<p style="font-family:Arial,sans-serif;font-size:15px;color:#374151;">
            <strong>${escHtml(actorName)}</strong> has <strong>${word}</strong> estimate
            <strong>${escHtml(estimate.estimate_number)}</strong> for <strong>$${Number(estimate.total).toFixed(2)}</strong>.
          </p>
          <p style="font-family:Arial,sans-serif;font-size:14px;color:#6b7280;">
            View it in your <a href="${appUrl}/manager.html" style="color:#1a56db;">manager dashboard</a>.
          </p>`,
        });
      } catch (err) { console.error('Resend error:', err); }
    }

    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: true, status: newStatus, deposit_payment_link: depositPaymentLink }) };
  }

  if (action === 'message') {
    if (!message?.trim()) return { statusCode: 400, body: JSON.stringify({ error: 'Message required' }) };

    const { data: msg, error } = await supabase.from('estimate_messages').insert({
      estimate_id: estimateId,
      sender: 'client',
      message: message.trim(),
    }).select().single();

    if (error) return { statusCode: 502, body: JSON.stringify({ error: error.message }) };

    if (business?.email) {
      try {
        await resend.emails.send({
          from: process.env.FROM_EMAIL,
          to: business.email,
          subject: `Question about estimate ${estimate.estimate_number} — ${actorName}`,
          html: `<p style="font-family:Arial,sans-serif;font-size:15px;color:#374151;">
            <strong>${escHtml(actorName)}</strong> sent a question about estimate
            <strong>${escHtml(estimate.estimate_number)}</strong>:
          </p>
          <blockquote style="font-family:Arial,sans-serif;border-left:4px solid #e5e7eb;padding-left:16px;margin:16px 0;color:#374151;font-size:14px;">
            ${escHtml(message.trim())}
          </blockquote>
          <p style="font-family:Arial,sans-serif;font-size:14px;color:#6b7280;">
            Log into your <a href="${appUrl}/manager.html" style="color:#1a56db;">manager dashboard</a> to reply.
          </p>`,
        });
      } catch (err) { console.error('Resend error:', err); }
    }

    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) };
  }

  return { statusCode: 400, body: JSON.stringify({ error: 'Unknown action' }) };
};
