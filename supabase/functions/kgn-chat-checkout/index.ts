import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { checkoutKey, confirmationCode, hex, listingProductId, listingProductKey, listVariants, phoneNumber, pricedSelection, rupees, selectionFrom, signingKey, signQuote, validProductKey, verifyQuote } from './checkout.ts';
import { addListing, manageAdminMenu, manageListing } from './catalog-add.ts';
import { catalogueCard, sendCataloguePhoto } from './catalog-card.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const key = signingKey(serviceKey);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const blocked = 'थोक भाव और ऑर्डर मंज़ूर दुकानदारों के लिए हैं। अपने रजिस्टर WhatsApp नंबर से संदेश भेजें। दुकान की मंज़ूरी के लिए हमारी टीम से बात करें।';
const temporary = 'ऑर्डर की जानकारी अभी नहीं मिल सकी। थोड़ी देर बाद दोबारा कोशिश करें।';
const refresh = 'भाव, स्टॉक या पिछला चयन बदल गया है। डिज़ाइन, साइज़ और बंडल दोबारा चुनें।';
function approvedRetailers(phone: string) {
  return db.from('kgn_retailers').select('user_id,contact_name,address,city')
    .eq('phone', phone).eq('status', 'approved').limit(2);
}

function findPublishedProduct(productKey: string) {
  const id = listingProductId(productKey);
  return db.from('products').select('id,sku,name_hi,name_en,unit,size_options,pack_options,size_rates,stock_qty,public_image_paths')
    .eq('published', true)
    .eq(id ? 'id' : 'sku', id || productKey).maybeSingle();
}

function reply(state: string, message: string, fields: Record<string, unknown> = {}, status = 200) {
  return Response.json({ state, message, quote_token: '', payment_url: '', order_id: '', ...fields }, {
    status, headers: { 'Cache-Control': 'no-store' },
  });
}

function allowedPaymentURL(raw: unknown) {
  if (typeof raw !== 'string') return '';
  try {
    const target = new URL(raw);
    if (target.protocol !== 'https:' || target.username || target.password || target.port) return '';
    return ['rzp.io', 'rzp.pay', 'razorpay.com'].some(domain => target.hostname === domain || target.hostname.endsWith(`.${domain}`)) ? target.href : '';
  } catch { return ''; }
}

async function applyCatalogVisibility(command: string, phone: string) {
  if (phone !== '7905275441') return 'यह विकल्प इस नंबर के लिए उपलब्ध नहीं है।';
  const parts = /^(DIKHAO|HATAO) +([a-z0-9][a-z0-9 ._-]{0,39})$/i.exec(command);
  if (!parts) return 'डिज़ाइन दिखाने के लिए DIKHAO और हटाने के लिए HATAO के बाद सही SKU लिखें।';
  const sku = parts[2];
  const { data, error } = await db.rpc('kgn_apply_whatsapp_catalog_visibility', {
    p_phone: phone, p_sku: sku, p_published: parts[1].toUpperCase() === 'DIKHAO',
  });
  const messages: Record<string, string> = {
    locked: 'एडमिन पैनल में लॉगिन करके WhatsApp कैटलॉग की 15 मिनट की अनुमति चालू करें।',
    missing: 'इस SKU का प्रोडक्ट नहीं मिला। एडमिन पैनल में SKU जाँचें।',
    duplicate: 'यह SKU एक से ज़्यादा प्रोडक्ट में है। एडमिन पैनल में अलग SKU दें।',
    photo_required: 'लिस्टिंग दिखाने से पहले KGN ADD से कम से कम एक Original फ़ोटो जोड़ें।',
    listed: `${sku} अब K.G.N. ऐप और WhatsApp कैटलॉग में दिखेगा।`,
    hidden: `${sku} को K.G.N. ऐप और WhatsApp कैटलॉग से हटा दिया गया है।`,
  };
  return error ? temporary : (messages[data as string] || temporary);
}

Deno.serve(async request => {
  if (request.method !== 'POST') return reply('unavailable', temporary, {}, 405);
  const secret = request.headers.get('x-kgn-whatsapp-key') || '';
  if (!/^[0-9a-f]{64}$/.test(secret)) return reply('unauthorized', temporary, {}, 403);
  const action = request.headers.get('x-kgn-whatsapp-action');
  const adminAction = action === 'catalog_admin' || action === 'catalog_add' || action === 'catalog_admin_menu';
  const bodyLimit = adminAction ? 12288 : 4096;
  if (Number(request.headers.get('content-length')) > bodyLimit) return reply('invalid', refresh, {}, 413);

  try {
    const digest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))));
    const { data: bot, error: botError } = await db.from('kgn_whatsapp_pay_bot').select('id').eq('id', true).eq('key_digest', digest).maybeSingle();
    if (botError || !bot) return reply('unauthorized', temporary, {}, 403);
    const raw = await request.text();
    if (raw.length > bodyLimit) return reply('invalid', refresh, {}, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return reply('invalid', refresh, {}, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply('invalid', refresh, {}, 400);
    // Botbiz passes its own contact identity in a separate header. Free-text input only lives in the body.
    const phone = phoneNumber(request.headers.get('x-kgn-whatsapp-sender'));
    if (!phone) return reply('approval_required', blocked);
    if (action === 'catalog_admin') {
      const details = body.details || request.headers.get('x-kgn-catalog-command');
      return reply('catalog_admin', await manageListing(db, phone, details, command => applyCatalogVisibility(command, phone)));
    }
    if (action === 'catalog_admin_menu') {
      return reply('catalog_admin', await manageAdminMenu(db, phone, body, command => applyCatalogVisibility(command, phone)));
    }
    if (action === 'catalog_add') return reply('catalog_admin', await addListing(db, phone, body));

    if (action === 'catalog_card') {
      const sku = body.sku;
      if (!validProductKey(sku)) return reply('catalog_notice', refresh);
      const [{ data: product, error }, eligibility] = await Promise.all([
        findPublishedProduct(sku), approvedRetailers(phone),
      ]);
      if (error || eligibility.error) return reply('catalog_notice', temporary);
      if (!product) return reply('catalog_notice', refresh);
      const approved = eligibility.data.length === 1;
      const { caption, cover } = catalogueCard(product, approved);
      const canOrder = approved && listVariants(sku, product).length > 0;
      const state = canOrder ? 'catalog_approved' : approved ? 'catalog_notice' : 'catalog_registration';
      const hint = canOrder ? 'साइज़ और पीस चुनकर WhatsApp पर ऑर्डर दें।'
        : approved ? 'इस डिज़ाइन के WhatsApp ऑर्डर के लिए हमारी टीम से बात करें।'
        : 'थोक भाव और ऑर्डर की सुविधा के लिए अपनी दुकान का रजिस्ट्रेशन करें। मंज़ूरी के बाद रजिस्टर WhatsApp नंबर से लौटें।';
      const key = Deno.env.get('KGN_BOTBIZ_WORKSPACE_KEY');
      const publicUrl = cover ? db.storage.from('public-catalogue').getPublicUrl(cover).data.publicUrl : '';
      if (body.preview === true) return reply(state, caption + '\n\n' + hint, { has_photo: !!cover, sender_configured: !!key });
      const sent = await sendCataloguePhoto(key, phone, publicUrl, caption);
      return reply(state, sent ? hint : caption + '\n\n' + hint);
    }

    if (action === 'catalog') {
      const cursor = typeof body.cursor === 'string' && body.cursor.startsWith('page:')
        ? body.cursor.slice(5) : '';
      let query = db.from('products').select('id,sku,name_hi,name_en')
        .eq('published', true).order('id').limit(10);
      if (uuid.test(cursor)) query = query.gt('id', cursor);
      const { data, error } = await query;
      if (error) return reply('unavailable', temporary, {}, 503);
      const rows = data.slice(0, 9).map(product => {
        const title = (product.name_hi || product.name_en || product.sku || 'डिज़ाइन').trim() || 'डिज़ाइन';
        const code = product.sku?.trim();
        return {
          id: listingProductKey(product.id),
          name: Array.from(title).slice(0, 24).join(''),
          description: code ? Array.from(code + ' · ' + title).slice(0, 72).join('') : '',
        };
      });
      if (data.length > 9) {
        rows.push({ id: 'page:' + data[8].id, name: 'अगले डिज़ाइन देखें', description: 'कैटलॉग का अगला पेज खोलें' });
      } else if (uuid.test(cursor) || rows.length === 0) {
        rows.push({ id: 'page:start', name: rows.length ? 'शुरू से देखें' : 'कैटलॉग फिर देखें',
          description: rows.length ? 'पहला पेज खोलें' : 'इस पेज पर अभी कोई डिज़ाइन नहीं है' });
      }
      return reply('catalog', '', { data: rows });
    }

    if (action === 'sizes' || action === 'variants') {
      const sku = body.sku;
      if (!validProductKey(sku)) return reply('invalid', refresh, { data: [] });
      const [{ data: product, error }, eligible] = await Promise.all([
        findPublishedProduct(sku),
        action === 'variants' ? approvedRetailers(phone) : null,
      ]);
      if (error || eligible?.error) return reply('unavailable', temporary, { data: [] }, 503);
      if (!product) return reply('invalid', refresh, { data: [] });
      const showRates = eligible?.data?.length === 1;
      const options = listVariants(sku, product, typeof body.size === 'string' ? body.size : undefined, showRates);
      const data = action === 'sizes'
        ? product.size_options.filter((size: string) => options.some(item => item.id.startsWith(`${sku}_${size}_`)))
          .map((size: string) => ({ id: size, name: `साइज़ ${size}` }))
        : options;
      return reply(action, '', { data: data.slice(0, 10) });
    }

    const [eligible, commerce] = await Promise.all([
      approvedRetailers(phone),
      db.from('kgn_commerce_settings').select('policy_version,orders_enabled,online_enabled,direct_checkout_enabled,phone_verification_required').eq('id', 1).single(),
    ]);
    if (eligible.error || commerce.error) return reply('unavailable', temporary, {}, 503);
    if (eligible.data.length !== 1) return reply('approval_required', blocked);
    const retailer = eligible.data[0];
    const config = commerce.data;
    if (!config.orders_enabled || !config.online_enabled || !config.direct_checkout_enabled || config.phone_verification_required) {
      return reply('unavailable', 'चैट में ऑनलाइन ऑर्डर अभी उपलब्ध नहीं है। हमारी टीम से बात करें।');
    }
    const buyerName = retailer.contact_name?.trim() || '';
    const address = retailer.address?.trim() || '';
    const city = retailer.city?.trim() || '';
    if (buyerName.length < 2 || buyerName.length > 100 || address.length < 10 || address.length > 500 || city.length < 2 || city.length > 100) {
      return reply('address_required', 'रजिस्टर दुकान का डिलीवरी पता पूरा करने के लिए हमारी टीम से बात करें।');
    }

    const addressDigest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([buyerName, address, city])))));
    const shopper = `${retailer.user_id}:${phone}:${addressDigest}`;
    const policy = config.policy_version;
    const now = Math.floor(Date.now() / 1000);
    const quote = action === 'confirm' && typeof body.confirmation === 'string' && typeof body.quote_token === 'string' &&
      body.confirmation.trim().toUpperCase() === confirmationCode(body.quote_token)
      ? await verifyQuote(await key, shopper, policy, body.quote_token, now) : undefined;
    const selection = action === 'quote' ? selectionFrom(body.variant, body.delivery) : quote;
    if (!selection) return reply('invalid', refresh);

    if (!quote) {
      const { data: product, error: productError } = await findPublishedProduct(selection.sku);
      if (productError) return reply('unavailable', temporary, {}, 503);
      const price = product && pricedSelection(product, selection);
      if (!product || !price) return reply('invalid', refresh);
      const quoteToken = await signQuote(await key, shopper, policy, selection, price.subtotal, now);
      return reply('review', `${product.name_hi || product.name_en} ${product.sku ? `(${product.sku})` : ''}\nसाइज़ ${selection.size} · ${selection.pack} पीस वाला बंडल · हर बंडल में चुने ${selection.pieces} पीस\n${selection.bundles} बंडल · कुल ${price.quantity} पीस × ${rupees(price.ratePaise)} · देय ${rupees(price.subtotal)}\n\nडिलीवरी रजिस्टर दुकान के पते पर होगी (${city}, पिन ${selection.pin})। डिलीवरी शुल्क कूरियर को अलग दें। पुष्टि पर ऑर्डर की सूचना और रसीद इसी WhatsApp पर आएगी।\n\nयह ऑर्डर पक्का करने के लिए अगले 10 मिनट में यही कोड भेजें: ${confirmationCode(quoteToken)}`, { quote_token: quoteToken });
    }

    // The existing checkout owns stock reservation, repricing, deduplication and payment reconciliation.
    const privateToken = await checkoutKey(await key, shopper, quote);
    const trackingHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(privateToken))));
    const { data: existing, error: existingError } = await db.from('kgn_orders').select('id')
      .eq('tracking_hash', `\\x${trackingHash}`).eq('retailer_user_id', retailer.user_id).eq('phone', phone)
      .eq('subtotal_paise', quote.subtotal).maybeSingle();
    if (existingError) return reply('unavailable', temporary, {}, 503);
    let orderId = existing?.id;
    if (!orderId) {
      const { data: product, error: productError } = await findPublishedProduct(selection.sku);
      if (productError) return reply('unavailable', temporary, {}, 503);
      if (!product) return reply('invalid', refresh);
      const { data: order, error: orderError } = await db.rpc('kgn_prepare_retailer_checkout', {
        p_buyer: { name: buyerName, phone, address, city, pincode: selection.pin },
        p_lines: [{ id: product.id, size: selection.size, pack: selection.pack, pieces: selection.pieces, bundles: selection.bundles }],
        p_token: privateToken, p_policy: policy, p_expected_subtotal: quote.subtotal,
        p_phone_user: null, p_retailer: retailer.user_id,
      });
      if (orderError) return reply('invalid', refresh);
      orderId = order?.id;
    }
    if (typeof orderId !== 'string' || !uuid.test(orderId)) return reply('invalid', refresh);

    const { error: consentError } = await db.from('kgn_orders').update({ whatsapp_receipt_consent_at: new Date().toISOString() })
      .eq('id', orderId).eq('retailer_user_id', retailer.user_id).eq('phone', phone).is('whatsapp_receipt_consent_at', null);
    if (consentError) return reply('payment_pending', `ऑर्डर ${orderId.slice(-8)} दर्ज है। भुगतान तैयार करने में थोड़ी देर लगी। इसी ऑर्डर पर फिर कोशिश करें।`, { order_id: orderId });

    const response = await fetch(`${url}/functions/v1/kgn-checkout`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${serviceKey}`, 'x-kgn-checkout-source': 'whatsapp' },
      body: JSON.stringify({ id: orderId, token: privateToken }),
    }).catch(() => null);
    const payment = response?.ok ? await response.json().catch(() => null) : null;
    if (payment?.id === orderId && payment.paid) return reply('paid', `ऑर्डर ${orderId.slice(-8)} का भुगतान दर्ज है।`, { order_id: orderId });
    const link = payment?.id === orderId && payment.amount === quote.subtotal ? allowedPaymentURL(payment.url) : '';
    if (!link) return reply('payment_pending', `ऑर्डर ${orderId.slice(-8)} दर्ज है। भुगतान लिंक के लिए इसी ऑर्डर पर फिर कोशिश करें या टीम से बात करें।`, { order_id: orderId });
    return reply('payment_ready', `ऑर्डर ${orderId.slice(-8)} · देय ${rupees(quote.subtotal)}। डिलीवरी शुल्क कूरियर को अलग दें।`, { order_id: orderId, payment_url: link });
  } catch {
    return reply('unavailable', temporary, {}, 503);
  }
});
