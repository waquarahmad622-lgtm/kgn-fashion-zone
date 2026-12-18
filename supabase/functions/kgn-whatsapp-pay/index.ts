import { createClient } from 'npm:@supabase/supabase-js@2.117.2';

const appOrigin = 'https://waquarahmad622-lgtm.github.io';
const marketNumber = '917388111630';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const headers = {
  'Access-Control-Allow-Origin': appOrigin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const blank = {
  checkout_allowed: 'no', order_id: '', amount: '', payment_url: '',
  reply: 'भुगतान लिंक नहीं मिला। उसी ऑर्डर के लिए K.G.N. ऐप से नया कोड लें और अपने रजिस्टर WhatsApp नंबर से भेजें।',
};
const encode = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const hash = async (value: string) => encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
const respond = (payload: Record<string, unknown>, status = 200) => Response.json(payload, { headers, status });

function validGatewayURL(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      ['rzp.io', 'rzp.pay', 'razorpay.com'].some(host => url.hostname === host || url.hostname.endsWith('.' + host));
  } catch {
    return false;
  }
}

async function issue(req: Request, orderId: unknown) {
  if (req.headers.get('origin') !== appOrigin) return respond({ error: 'Open the K.G.N. app to request payment.' }, 403);
  const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return respond({ error: 'Sign in to your approved retailer account.' }, 401);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return respond({ error: 'Sign in to your approved retailer account.' }, 401);
  if (typeof orderId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)) {
    return respond({ error: 'Select a pending online order.' }, 400);
  }

  const { data: bot, error: botError } = await db.from('kgn_whatsapp_pay_bot').select('id').eq('id', true).maybeSingle();
  if (botError || !bot) return respond({ error: 'WhatsApp payment requests are not available yet.' }, 503);
  const code = encode(crypto.getRandomValues(new Uint8Array(16)));
  const { data: issued, error: issueError } = await db.rpc('kgn_issue_whatsapp_payment_code', {
    p_customer: data.user.id, p_order: orderId, p_digest: await hash(code),
  });
  if (issueError) return respond({ error: 'Could not prepare the WhatsApp request.' }, 503);
  if (!issued) return respond({ error: 'Use the registered WhatsApp number and an unpaid online order.' }, 409);
  const link = new URL(`https://wa.me/${marketNumber}`);
  link.searchParams.set('text', 'KGNPAY ' + code);
  return respond({ whatsapp_url: link.href });
}

async function redeem(req: Request, code: unknown, sender: unknown) {
  const secret = req.headers.get('x-kgn-whatsapp-key') || '';
  if (!/^[0-9a-f]{64}$/.test(secret)) return respond(blank, 403);
  const { data: bot, error: botError } = await db.from('kgn_whatsapp_pay_bot')
    .select('id').eq('id', true).eq('key_digest', await hash(secret)).maybeSingle();
  if (botError || !bot) return respond(blank, 403);
  if (typeof code !== 'string' || typeof sender !== 'string' || sender.length > 24) return respond(blank);
  const parsed = code.trim().match(/^(?:KGNPAY\s+)?([0-9a-f]{32})$/i)?.[1]?.toLowerCase();
  if (!parsed) return respond(blank);
  const { data, error } = await db.rpc('kgn_redeem_whatsapp_payment_code', {
    p_digest: await hash(parsed), p_sender: sender,
  }).maybeSingle();
  if (error) return respond(blank, 503);
  if (!data || !Number.isSafeInteger(data.amount_paise) || data.amount_paise <= 0 || !validGatewayURL(data.payment_url)) {
    return respond(blank);
  }
  const amount = (data.amount_paise / 100).toFixed(2);
  return respond({
    checkout_allowed: 'yes',
    order_id: data.order_id,
    amount,
    payment_url: data.payment_url,
    reply: `आपके K.G.N. ऑर्डर ${data.order_id.slice(-8)} की देय रकम ₹${amount} है। डिलीवरी शुल्क कूरियर को अलग देना है।\n\nRazorpay पर भुगतान करें।\n${data.payment_url}`,
  });
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return respond({ error: 'Use POST' }, 405);
  if (Number(req.headers.get('content-length')) > 4096) return respond({ error: 'Request too large' }, 413);
  try {
    const raw = await req.text();
    if (raw.length > 4096) return respond({ error: 'Request too large' }, 413);
    const body = JSON.parse(raw);
    if (body?.action === 'issue') return await issue(req, body.order_id);
    if (body?.action === 'redeem') return await redeem(req, body.code, body.sender);
    return respond({ error: 'Unknown payment action' }, 400);
  } catch {
    return respond({ error: 'Could not process the payment request' }, 400);
  }
});
