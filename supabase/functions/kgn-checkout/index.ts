import { signOrderAddress } from '../_shared/order-address-token.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.117.2';

const origin = Deno.env.get('KGN_SITE_ORIGIN') || 'https://waquarahmad622-lgtm.github.io';
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-kgn-phone-authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store', 'Content-Type': 'application/json',
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const privateKey = /^[0-9a-f]{64}$/;
const paymentURL = (value: string) => {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password ||
      !['rzp.io', 'rzp.pay', 'razorpay.com'].some(h => u.hostname === h || u.hostname.endsWith('.' + h))) throw Error('Unexpected payment URL');
  return u.href;
};

type CheckoutCandidate = { id: string; payment_link_id: string | null; payment_link_state: string; amount: number };

async function reconcileCheckout(db: ReturnType<typeof createClient>, authorization: string, row: CheckoutCandidate) {
  if (!row.payment_link_id && row.payment_link_state === 'none') {
    const {data, error} = await db.rpc('kgn_release_expired_checkout', {p_id: row.id, p_link: null});
    if (error) throw error;
    return data === true ? 'released' : 'pending';
  }
  if (!row.payment_link_id || !/^plink_[A-Za-z0-9]+$/.test(row.payment_link_id)) return 'pending';

  const result = await fetch('https://api.razorpay.com/v1/payment_links/' + row.payment_link_id, {
    headers: {Authorization: authorization}, redirect: 'error', signal: AbortSignal.timeout(4000),
  });
  if (!result.ok) throw new Error('Payment link lookup failed');
  const link = await result.json();
  if (link.id !== row.payment_link_id || link.reference_id !== row.id ||
      link.currency !== 'INR' || link.amount !== row.amount) return 'pending';

  // Razorpay's authenticated link details include the captured payment even
  // when the payment_link.paid webhook arrives late or is missed.
  if (link.status === 'paid' && link.amount_paid === row.amount && Array.isArray(link.payments)) {
    const payment = link.payments.length === 1 ? link.payments[0] : undefined;
    if (!payment || payment.status !== 'captured' || payment.amount !== row.amount ||
        !/^pay_[A-Za-z0-9]+$/.test(payment.payment_id) ||
        (payment.plink_id && payment.plink_id !== row.payment_link_id)) return 'pending';
    const {error} = await db.rpc('kgn_verify_payment', {
      p_id: row.id, p_link: link.id, p_reference: payment.payment_id,
      p_amount: row.amount, p_currency: 'INR',
    });
    if (error) throw error;
    return 'verified';
  }

  // Keep reservations for open, partial or ambiguous payments.
  if (link.amount_paid !== 0 || !['expired', 'cancelled'].includes(link.status) ||
      (link.payments !== null && (!Array.isArray(link.payments) || link.payments.length !== 0))) return 'pending';
  const {data, error} = await db.rpc('kgn_release_expired_checkout', {p_id: row.id, p_link: link.id});
  if (error) throw error;
  return data === true ? 'released' : 'pending';
}

async function reconcileExpired(db: ReturnType<typeof createClient>, authorization: string) {
  const { data: rows, error } = await db.rpc('kgn_checkout_expiry_candidates');
  if (error || !Array.isArray(rows)) throw new Error('Could not claim checkout reconciliation batch');
  const results = await Promise.allSettled(rows.map(row => reconcileCheckout(db, authorization, row)));
  const counts = {checked: rows.length, released: 0, verified: 0, pending: 0, failed: 0};
  for (const entry of results) {
    if (entry.status === 'rejected') counts.failed++;
    else counts[entry.value]++;
  }
  return counts;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  if (req.headers.get('origin') && req.headers.get('origin') !== origin) return json({ error: 'Origin not allowed' }, 403);
  if (Number(req.headers.get('content-length')) > 32768) return json({ error: 'Request too large' }, 413);
  let body;
  try {
    const raw = await req.text();
    if (raw.length > 32768) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error();
  } catch { return json({ error: 'Invalid checkout request' }, 400); }
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  if (body.action === 'reconcile') {
    const stamp = req.headers.get('x-kgn-reconcile-time') ?? '';
    const signature = req.headers.get('x-kgn-reconcile-signature') ?? '';
    if (!/^\d{10}$/.test(stamp) || !/^[0-9a-f]{64}$/.test(signature)) return json({error: 'Unauthorized'}, 403);
    const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, {auth: {persistSession: false}});
    const {data: authorized, error} = await db.rpc('kgn_allow_checkout_reconcile', {
      p_timestamp: Number(stamp), p_signature: signature,
    });
    if (error || authorized !== true) return json({error: 'Unauthorized'}, 403);
    const key = Deno.env.get('RAZORPAY_KEY_ID'), secret = Deno.env.get('RAZORPAY_KEY_SECRET');
    if (!key || !secret) return json({error: 'Online payment is not configured'}, 503);
    try {
      return json(await reconcileExpired(db, 'Basic ' + btoa(key + ':' + secret)));
    } catch {
      return json({error: 'Checkout reconciliation unavailable'}, 503);
    }
  }
  if (typeof body.token !== 'string' || !privateKey.test(body.token)) return json({ error: 'Invalid private checkout key' }, 400);
  if (body.id !== undefined && (typeof body.id !== 'string' || !uuid.test(body.id))) return json({ error: 'Invalid order' }, 400);
  if (!body.id && (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 30 ||
      !Number.isSafeInteger(body.expected_subtotal) || body.expected_subtotal <= 0 || body.expected_subtotal > 100000000)) {
    return json({ error: 'Check selected items and total' }, 400);
  }
  const key = Deno.env.get('RAZORPAY_KEY_ID'), secret = Deno.env.get('RAZORPAY_KEY_SECRET');
  if (!key || !secret) return json({ error: 'Online payment is not available. Contact the store.' }, 503);
  const authorization = 'Basic ' + btoa(key + ':' + secret);
  const chatCheckout = Boolean(body.id && serviceKey && req.headers.get('x-kgn-checkout-source') === 'whatsapp' &&
    req.headers.get('authorization') === `Bearer ${serviceKey}`);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, { auth: { persistSession: false } });
  let id = body.id;
  try {
    const { data: accessConfig, error: configError } = await db.from('kgn_commerce_settings').select('retailer_access_required').eq('id', 1).single();
    if (configError || !accessConfig) return json({ error: 'Could not check retailer access' }, 503);
    let retailerUser: string | null = null;
    if (!id && accessConfig.retailer_access_required) {
      const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
      if (!bearer) return json({ error: 'Retailer approval required' }, 401);
      const { data: identity, error: identityError } = await db.auth.getUser(bearer);
      if (identityError || !identity?.user) return json({ error: 'Retailer login required' }, 401);
      const { data: retailer, error: retailerError } = await db.from('kgn_retailers').select('status').eq('user_id', identity.user.id).maybeSingle();
      if (retailerError || retailer?.status !== 'approved') return json({ error: 'Retailer approval required' }, 403);
      retailerUser = identity.user.id;
    }
    await reconcileExpired(db, authorization).catch(() => {});
    if (!id) {
      // Retailer access, prices, availability, policy, phone rate limit,
      // idempotency and stock reservation are checked in one DB transaction.
      let verifiedUser: string | null = null;
      if (body.phone_verification === true) {
        const bearer = (req.headers.get('x-kgn-phone-authorization') || req.headers.get('authorization'))?.match(/^Bearer (.+)$/i)?.[1];
        if (!bearer) return json({ error: 'Verify your mobile OTP before payment' }, 401);
        const { data: identity, error: authError } = await db.auth.getUser(bearer);
        const phone = identity?.user?.phone?.replace(/^\+/, '');
        if (authError || !identity?.user?.phone_confirmed_at || phone !== '91' + String(body.buyer?.phone || '').trim()) {
          return json({ error: 'Mobile verification expired or number changed. Verify your mobile again' }, 401);
        }
        verifiedUser = identity.user.id;
      }
      const { data, error } = await db.rpc(retailerUser ? 'kgn_prepare_retailer_checkout' : verifiedUser ? 'kgn_prepare_phone_checkout' : 'kgn_prepare_checkout', {
        p_buyer: body.buyer, p_lines: body.lines, p_token: body.token,
        p_policy: body.policy, p_expected_subtotal: body.expected_subtotal,
        ...(retailerUser ? { p_phone_user: verifiedUser, p_retailer: retailerUser } : verifiedUser ? { p_phone_user: verifiedUser } : {}),
      });
      if (error) return json({ error: error.message }, 409);
      if (data.shared_existing) {
        if (!data.url) return json({id:data.id,error:'Existing order payment is being prepared. Refresh the shared cart.'},409);
        return json({id:data.id,order_number:data.order_number,url:paymentURL(data.url),amount:data.amount,shared_existing:true});
      }
      id = data.id;
    }
    let needsDeliveryForm = false;
    if (chatCheckout) {
      const { data, error } = await db.from('kgn_orders').select('whatsapp_delivery_pending').eq('id', id).maybeSingle();
      if (error) return json({ id, error: 'Could not verify the order address state' }, 503);
      needsDeliveryForm = data?.whatsapp_delivery_pending === true;
    }
    // The random 256-bit order key authenticates access to this one checkout.
    // Neither an order UUID alone nor the public Supabase key grants access.
    const { data: claim, error } = await db.rpc('kgn_claim_checkout_payment', { p_id: id, p_token: body.token });
    if (error) return json({ id, error: error.message }, 409);
    if (claim.paid) return json({ id, order_number: claim.order_number, paid: true });
    if (claim.existing) return json({ id, order_number: claim.order_number, url: paymentURL(claim.url), amount: claim.amount });
    try {
      let callbackUrl = chatCheckout ? '' : origin + '/kgn-fashion-zone/index.html?checkout_return=' + id;
      if (needsDeliveryForm) {
        const formSigningKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(serviceKey),
          { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const token = await signOrderAddress(formSigningKey, id, Number(claim.expire_by) * 1000 + 30 * 60 * 1000);
        callbackUrl = origin + '/kgn-fashion-zone/whatsapp-delivery.html?delivery_token=' + encodeURIComponent(token);
      }
      const result = await fetch('https://api.razorpay.com/v1/payment_links/', {
        method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          amount: claim.amount, currency: 'INR', accept_partial: false, reference_id: id,
          description: 'K.G.N. Fashion Zone order ' + id + ' — delivery charge payable separately to courier',
          expire_by: claim.expire_by, notify: { sms: false, email: false }, reminder_enable: false,
          ...(callbackUrl ? { callback_url: callbackUrl, callback_method: 'get' } : {}),
          notes: { kgn_order_id: id, delivery_payment: 'courier_collect' },
        }),
      });
      if (!result.ok) throw Error('Payment setup could not finish. Contact the store with your Order ID.');
      const link = await result.json();
      const target = paymentURL(link.short_url);
      if (!/^plink_[A-Za-z0-9]+$/.test(link.id || '') || link.reference_id !== id || link.amount !== claim.amount ||
          link.currency !== 'INR' || link.accept_partial !== false || link.expire_by !== claim.expire_by) {
        throw Error('Payment setup needs store verification.');
      }
      const { data: saved, error: saveError } = await db.from('kgn_orders').update({
        payment_link_id: link.id, payment_url: target, payment_link_state: 'ready', updated_at: new Date().toISOString(),
      }).eq('id', id).eq('checkout_mode', 'direct').eq('status', 'confirmed')
        .eq('payment_status', 'unpaid').eq('payment_link_state', 'creating').select('id').maybeSingle();
      if (saveError || !saved) throw Error('Payment link needs store verification.');
      return json({ id, order_number: claim.order_number, url: target, amount: claim.amount });
    } catch (error) {
      // Never blindly retry POST after a timeout: the provider may have created it.
      await db.from('kgn_orders').update({ payment_link_state: 'uncertain' }).eq('id', id).eq('payment_link_state', 'creating');
      return json({ id, error: error instanceof Error ? error.message : 'Payment setup needs store verification.' }, 502);
    }
  } catch { return json({ id, error: 'Checkout connection failed. Retry this checkout or contact the store.' }, 503); }
});
