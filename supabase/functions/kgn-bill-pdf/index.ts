import {createClient} from 'npm:@supabase/supabase-js@2.117.2';
import {billFonts} from '../_shared/kgn-bill-pdf/fonts.ts';
import {getOrCreateBillFile} from '../_shared/kgn-bill-pdf/file.mjs';
import {renderBillPdf} from '../_shared/kgn-bill-pdf/render.mjs';

const appOrigin = 'https://waquarahmad622-lgtm.github.io';
const orderNumber = /^[1-9][0-9]{4,14}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = {
  'Access-Control-Allow-Origin': appOrigin,
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

function markBytes(base64: unknown) {
  if (typeof base64 !== 'string' || base64.length > 1400000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error('Invalid signer asset');
  }
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
  if (request.method !== 'POST') return new Response(null, {status: 405, headers});
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return new Response(null, {status: 401, headers});
  let reference: string;
  try {
    const body = await request.text();
    if (body.length > 160) return new Response(null, {status: 400, headers});
    reference = JSON.parse(body)?.order;
  } catch {
    return new Response(null, {status: 400, headers});
  }
  const numbered = typeof reference === 'string' && orderNumber.test(reference);
  if (!numbered && (typeof reference !== 'string' || !uuid.test(reference))) {
    return new Response(null, {status: 400, headers});
  }
  const url = Deno.env.get('SUPABASE_URL')!;
  const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: {persistSession: false}, global: {headers: {Authorization: authorization}},
  });
  const {data: bill, error} = await user.rpc(numbered ? 'kgn_app_payment_receipt_number' : 'kgn_app_payment_receipt',
    numbered ? {p_order_number: reference} : {p_id: reference});
  if (error) return new Response(null, {status: error.code === 'PGRST301' ? 401 : 503, headers});
  if (!bill?.bill_issued || !bill.payment_verified) return new Response(null, {status: 404, headers});

  // The owner-only RPC has resolved the reference before the service role touches storage.
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {auth: {persistSession: false}});
  try {
    const file = await getOrCreateBillFile(db, bill, async () => {
      const marks = await user.rpc('kgn_read_bill_signer_assets', {p_reference: reference});
      if (marks.error || marks.data?.version !== bill.supplier?.signer_version) {
        throw new Error('Issued signer assets unavailable');
      }
      return renderBillPdf(bill, {
        ...await billFonts(), stamp: markBytes(marks.data.stamp_png), signature: markBytes(marks.data.signature_png),
      });
    });
    return new Response(file.bytes, {
      headers: {...headers, 'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="' + file.filename + '"'},
    });
  } catch {
    return new Response(null, {status: 503, headers});
  }
});
