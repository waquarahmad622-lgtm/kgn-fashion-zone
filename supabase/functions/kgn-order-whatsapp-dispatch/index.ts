import { createClient } from 'npm:@supabase/supabase-js@2.117.2';

type Job = {
  order_id: string;
  order_number?: number;
  audience: 'customer' | 'staff';
  payment_status?: string;
  payment_method?: string;
  dispatch_claim: string;
  phone: string;
  recipient_name: string;
  amount_paise: number;
  route: { id: string; key: string };
};

type Outcome = {
  state: 'accepted' | 'rejected' | 'review' | 'retry';
  status: number | null;
  reference?: string;
};

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hex = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

async function sendToBotbiz(job: Job): Promise<Outcome> {
  if (!uuid.test(job.route?.id) || !hex.test(job.route?.key) ||
    !uuid.test(job.order_id) || !/^91[6-9][0-9]{9}$/.test(job.phone) ||
    !job.recipient_name?.trim() || !Number.isSafeInteger(job.amount_paise) || job.amount_paise <= 0) {
    return { state: 'review', status: null };
  }

  const body = JSON.stringify({
    phone: job.phone,
    name: job.recipient_name.trim().slice(0, 100),
    order_id: job.order_number ? String(job.order_number) : job.order_id,
    amount: (job.amount_paise / 100).toFixed(2),
    payment_state: job.payment_status === undefined || job.payment_status === 'paid'
      ? 'भुगतान प्राप्त'
      : job.payment_status === 'unpaid'
        ? job.payment_method === 'cod' ? 'कैश ऑन डिलीवरी' : 'ऑनलाइन भुगतान बाकी'
        : 'भुगतान की स्थिति एडमिन में देखें',
  });
  const key = await crypto.subtle.importKey('raw', encoder.encode(job.route.key), {
    name: 'HMAC', hash: 'SHA-256',
  }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  const signature = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

  try {
    const response = await fetch('https://app.botbiz.io/webhook/automation/' + job.route.id, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Webhook-Signature': 'sha256=' + signature},
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) return { state: 'retry', status: response.status };
    if (response.status >= 500 || response.status === 408) return { state: 'review', status: response.status };
    if (!response.ok) return { state: 'rejected', status: response.status };
    const receipt = await response.json();
    const reference = receipt?.data?.executionId;
    const accepted = receipt?.success === true && typeof reference === 'string' && uuid.test(reference);
    // This identifies the accepted Botbiz workflow, not WhatsApp delivery.
    return { state: accepted ? 'accepted' : 'review', status: response.status,
      reference: accepted ? reference : undefined };
  } catch {
    // A timeout or an unreadable reply does not establish whether a message was submitted.
    return { state: 'review', status: null };
  }
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Use POST', { status: 405 });

  const stamp = request.headers.get('x-kgn-dispatch-time') || '';
  const signature = request.headers.get('x-kgn-dispatch-signature') || '';
  if (!/^\d{10}$/.test(stamp) || !hex.test(signature)) return new Response('Unauthorized', { status: 401 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const result = await db.rpc('kgn_claim_order_whatsapp', { p_timestamp: Number(stamp), p_signature: signature });
  if (result.error) {
    return new Response(null, { status: result.error.code === '28000' ? 401 : 503 });
  }
  const jobs = result.data as Job[];
  if (!Array.isArray(jobs)) return new Response(null, { status: 503 });

  const outcomes = await Promise.allSettled(jobs.map(async job => {
    const { state, status, reference } = await sendToBotbiz(job);
    const { data, error } = await db.rpc('kgn_finish_order_whatsapp', {
      p_order_id: job.order_id, p_audience: job.audience, p_claim: job.dispatch_claim,
      p_result: state, p_http_status: status,
      p_provider_reference: reference ?? null,
    });
    if (error || data !== true) throw new Error('Dispatch status not recorded');
    return state;
  }));
  return Response.json({
    claimed: jobs.length,
    accepted: outcomes.filter(item => item.status === 'fulfilled' && item.value === 'accepted').length,
    needs_attention: outcomes.filter(item => item.status === 'rejected' ||
      item.value === 'rejected' || item.value === 'review').length,
  });
});
