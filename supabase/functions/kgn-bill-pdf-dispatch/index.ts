import {createClient} from 'npm:@supabase/supabase-js@2.117.2';
import {billFonts} from '../_shared/kgn-bill-pdf/fonts.ts';
import {getOrCreateBillFile} from '../_shared/kgn-bill-pdf/file.mjs';
import {renderBillPdf} from '../_shared/kgn-bill-pdf/render.mjs';

const hex = /^[a-f0-9]{64}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();

const hmacKey = (secret: string, usage: KeyUsage) => crypto.subtle.importKey(
  'raw', encoder.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, [usage],
);
const hexString = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null,{status:405});
  const routeKey = (Deno.env.get('KGN_BILL_PDF_BOTBIZ_KEY') ?? '').trim();
  const stamp = request.headers.get('x-kgn-dispatch-time') ?? '';
  const mac = request.headers.get('x-kgn-dispatch-signature') ?? '';
  if (!/^\d{10}$/.test(stamp) || !hex.test(mac) || Math.abs(Date.now()/1000-Number(stamp))>90) {
    return new Response(null,{status:401});
  }
  if (routeKey.length < 16 || routeKey.length > 512 || /[\r\n]/.test(routeKey)) return Response.json({error:'provider_key_configuration'},{status:503});
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    {auth:{persistSession:false}});
  const config = await db.rpc('kgn_paid_bill_pdf_dispatch_config',{p_timestamp:Number(stamp),p_signature:mac});
  if (config.error) return Response.json({error:'scheduler_configuration',code:config.error.code},{status:503});
  if (!config.data) return new Response(null,{status:401});
  const routeId = config.data.route ?? '';
  const startsAt = config.data.starts_at ?? '';
  if (!uuid.test(routeId) || !Number.isFinite(Date.parse(startsAt))) return Response.json({error:'routing_configuration'},{status:503});
  const {data:job,error} = await db.rpc('kgn_claim_paid_bill_pdf',{p_from:startsAt});
  if (error) return new Response(null,{status:503});
  if (!job) return Response.json({claimed:0});

  let state = 'retry';
  let reference: string | null = null;
  let providerStatus: number | null = null;
  let providerError: string | null = null;
  try {
    const file = await getOrCreateBillFile(db, job.bill, async () => renderBillPdf(job.bill,{
      ...await billFonts(),
      stamp:Uint8Array.from(atob(job.stamp), char => char.charCodeAt(0)),
      signature:Uint8Array.from(atob(job.signature), char => char.charCodeAt(0)),
    }));
    const url = await db.storage.from('kgn-paid-bills').createSignedUrl(file.path,600,{download:file.filename});
    if (url.error || !url.data?.signedUrl) throw new Error('Private attachment URL unavailable');
    const check = await db.rpc('kgn_check_paid_bill_pdf_claim',{
      p_order_id:job.order_id,p_claim:job.claim,p_phone:job.phone,
    });
    if (check.error) throw new Error('PDF recipient check failed');
    if (check.data !== true) throw new Error('PDF recipient consent or ownership changed');
    const body = JSON.stringify({phone:job.phone,name:job.bill.recipient.name,mediaUrl:url.data.signedUrl});
    const digest = hexString(new Uint8Array(await crypto.subtle.sign('HMAC',
      await hmacKey(routeKey,'sign'),encoder.encode(body))));

    // Once the provider is called, an ambiguous result cannot be retried safely.
    state = 'review';
    const response = await fetch('https://app.botbiz.io/webhook/automation/'+routeId,{
      method:'POST',body,redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json','X-Webhook-Signature':'sha256='+digest},
    });
    providerStatus = response.status;
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      const message = failure?.message ?? failure?.error;
      if (typeof message === 'string' && /^[A-Za-z _.:!-]{1,120}$/.test(message)) providerError = message;
    }
    if (response.ok) {
      const result = await response.json();
      const id = result?.data?.executionId;
      if (result?.success === true && typeof id === 'string' && uuid.test(id)) {
        reference = id;
        state = 'accepted';
      }
    }
  } catch {
    // Keep the dispatch state without printing the signed URL, phone, or invoice.
  }
  const finished = await db.rpc('kgn_finish_paid_bill_pdf',{
    p_order_id:job.order_id,p_claim:job.claim,p_state:state,p_provider_ref:reference,
  });
  if (finished.error || finished.data !== true) return new Response(null,{status:503});
  return Response.json({claimed:1,state,provider_status:providerStatus,provider_error:providerError});
});
