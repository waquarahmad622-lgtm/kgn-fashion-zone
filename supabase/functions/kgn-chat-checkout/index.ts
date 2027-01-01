import { signOrderAddress, verifyOrderAddress } from '../_shared/order-address-token.ts';
import { issueDeliveryChoice, saveChatDelivery, savedDeliveryMessage } from './delivery-chat.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { checkoutKey, confirmationCode, hex, listingProductId, listingProductKey, listVariants, phoneNumber, pricedSelection, readSizeStockRows, rupees, selectionFrom, signingKey, signQuote, validProductKey, verifyQuote, type Product } from './checkout.ts';
import { addListing, manageAdminMenu, manageListing } from './catalog-add.ts';
import { catalogueCard, sendCataloguePhoto, sendCatalogueChoice } from './catalog-card.ts';
import { buildGalleryResponse, emptyGalleryFields, readCataloguePurchase, readShortPurchaseCode } from './catalog-gallery.mjs';
import { basketOptions, basketQuantityMenu, basketQuantitySelection, basketRemovalOptions, basketRemovalPage, basketRemovalSelection, basketSummary, basketWithoutRow, deliveryInput, issueBasket, readBasket, resolveRows, rowFromVariant, type Row } from './cart.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const key = signingKey(serviceKey);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const blocked = 'थोक भाव और ऑर्डर मंज़ूर दुकानदारों के लिए हैं। अपने रजिस्टर WhatsApp नंबर से संदेश भेजें। दुकान की मंज़ूरी के लिए हमारी टीम से बात करें।';
const temporary = 'ऑर्डर की जानकारी अभी नहीं मिल सकी। थोड़ी देर बाद दोबारा कोशिश करें।';
const galleryUnavailable = 'कैटलॉग अभी पूरा नहीं खुल पाया। थोड़ी देर बाद सैंपल और कैटलॉग फिर चुनें।';
const refresh = 'भाव, स्टॉक या पिछला चयन बदल गया है। डिज़ाइन, साइज़ और बंडल दोबारा चुनें।';
function approvedRetailers(phone: string) {
  return db.from('kgn_retailers').select('user_id,contact_name,address,city')
    .eq('phone', phone).eq('status', 'approved').limit(2);
}

async function readSizeStock(ids: string[]) {
  const { data, error } = await db.rpc('kgn_size_stock_whatsapp', { p_ids: ids });
  if (error) return null;
  return readSizeStockRows(data, ids);
}

async function findPublishedProduct(productKey: string, shortPurchaseCode?: number) {
  const id = listingProductId(productKey);
  const result = await db.from('products').select('id,sku,name_hi,name_en,unit,size_options,pack_options,size_rates,stock_qty,public_image_paths')
    .eq('published', true)
    .eq(id ? 'id' : shortPurchaseCode ? 'wa_purchase_code' : 'sku', id ?? shortPurchaseCode ?? productKey).maybeSingle();
  if (result.error || !result.data) return result;
  const stock = await readSizeStock([result.data.id]);
  const summary = stock?.get(result.data.id);
  if (!summary) return { data: null, error: new Error('Stock unavailable') };
  return { data: { ...result.data, size_stock: summary }, error: null };
}

function cartProductIds(rows: Row[]) {
  return [...new Set(rows.map(row => listingProductId(row.sku)).filter((id): id is string => !!id))];
}

function sharedRows(lines: any[]): Row[] {
  return lines.map(l=>({sku:listingProductKey(l.id),size:l.size,pack:l.pack,pieces:l.pieces,bundles:l.bundles}));
}
const sharedNonce = (revision: number) => revision.toString(16).padStart(24,'0');
const sharedLines = (rows: Row[]) => rows.map(r=>({id:listingProductId(r.sku),size:r.size,pack:r.pack,pieces:r.pieces,bundles:r.bundles??1}));
async function sharedCart(retailer: string, revision?: number, rows?: Row[]) {
  const {data,error}=await db.rpc('kgn_whatsapp_cart',{p_retailer:retailer,
    ...(rows?{p_revision:revision,p_lines:sharedLines(rows)}:{})});
  if(error||!data||!Number.isSafeInteger(data.revision)||!Array.isArray(data.lines))throw Error('Shared cart unavailable');
  return data;
}

async function priceCart(rows: Row[], retailer: string) {
  const ids = cartProductIds(rows);
  if (!ids.length) return;
  const {data,error}=await db.from('products').select('id,sku,name_hi,name_en,unit,size_options,pack_options,size_rates,stock_qty')
    .eq('published',true).in('id',ids);
  if (error) return;
  const {data:priced,error:priceError}=await db.rpc('kgn_shared_cart_price',{p_retailer:retailer,p_lines:sharedLines(rows)});
  if(priceError||!Array.isArray(priced))return;
  for(const product of data)product.size_rates={...product.size_rates,...Object.fromEntries(priced.filter(l=>l.id===product.id).map(l=>[l.size,l.expected_unit_paise/100]))};
  const stock = await readSizeStock(ids);
  if (!stock || data.some(product => !stock.has(product.id))) return;
  return resolveRows(new Map(data.map(product=>[listingProductKey(product.id),{...product,size_stock:stock.get(product.id)}])),rows);
}

function reply(state: string, message: string, fields: Record<string, unknown> = {}, status = 200) {
  return Response.json({ state, message, quote_token: '', payment_url: '', order_id: '', ...fields }, {
    status, headers: { 'Cache-Control': 'no-store' },
  });
}

function paymentReview(quoteToken: string, buttonMode: boolean) {
  const code = confirmationCode(quoteToken);
  return {
    instruction: buttonMode
      ? 'रकम और पीस जाँच लें। Razorpay लिंक के लिए 10 मिनट के भीतर «भुगतान करें» दबाएँ।'
      : 'ऑर्डर की पुष्टि के लिए 10 मिनट के भीतर यही कोड भेजें: ' + code,
    fields: buttonMode ? { quote_token: quoteToken, confirmation_code: code } : { quote_token: quoteToken },
  };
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
    hsn_required: 'Publish से पहले सही HSN दर्ज करें। KGN LISTING में HSN भेजकर आइटम के नाम और शर्तें देखें।',
    listed: `${sku} अब K.G.N. ऐप और WhatsApp कैटलॉग में दिखेगा।`,
    hidden: `${sku} को K.G.N. ऐप और WhatsApp कैटलॉग से हटा दिया गया है।`,
  };
  if (error?.code === 'KGN01') return error.message;
  return error ? temporary : (messages[data as string] || temporary);
}

const addressFormOrigin = 'https://waquarahmad622-lgtm.github.io';
const addressFormPath = '/kgn-fashion-zone/whatsapp-delivery.html';
const addressFormLifetime = 30 * 60 * 1000;
async function addressFormLink(orderId: string) {
  const token = await signOrderAddress(await key, orderId, Date.now() + addressFormLifetime);
  return addressFormOrigin + addressFormPath + '#' + token;
}

function addressFormResponse(message: string, status: number, fields = {}) {
  return Response.json({ message, ...fields }, { status, headers: {
    'Access-Control-Allow-Origin': addressFormOrigin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
  } });
}

// The existing paid-receipt CTA can open the same short-lived address form.
async function receiptAddressLink(request: Request) {
  if (request.headers.get('origin') !== addressFormOrigin) return new Response(null, {status: 403});
  const headers = new Headers(addressFormResponse('', 200).headers);
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  const respond = (body: object, status = 200) => Response.json(body, {status, headers});
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
  if (request.method !== 'POST') return respond({}, 405);
  const bearer = /^Bearer ([A-Za-z0-9._-]{1,4096})$/.exec(request.headers.get('authorization') || '');
  if (!bearer) return respond({}, 401);
  try {
    const raw = await request.text();
    if (raw.length > 160) return respond({}, 400);
    const reference = JSON.parse(raw)?.order;
    if (typeof reference !== 'string' || !(/^[1-9][0-9]{4,14}$/.test(reference) || uuid.test(reference))) {
      return respond({}, 400);
    }
    const {data: identity, error: authError} = await db.auth.getUser(bearer[1]);
    if (authError || !identity.user) return respond({}, 401);
    const {data: order, error} = await db.from('kgn_orders').select('id')
      .eq('retailer_user_id', identity.user.id)
      .eq(uuid.test(reference) ? 'id' : 'order_number', reference)
      .eq('payment_status', 'paid').maybeSingle();
    if (error) return respond({}, 503);
    if (!order) return respond({address_required: false});
    const {data: form, error: formError} = await db.rpc('kgn_whatsapp_bill_form', {p_order: order.id});
    if (formError) return respond({}, 503);
    if (!form?.delivery_required && !form?.billing_required) return respond({address_required: false});
    return respond({address_required: true, delivery_required: form.delivery_required, billing_required: form.billing_required, url: await addressFormLink(order.id)});
  } catch {
    return respond({}, 400);
  }
}

async function submitAddressForm(request: Request) {
  if (request.headers.get('origin') !== addressFormOrigin) return new Response(null, { status: 403 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: addressFormResponse('', 200).headers });
  if (request.method !== 'POST') return addressFormResponse('फ़ॉर्म दोबारा खोलें।', 405);
  if (!request.headers.get('content-type')?.startsWith('application/json') ||
      Number(request.headers.get('content-length')) > 4096) return addressFormResponse('फ़ॉर्म दोबारा खोलें।', 400);
  try {
    const raw = await request.text();
    if (raw.length > 4096) return addressFormResponse('पता थोड़ा छोटा लिखें।', 413);
    const body = JSON.parse(raw);
    const orderId = await verifyOrderAddress(await key, body?.token);
    const expired = 'फ़ॉर्म की अवधि खत्म हो गई या पता पहले से सेव है। WhatsApp पर «डिलीवरी पता» फिर भेजें।';
    if (!orderId) return addressFormResponse(expired, 403);
    const checking = body.check === true;
    const delivery = !checking && body.address ? deliveryInput(body.address) : null;
    if (!checking && ((body.address && (!delivery || delivery.suffix)) ||
      (!delivery && !body.billing))) {
      return addressFormResponse('मोबाइल, पूरा पता, शहर और 6 अंकों का पिन कोड जाँचें।', 400);
    }
    const {data, error} = await db.rpc('kgn_whatsapp_bill_form', {
      p_order: orderId,
      p_delivery: checking ? null : delivery,
      p_billing: checking ? null : body.billing ?? null,
    });
    if (error) return addressFormResponse(temporary, 503);
    if (data?.state === 'awaiting_payment') {
      return addressFormResponse('भुगतान की पुष्टि का इंतज़ार है।', checking ? 202 : 403);
    }
    if (data?.state === 'ready' && (data.delivery_required || data.billing_required)) {
      return addressFormResponse('ऑर्डर के लिए नीचे दी गई जानकारी भरें।', 200, data);
    }
    if (data?.state === 'invalid_delivery') return addressFormResponse('डिलीवरी पता और मोबाइल नंबर जाँचें।', 400);
    if (data?.state === 'invalid_billing') return addressFormResponse('बिलिंग नाम, पता, राज्य और GST जानकारी जाँचकर पुष्टि करें।', 400);
    if (data?.state === 'saved') {
      const bill = data.bill_issued ? ' बिल ऐप में उपलब्ध है।' : '';
      return addressFormResponse('ऑर्डर #' + data.order + ' की जानकारी सेव हो गई।' + bill, 200);
    }
    if (data?.state === 'ready' || data?.state === 'already_saved') {
      return addressFormResponse('इस ऑर्डर के लिए जानकारी पहले ही सेव है।', 409);
    }
    return addressFormResponse(expired, 403);
  } catch {
    return addressFormResponse('फ़ॉर्म दोबारा खोलें और डिलीवरी विवरण जाँचें।', 400);
  }
}

Deno.serve(async request => {
  const form = new URL(request.url).searchParams.get('form');
  if (form === 'delivery') return submitAddressForm(request);
  if (form === 'delivery-link') return receiptAddressLink(request);
  const requestedAction = request.headers.get('x-kgn-whatsapp-action');
  const menuOption = { id: 'menu:main', name: 'मुख्य मेन्यू', description: 'दुकान का मुख्य मेन्यू खोलें' };
  const includeMenu = requestedAction === 'catalog_with_menu' || requestedAction === 'cart_options_with_menu';
  const action = requestedAction === 'catalog_with_menu' ? 'catalog'
    : requestedAction === 'cart_options_with_menu' ? 'cart_options' : requestedAction;
  const purchaseGallery = action === 'gallery_purchase_card';
  const sendGalleryCard = action === 'gallery_send_card' || purchaseGallery;
  const purchaseList = action === 'catalog_photos_with_menu';
  const photosFirst = purchaseList || action === 'gallery_purchase_page';
  const galleryAction = action === 'catalog_gallery' || action === 'gallery_send' || sendGalleryCard || photosFirst;
  const failure = (state: string, message: string, status = 200) =>
    reply(state, message, purchaseList ? { data: [menuOption] } : photosFirst ? { button_url: '', selection: '' } : sendGalleryCard ? { button_url: '', whatsapp_url: '', purchase_url: '', next_cursor: '', ...(purchaseGallery ? { product_key: '' } : {}) } :
      galleryAction ? emptyGalleryFields() : {}, status);
  if (request.method !== 'POST') return failure('unavailable', temporary, 405);
  const secret = request.headers.get('x-kgn-whatsapp-key') || '';
  if (!/^[0-9a-f]{64}$/.test(secret)) return failure('unauthorized', temporary, 403);
  const adminAction = action === 'catalog_admin' || action === 'catalog_add' || action === 'catalog_admin_menu';
  const bodyLimit = adminAction ? 12288 : 4096;
  if (Number(request.headers.get('content-length')) > bodyLimit) return failure('invalid', refresh, 413);

  try {
    const digest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))));
    const { data: bot, error: botError } = await db.from('kgn_whatsapp_pay_bot').select('id').eq('id', true).eq('key_digest', digest).maybeSingle();
    if (botError || !bot) return failure('unauthorized', temporary, 403);
    const raw = await request.text();
    if (raw.length > bodyLimit) return failure('invalid', refresh, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return failure('invalid', refresh, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return failure('invalid', refresh, 400);
    // Botbiz passes its own contact identity in a separate header. Free-text input only lives in the body.
    const phone = phoneNumber(request.headers.get('x-kgn-whatsapp-sender'));
    if (!phone) return failure('approval_required', blocked);
    if (action === 'order_status') {
      const command = body.order ?? request.headers.get('x-kgn-order-status-text');
      const number = typeof command === 'string' && command.length <= 80
        ? /^(?:(?:ORDER[ \t]+STATUS|ऑर्डर स्टेटस|पिछला ऑर्डर)[ \t]+)?#?([1-9][0-9]{4,14})$/i.exec(command.trim())?.[1]
        : undefined;
      if (!number) return reply('order_status_help', 'अपना ऑर्डर नंबर भेजें। उदाहरण: ORDER STATUS 10031।');
      const { data, error } = await db.from('kgn_orders').select('id,status,payment_status,whatsapp_delivery_pending')
        .eq('order_number', number).eq('phone', phone).maybeSingle();
      if (error) return reply('unavailable', temporary);
      if (!data) return reply('order_status_missing', 'इस WhatsApp नंबर पर यह ऑर्डर नहीं मिला। ऑर्डर में इस्तेमाल किए गए नंबर से दोबारा जाँचें।');
      const labels: Record<string, string> = {
        requested: 'ऑर्डर प्राप्त', confirmed: 'ऑर्डर पुष्टि हो गई', packed: 'पैक हो गया',
        shipped: 'कूरियर को दिया गया', out_for_delivery: 'डिलीवरी के लिए निकला',
        delivered: 'डिलीवरी पूरी', cancelled: 'रद्द', expired: 'ऑर्डर की अवधि समाप्त',
      };
      const status = labels[data.status] || 'स्थिति जाँचने के लिए टीम से बात करें';
      const paid = data.payment_status === 'paid' ? '\nभुगतान प्राप्त।' : '';
      let address = '';
      if (data.payment_status === 'paid' && ['confirmed', 'packed'].includes(data.status)) {
        const {data: form, error: formError} = await db.rpc('kgn_whatsapp_bill_form', {p_order: data.id});
        if (formError) return reply('unavailable', temporary);
        const label = form?.delivery_required ? 'डिलीवरी पता भरें' : form?.billing_required ? 'बिलिंग जानकारी दें' : '';
        if (label) address = '\n' + label + ': ' + await addressFormLink(data.id);
      }
      return reply('order_status_found', 'ऑर्डर #' + number + ' · ' + status + paid + address);
    }
    if (action === 'catalog_admin') {
      const details = body.details || request.headers.get('x-kgn-catalog-command');
      return reply('catalog_admin', await manageListing(db, phone, details, command => applyCatalogVisibility(command, phone)));
    }
    if (action === 'catalog_admin_menu') {
      return reply('catalog_admin', await manageAdminMenu(db, phone, body, command => applyCatalogVisibility(command, phone)));
    }
    if (action === 'catalog_add') return reply('catalog_admin', await addListing(db, phone, body));

    // The manifest stays read-only. The card action lets Botbiz insert a native CTA after each photo.
    if (galleryAction) {
      const cursor = body.cursor ?? '';
      const slot = body.slot;
      const cardCursor = sendGalleryCard && !purchaseGallery && Number.isInteger(slot) && slot >= 2 && slot <= 4;
      const validPage = typeof cursor === 'string' && (cursor === '' || cursor === 'page:start' ||
        (cursor.startsWith('page:') && uuid.test(cursor.slice(5))));
      const validCard = typeof cursor === 'string' && cursor.startsWith('card:') && uuid.test(cursor.slice(5));
      if (cardCursor ? !validCard : !validPage || (sendGalleryCard && slot !== 1)) {
        return failure('gallery_error', refresh, 400);
      }
      const eligibility = await approvedRetailers(phone);
      if (eligibility.error || !Array.isArray(eligibility.data)) {
        return failure('gallery_error', temporary, 503);
      }
      const approved = eligibility.data.length === 1;
      // Guests do not even select the rate or original-photo columns.
      let query = db.from('products').select(approved
        ? 'id,sku,name_hi,name_en,unit,size_options,size_rates,public_image_paths,wa_purchase_code'
        : 'id,public_image_paths').eq('published', true).order('id').limit(purchaseGallery ? 2 : 5);
      if (cardCursor || uuid.test(cursor.slice(5))) query = query.gt('id', cursor.slice(5));
      const { data, error } = await query;
      if (error || !Array.isArray(data)) return failure('gallery_error', temporary, 503);
      const gallery = buildGalleryResponse(purchaseGallery ? data.slice(0, 1) : data, approved, (path: string) =>
        db.storage.from('public-catalogue').getPublicUrl(path).data.publicUrl);
      if (action === 'gallery_send' || sendGalleryCard || photosFirst) {
        const workspaceKey = Deno.env.get('KGN_BOTBIZ_WORKSPACE_KEY');
        // Incomplete/invalid media never becomes a successful catalogue action.
        if (!workspaceKey || !gallery.fields.card_count || (!purchaseGallery && gallery.fields.missing_photo_count)) {
          return failure('gallery_error', galleryUnavailable);
        }
        const cards = sendGalleryCard ? gallery.fields.cards.slice(0, 1) : gallery.fields.cards;
        for (const [index, card] of cards.entries()) {
          // Stop if approval is revoked while a priced batch is being sent.
          // Guest captions were built without selecting any price columns.
          const current = await approvedRetailers(phone);
          if (current.error || !Array.isArray(current.data) || (approved && current.data.length !== 1)) {
            return failure('gallery_error', galleryUnavailable);
          }
          const caption = photosFirst ? (index + 1) + '. ' + card.button_body
            : sendGalleryCard ? card.button_body : card.caption;
          const accepted = purchaseList && approved
            ? await sendCatalogueChoice(workspaceKey, phone, card.image_url, caption, card.purchase_url)
            : await sendCataloguePhoto(workspaceKey, phone, card.image_url, caption);
          // A timeout may already have reached the provider: never retry a photo.
          if (!accepted) return failure('gallery_error', galleryUnavailable);
        }
        const current = await approvedRetailers(phone);
        if (current.error || !Array.isArray(current.data) || (approved && current.data.length !== 1)) {
          return failure('gallery_error', galleryUnavailable);
        }
      }
      if (purchaseList) {
        const rows = approved ? [] : gallery.fields.cards.map((card, index) => {
          const product = data[index];
          const title = product.name_hi || product.name_en || product.sku || 'डिज़ाइन';
          return {
            id: card.id,
            name: Array.from((index + 1) + '. ' + title).slice(0, 24).join(''),
            description: Array.from([product.sku, title].filter(Boolean).join(' · ')).slice(0, 72).join(''),
          };
        });
        if (gallery.fields.next_cursor) {
          rows.push({ id: gallery.fields.next_cursor, name: 'अगली फ़ोटो देखें', description: 'अगले डिज़ाइन की फ़ोटो खोलें' });
        }
        return reply('catalog', '', { data: [...rows, menuOption] });
      }
      if (photosFirst) {
        const selection = gallery.fields.cards.map(card => card.id);
        if (gallery.fields.next_cursor) selection.push(gallery.fields.next_cursor);
        return reply(gallery.state, gallery.message, { selection: selection.join('|'), button_url: gallery.fields.registration_url });
      }
      if (sendGalleryCard) {
        const hasMore = purchaseGallery ? data.length > 1 : gallery.fields.card_count > 1;
        if (purchaseGallery) {
          const card = gallery.fields.cards[0];
          return reply(gallery.state, gallery.message, {
            button_url: card.button_url,
            purchase_url: card.purchase_url,
            product_key: card.id,
            next_cursor: hasMore ? 'page:' + data[0].id : '',
          });
        }
        const nextCursor = hasMore ? (slot < 4 ? 'card:' : 'page:') + data[0].id : '';
        const card = gallery.fields.cards[0];
        return reply(gallery.state, gallery.message, {
          button_url: card.button_url,
          whatsapp_url: card.purchase_url,
          purchase_url: card.purchase_url,
          next_cursor: nextCursor,
        });
      }
      return reply(gallery.state, gallery.message, gallery.fields);
    }

    if (action === 'gallery_purchase_page_options') {
      const parts = typeof body.selection === 'string' ? body.selection.split('|') : [];
      const next = parts.at(-1)?.startsWith('page:') ? parts.pop() : undefined;
      const productIds = parts.map(listingProductId);
      if (!parts.length || parts.length > 4 || productIds.some(id => !id) || new Set(parts).size !== parts.length ||
          (next && next !== 'page:' + productIds.at(-1))) {
        return reply('gallery_error', refresh, { data: [menuOption] });
      }
      const eligibility = await approvedRetailers(phone);
      if (eligibility.error) return reply('gallery_error', temporary, { data: [menuOption] });
      const options = [];
      if (eligibility.data?.length === 1) {
        const {data, error} = await db.from('products').select('id,sku,name_hi,name_en').eq('published', true).in('id', productIds);
        if (error || !Array.isArray(data)) return reply('gallery_error', temporary, { data: [menuOption] });
        const byId = new Map(data.map(row => [row.id, row]));
        for (const [index, id] of productIds.entries()) {
          const row = byId.get(id);
          if (!row) continue;
          const title = row.name_hi || row.name_en || row.sku || 'डिज़ाइन';
          options.push({ id: parts[index], name: Array.from((index + 1) + '. ' + title).slice(0, 24).join(''),
            description: Array.from([row.sku, title].filter(Boolean).join(' · ')).slice(0, 72).join('') });
        }
      }
      if (next) options.push({id: next, name: 'अगली फ़ोटो देखें', description: 'अगले डिज़ाइन की फ़ोटो खोलें'});
      return reply('gallery_options', '', { data: [...options, menuOption] });
    }

    if (action === 'gallery_purchase_options') {
      const productId = typeof body.sku === 'string' ? listingProductId(body.sku) : undefined;
      if (!productId) return reply('gallery_error', refresh, { data: [menuOption] });
      const [{ data: product, error }, eligibility] = await Promise.all([
        findPublishedProduct(body.sku), approvedRetailers(phone),
      ]);
      const rows = [];
      if (!error && !eligibility.error && product && eligibility.data?.length === 1 && listVariants(body.sku, product).length) {
        rows.push({ id: body.sku, name: 'इस डिज़ाइन को खरीदें', description: 'साइज़, बंडल और पीस इसी चैट में चुनें' });
      }
      if (body.next === 'page:' + productId) {
        rows.push({ id: body.next, name: 'अगला डिज़ाइन देखें', description: 'अगले डिज़ाइन की फ़ोटो खोलें' });
      }
      return reply('gallery_options', '', { data: [...rows, menuOption] });
    }

    if (action === 'catalog_card') {
      // The Botbiz entry passes the inbound message through the existing SKU field.
      const purchaseCommand = body.purchase_command ?? body.sku;
      const purchase = readCataloguePurchase(purchaseCommand);
      const purchaseAttempt = typeof purchaseCommand === 'string' && /^\s*KGNSHOP\b/i.test(purchaseCommand);
      const sku = purchase ?? body.sku;
      const cartChoice = purchaseAttempt ? '' : typeof body.choice === 'string' ? body.choice : '';
      const unavailable = (message: string) => reply('catalog_notice', message, { product_key: '', cart_choice: cartChoice });
      if ((purchaseAttempt && !purchase) || !validProductKey(sku)) return unavailable(refresh);
      const [{ data: product, error }, eligibility] = await Promise.all([
        findPublishedProduct(sku, readShortPurchaseCode(purchase)), approvedRetailers(phone),
      ]);
      if (error || eligibility.error) return unavailable(temporary);
      if (!product) return unavailable(refresh);
      const approved = eligibility.data.length === 1;
      const { caption, cover } = catalogueCard(product, approved);
      const canOrder = approved && listVariants(sku, product).length > 0;
      const state = canOrder ? 'catalog_approved' : approved ? 'catalog_notice' : 'catalog_registration';
      const hint = canOrder ? 'साइज़ और पीस चुनकर WhatsApp पर ऑर्डर दें।'
        : approved ? 'इस डिज़ाइन के WhatsApp ऑर्डर के लिए हमारी टीम से बात करें।'
        : 'थोक भाव और ऑर्डर की सुविधा के लिए अपनी दुकान का रजिस्ट्रेशन करें। मंज़ूरी के बाद रजिस्टर WhatsApp नंबर से लौटें।';
      const key = Deno.env.get('KGN_BOTBIZ_WORKSPACE_KEY');
      const publicUrl = cover ? db.storage.from('public-catalogue').getPublicUrl(cover).data.publicUrl : '';
      const fields = { product_key: canOrder ? (purchase ? listingProductKey(product.id) : sku) : '', cart_choice: cartChoice };
      if (body.preview === true) return reply(state, caption + '\n\n' + hint, { ...fields, has_photo: !!cover, sender_configured: !!key });
      const sent = purchase ? true : await sendCataloguePhoto(key, phone, publicUrl, caption);
      return reply(state, sent ? hint : caption + '\n\n' + hint, fields);
    }

    if (action === 'catalog') {
      const pageSize = includeMenu ? 8 : 9;
      const cursor = typeof body.cursor === 'string' && body.cursor.startsWith('page:')
        ? body.cursor.slice(5) : '';
      let query = db.from('products').select('id,sku,name_hi,name_en')
        .eq('published', true).order('id').limit(pageSize + 1);
      if (uuid.test(cursor)) query = query.gt('id', cursor);
      const { data, error } = await query;
      if (error) return reply('unavailable', temporary, {}, 503);
      const rows = data.slice(0, pageSize).map(product => {
        const title = (product.name_hi || product.name_en || product.sku || 'डिज़ाइन').trim() || 'डिज़ाइन';
        const code = product.sku?.trim();
        return {
          id: listingProductKey(product.id),
          name: Array.from(title).slice(0, 24).join(''),
          description: code ? Array.from(code + ' · ' + title).slice(0, 72).join('') : '',
        };
      });
      if (data.length > pageSize) {
        rows.push({ id: 'page:' + data[pageSize - 1].id, name: 'अगले डिज़ाइन देखें', description: 'कैटलॉग का अगला पेज खोलें' });
      } else if (uuid.test(cursor) || rows.length === 0) {
        rows.push({ id: 'page:start', name: rows.length ? 'शुरू से देखें' : 'कैटलॉग फिर देखें',
          description: rows.length ? 'पहला पेज खोलें' : 'इस पेज पर अभी कोई डिज़ाइन नहीं है' });
      }
      if (includeMenu) rows.push(menuOption);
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
    if (action === 'delivery_status') {
      const {data,error} = await db.from('kgn_orders').select('id,order_number').eq('retailer_user_id',retailer.user_id)
        .eq('phone',phone).in('status',['confirmed','packed']).eq('payment_status','paid')
        .eq('whatsapp_delivery_pending',true).limit(2);
      if (error) return reply('unavailable',temporary,{},503);
      if (data.length > 1) return reply('delivery_ready','', { delivery_url: '', delivery_token: '' });
      if (data.length) {
        const {data:form,error:formError}=await db.rpc('kgn_whatsapp_bill_form',{p_order:data[0].id});
        if(formError)return reply('unavailable',temporary,{delivery_token:''},503);
        if(form?.state!=='ready')return reply('delivery_pending',temporary,{delivery_token:''});
        if(!form.billing_required&&form.saved_delivery){
          const token=await issueDeliveryChoice(await key,data[0].id,retailer.user_id,phone,form.saved_delivery);
          if(token)return reply('delivery_saved_choice',savedDeliveryMessage(data[0].order_number,retailer.contact_name,form.saved_delivery),{delivery_token:token});
        }
        const deliveryUrl = await addressFormLink(data[0].id);
        return reply(form.billing_required?'delivery_form_required':'delivery_ready',
          'ऑर्डर #'+data[0].order_number+' की डिलीवरी और बिलिंग जानकारी यहाँ पुष्टि करें:\n'+deliveryUrl,
          {delivery_url:deliveryUrl,delivery_token:''});
      }
      return reply('delivery_pending','इस नंबर पर पूरा डिलीवरी पता बाकी वाला भुगतान अभी नहीं मिला। भुगतान की पुष्टि मिलने पर «डिलीवरी पता» फिर भेजें।',{delivery_token:''});
    }
    if (action === 'delivery_chat_submit') {
      const result=await saveChatDelivery(db,await key,retailer.user_id,phone,body,deliveryInput);
      return reply(result.state,result.message);
    }
    if (action === 'delivery_submit') {
      const delivery = deliveryInput(body.address_form ?? body.details);
      const example = 'मोबाइल | पूरा पता | शहर | पिन भेजें। उदाहरण: 7900000000 | दुकान 12, खान मार्केट, बरदहिया बाज़ार | खलीलाबाद | 272175।';
      if (!delivery) return reply('delivery_retry', 'जानकारी सही क्रम में भेजें। ' + example);
      const {data, error} = await db.rpc('kgn_set_whatsapp_delivery', {
        p_retailer:retailer.user_id,p_sender:phone,p_order_suffix:delivery.suffix,p_address:delivery.address,
        p_city:delivery.city,p_pin:delivery.pin,p_delivery_phone:delivery.phone,
      });
      if (error) return reply('delivery_retry', temporary);
      if (data?.status==='delivery_saved') return reply('delivery_saved','ऑर्डर '+data.order+' का डिलीवरी पता और मोबाइल नंबर सेव हो गए।');
      if (data?.status==='choose_order') return reply('delivery_retry','एक से ज़्यादा भुगतान किए हुए ऑर्डर हैं। रसीद में दिया ऑर्डर कोड पहले लिखें। ऑर्डर कोड | '+example);
      return reply('delivery_pending','इस नंबर पर डिलीवरी पता बाकी वाला भुगतान अभी दर्ज नहीं मिला। भुगतान की पुष्टि आने पर «डिलीवरी पता» भेजें।');
    }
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
    if (action==='cart_options' || action==='cart_add') {
      const purchase = readCataloguePurchase(body.sku);
      const sku = purchase ?? body.sku;
      const shortPurchaseCode = readShortPurchaseCode(purchase);
      if (!validProductKey(sku)) return reply('invalid',refresh,{data:[]});
      let shared=await sharedCart(retailer.user_id);
      const supplied=await readBasket(await key,shopper,policy,body.cart,now,'cart');
      const storedRows=sharedRows(shared.lines);
      const nonce=sharedNonce(shared.revision);
      let cart=storedRows.length?{rows:storedRows,nonce,expires:now+7200,removal:supplied?.nonce===nonce?supplied.removal:undefined}:undefined;
      const liveToken=cart?await issueBasket(await key,shopper,policy,cart.rows,now,undefined,nonce,cart.removal):'cleared';
      const unavailableCart=false; // The shared database, not a contact token, owns the cart.
      async function saveRows(next: Row[]) {
        const result=await sharedCart(retailer.user_id,shared.revision,next);
        shared=result;
        const rows=sharedRows(result.lines);
        return {ok:result.state==='ready',token:rows.length?await issueBasket(await key,shopper,policy,rows,now,undefined,sharedNonce(result.revision)):'cleared'};
      }
      const removalPage = basketRemovalPage(body.choice);
      const expiredCartNotice = 'पिछला कार्ट अब उपलब्ध नहीं है। «नया कार्ट शुरू करें» चुनकर साइज़ और पीस दोबारा जोड़ें।';
      if (action==='cart_options') {
        if (unavailableCart) {
          const restart = { id: 'cart:clear', name: 'नया कार्ट शुरू करें', description: 'पिछला कार्ट अब उपलब्ध नहीं है' };
          return reply('cart_options', expiredCartNotice, {data: includeMenu ? [restart, menuOption] : [restart]});
        }
        if (cart && removalPage !== undefined) {
          const { data } = await db.from('products').select('id,sku,name_hi,name_en').in('id', cartProductIds(cart.rows));
          const products = new Map((data ?? []).map(product => [listingProductKey(product.id), product]));
          const options = basketRemovalOptions(cart, products, removalPage, includeMenu);
          return reply('cart_options', '', {data: includeMenu ? [...options, menuOption] : options});
        }
        const {data:product,error}=await findPublishedProduct(sku, shortPurchaseCode);
        if (error || (!product && !cart)) return reply('invalid',refresh,{data:[]});
        const options = basketOptions(sku, product ?? undefined, cart, body.choice, includeMenu);
        return reply('cart_options', '', {data: includeMenu ? [...options, menuOption] : options});
      }

      if (unavailableCart && body.choice !== 'cart:clear') {
        return reply('cart_open',expiredCartNotice,{cart_token:body.cart});
      }
      const token=cart?liveToken:'';
      if(shared.order && body.choice!=='cart:bill' && body.choice!=='cart:back' && body.choice!=='cart:designs')return reply('cart_open','ऑर्डर #'+shared.order.order_number+' का भुगतान बाकी है। आइटम सुरक्षित हैं। «एक साथ बिल देखें» से उसी भुगतान को खोलें।',{cart_token:liveToken});
      if(supplied && supplied.nonce!==nonce && body.choice!=='cart:bill' && body.choice!=='cart:back' && body.choice!=='cart:designs')return reply('cart_open','कार्ट ऐप या WhatsApp पर बदल चुका है। नया मेन्यू खोलकर फिर चुनें।',{cart_token:liveToken});
      const prompt='नया साइज़ जोड़ने या मात्रा बदलने के लिए इसी संदेश का «साइज़ व पीस चुनें» खोलें। नया कार्ट टोटल दिखने के बाद «एक साथ बिल देखें» चुनें।';
      if (removalPage !== undefined) {
        if (!cart) return reply('cart_open','कार्ट खाली है। साइज़ और पीस चुनें।',{cart_token:'cleared'});
        const selection=typeof body.choice==='string' ? basketRemovalSelection(cart,body.choice) : undefined;
        const selectedCount=(selection ?? cart.removal)?.length ?? 0;
        const updated=selection
          ? await issueBasket(await key,shopper,policy,cart.rows,now,undefined,cart.nonce,selection)
          : token;
        const instructions=selectedCount
          ? selectedCount+' आइटम चुने हैं। और चुनें या मेन्यू में «एक साथ हटाएँ» दबाएँ।'
          : 'नीचे का मेन्यू खोलें और हटाने वाले आइटम एक-एक करके चुनें। फिर «एक साथ हटाएँ» दबाएँ।';
        return reply('cart_open',instructions,{cart_token:updated});
      }
      const applyRemoval=body.choice==='cart:remove-apply';
      if (applyRemoval || (typeof body.choice==='string' && body.choice.startsWith('cart:remove:'))) {
        const rows=cart && (applyRemoval
          ? (cart.removal?.length ? cart.rows.filter((_,index)=>!cart.removal?.includes(index)) : undefined)
          : basketWithoutRow(cart,body.choice));
        if (!cart || !rows) {
          return reply('cart_open', cart ? 'यह आइटम अब कार्ट में नहीं है।' : 'कार्ट खाली है। साइज़ और पीस चुनें।',
            {cart_token: token || 'cleared'});
        }
        const saved=await saveRows(rows);
        if(!saved.ok)return reply('cart_open','कार्ट दूसरी जगह बदला है। नया मेन्यू खोलें।',{cart_token:saved.token});
        if (!rows.length) return reply('cart_open','चुने हुए आइटम हट गए। कार्ट अब खाली है।',{cart_token:saved.token});
        const bill = await priceCart(rows,retailer.user_id);
        const summary = bill ? basketSummary(bill) : 'बाकी आइटम कार्ट में हैं। उनमें से कुछ की उपलब्धता बदल गई है।';
        const updated = saved.token;
        return reply('cart_open',(cart.rows.length-rows.length)+' आइटम हटाए गए।\n\n'+summary+'\n\n'+prompt,{cart_token:updated});
      }
      if (body.choice==='cart:clear') {const saved=await saveRows([]);return reply('cart_open',saved.ok?'कार्ट खाली है। फिर से साइज़ और पीस चुनें।':'कार्ट दूसरी जगह बदला है। नया मेन्यू खोलें।',{cart_token:saved.token});}
      if (body.choice==='cart:designs') return reply('cart_designs','अगला डिज़ाइन चुनें।',{cart_token:token});
      if (body.choice === 'cart:back' || (typeof body.choice==='string' && /^cart:page:\d{1,2}$/.test(body.choice))) {
        const current = cart ? await priceCart(cart.rows,retailer.user_id) : undefined;
        const updated=body.choice==='cart:back' && cart?.removal?.length
          ? await issueBasket(await key,shopper,policy,cart.rows,now,undefined,cart.nonce)
          : token;
        return reply('cart_open',current?basketSummary(current)+'\n\n'+prompt:'साइज़ और पीस चुनें।',{cart_token:updated});
      }
      const quantityMode=basketQuantityMenu(body.choice);
      if (quantityMode) {
        if (!cart) return reply('cart_open','कार्ट खाली है। साइज़ और पीस चुनें।',{cart_token:'cleared'});
        const prompt=quantityMode[1]==='add'
          ? 'पहले वाले पीस कार्ट में रहेंगे। मेन्यू खोलकर और पीस चुनें।'
          : 'जिस साइज़ की मात्रा बदलनी है, उसके लिए नई कुल मात्रा चुनें।';
        return reply('cart_open',prompt,{cart_token:token});
      }
      if (body.choice==='cart:bill') {
        if (!cart) return reply('cart_open','कार्ट खाली है या उसकी अवधि पूरी हो गई। साइज़ और पीस चुनें।',{cart_token:''});
        const bill=shared.order?{subtotal:shared.subtotal_paise,quantity:shared.pieces,lines:shared.lines.map((l:any)=>({...l,name:l.name||'डिज़ाइन',rate:l.expected_unit_paise}))}:await priceCart(cart.rows,retailer.user_id);
        if (!bill) return reply('cart_open','कार्ट में कुछ चुने पीस अभी उपलब्ध नहीं हैं। «आइटम हटाएँ» से चयन बदलें।',{cart_token:token});
        const billToken=await issueBasket(await key,shopper,policy,cart.rows,now,bill.subtotal,cart.nonce);
        const review=paymentReview(billToken,body.confirmation_mode==='button');
        // Present each design and size once when customers combine different pack choices.
        // Keep the underlying order lines and their bundle breakdown for stock and payment.
        const bySize = new Map<string, {name: string; size: string; rate: number; pieces: number}>();
        for (const row of bill.lines) {
          const key = row.id + ':' + row.size;
          const current = bySize.get(key);
          const pieces = row.pieces * row.bundles;
          if (current) current.pieces += pieces;
          else bySize.set(key, {name: row.name, size: row.size, rate: row.rate, pieces});
        }
        const sized = [...bySize.values()];
        const total = 'कुल '+bill.quantity+' पीस · देय '+rupees(bill.subtotal);
        const delivery = '\nभुगतान की पुष्टि के बाद पूरा डिलीवरी पता और मोबाइल नंबर दें। डिलीवरी शुल्क कूरियर को अलग दें।';
        const detailed = ['आपके कार्ट का बिल', ...sized.map(row =>
          row.name+' · '+row.size+' · '+row.pieces+' पीस × '+rupees(row.rate)+' = '+rupees(row.pieces*row.rate)),
          total, delivery, '\n'+review.instruction].join('\n');
        let message = detailed;
        if (body.confirmation_mode==='button' && message.length>1024) {
          // Botbiz places this text in a WhatsApp interactive list with a 1024-character body.
          const compact = ['आपके कार्ट का बिल', ...sized.map(row =>
            row.name.trim().slice(0, 14)+' · '+row.size+' × '+row.pieces+' · '+rupees(row.pieces*row.rate)),
            total, delivery, '\n'+review.instruction].join('\n');
          message = compact.length<=1024 ? compact : [
            'आपके कार्ट का बिल · '+sized.length+' डिज़ाइन–साइज़ चयन',
            total, 'आइटम देखने या बदलने के लिए «बिल के विकल्प» खोलें।', delivery, '\n'+review.instruction,
          ].join('\n');
        }
        return reply('review',message,{...review.fields,cart_token:token});
      }
      const edited=typeof body.choice==='string' ? basketQuantitySelection.exec(body.choice) : null;
      if (edited && edited[2]!==cart?.nonce) {
        return reply('cart_open','कार्ट बदल चुका है। नया मेन्यू खोलकर मात्रा चुनें।',{cart_token:token});
      }
      const row=rowFromVariant(sku,edited ? edited[3] : body.choice);
      if (!row) return reply('cart_open','साइज़ और पीस फिर चुनें।',{cart_token:token});
      const {data:product,error}=await findPublishedProduct(sku, shortPurchaseCode);
      if (error || !product) return reply('cart_open',refresh,{cart_token:token});
      row.sku=listingProductKey(product.id);
      const sameSize=(r:Row)=>r.sku===row.sku&&r.size===row.size;
      const sameBundle=(r:Row)=>sameSize(r)&&r.pack===row.pack&&r.pieces===row.pieces;
      const current=cart?.rows??[];
      const add=edited?.[1]==='add';
      const previous=current.find(sameBundle);
      const matching=current.filter(sameSize);
      if (add && previous) row.bundles=(previous.bundles??1)+1;
      const rows=[...current.filter(r=>!(add?sameBundle(r):sameSize(r))),row]
        .sort((a,b)=>a.sku.localeCompare(b.sku)||a.size.localeCompare(b.size)||a.pack-b.pack||a.pieces-b.pieces);
      const bill=await priceCart(rows,retailer.user_id);
      if (!bill) return reply('cart_open','चुना माल अभी उपलब्ध नहीं है या कार्ट की सीमा पूरी हो गई है। दूसरा विकल्प चुनें।',{cart_token:token});
      const same=!add && matching.length===1 && previous && (previous.bundles??1)===1;
      const notice=add?row.pieces+' पीस और जोड़े गए।\n\n'
        : same?'यह साइज़ और मात्रा पहले से कार्ट में हैं।\n\n'
        : edited?.[1]==='set'?'इस साइज़ की मात्रा '+row.pieces+' पीस कर दी गई।\n\n':'';
      const saved=await saveRows(rows);
      return reply('cart_open',saved.ok?notice+basketSummary(bill)+'\n\n'+prompt:'कार्ट दूसरी जगह बदला है। नया मेन्यू खोलें।',{cart_token:saved.token});
    }

    const confirmed = action === 'confirm' && typeof body.confirmation === 'string' && typeof body.quote_token === 'string' &&
      body.confirmation.trim().toUpperCase() === confirmationCode(body.quote_token);
    const multi = confirmed ? await readBasket(await key,shopper,policy,body.quote_token,now,'bill') : undefined;
    if(confirmed){
      const shared=await sharedCart(retailer.user_id);
      if(shared.order){
        const link=allowedPaymentURL(shared.order.payment_url);
        return reply(link?'payment_ready':'payment_pending','ऑर्डर '+shared.order.order_number+' · देय '+rupees(shared.subtotal_paise)+'। उसी ऑर्डर का भुगतान खोलें।',{order_id:shared.order.id,payment_url:link});
      }
      if(multi){
        const currentLines=shared.lines.map(({id,size,pack,pieces,bundles}:any)=>({id,size,pack,pieces,bundles}));
        if(multi.nonce!==sharedNonce(shared.revision)||JSON.stringify(sharedLines(multi.rows))!==JSON.stringify(currentLines))return reply('invalid',refresh);
      }
    }
    const quote = confirmed && !multi ? await verifyQuote(await key, shopper, policy, body.quote_token, now) : undefined;
    const selection = action === 'quote' ? selectionFrom(body.variant, body.delivery) : quote;
    if (!selection && !multi) return reply('invalid', refresh);

    if (selection && !quote && !multi) {
      const { data: product, error: productError } = await findPublishedProduct(selection.sku);
      if (productError) return reply('unavailable', temporary, {}, 503);
      const price = product && pricedSelection(product, selection);
      if (!product || !price) return reply('invalid', refresh);
      const quoteToken = await signQuote(await key, shopper, policy, selection, price.subtotal, now);
      const review=paymentReview(quoteToken,body.confirmation_mode==='button');
      return reply('review', `${product.name_hi || product.name_en} ${product.sku ? `(${product.sku})` : ''}\nसाइज़ ${selection.size} · ${selection.pack} पीस वाला बंडल · हर बंडल में चुने ${selection.pieces} पीस\n${selection.bundles} बंडल · कुल ${price.quantity} पीस × ${rupees(price.ratePaise)} · देय ${rupees(price.subtotal)}\n\nडिलीवरी रजिस्टर दुकान के पते पर होगी (${city}, पिन ${selection.pin})। डिलीवरी शुल्क कूरियर को अलग दें। पुष्टि पर ऑर्डर की सूचना और रसीद इसी WhatsApp पर आएगी।\n\n${review.instruction}`, review.fields);
    }

    // The existing checkout owns stock reservation, repricing, deduplication and payment reconciliation.
    const order = multi ?? quote;
    const subtotal = order?.subtotal;
    if (!order || !subtotal) return reply('invalid',refresh);
    const privateToken = await checkoutKey(await key, shopper, order);
    const trackingHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(privateToken))));
    const { data: existing, error: existingError } = await db.from('kgn_orders').select('id,order_number')
      .eq('tracking_hash', `\\x${trackingHash}`).eq('retailer_user_id', retailer.user_id).eq('phone', phone)
      .eq('subtotal_paise', subtotal).maybeSingle();
    if (existingError) return reply('unavailable', temporary, {}, 503);
    let orderId = existing?.id;
    if (!orderId) {
      let lines;
      if (multi) {
        const cartBill=await priceCart(multi.rows,retailer.user_id);
        if (!cartBill || cartBill.subtotal!==subtotal) return reply('invalid',refresh);
        lines=cartBill.lines.map(({name,rate,...line})=>line);
      } else if (selection) {
        const {data:product,error:productError}=await findPublishedProduct(selection.sku);
        if (productError) return reply('unavailable',temporary,{},503);
        if (!product) return reply('invalid',refresh);
        lines=[{id:product.id,size:selection.size,pack:selection.pack,pieces:selection.pieces,bundles:selection.bundles}];
      } else return reply('invalid',refresh);
      const params = {
        p_lines: lines,
        p_token: privateToken, p_policy: policy, p_expected_subtotal: subtotal,
        p_retailer: retailer.user_id,
      };
      const buyer = { name:buyerName,phone,address,city };
      const { data: prepared, error: orderError } = multi
        ? await db.rpc('kgn_prepare_whatsapp_cart', {...params, p_buyer:buyer})
        : await db.rpc('kgn_prepare_retailer_checkout', {...params, p_buyer:{...buyer,pincode:selection?.pin}, p_phone_user:null});
      if (orderError) return reply('invalid', refresh);
      if(prepared?.shared_existing){const link=allowedPaymentURL(prepared.url);return reply(link?'payment_ready':'payment_pending','ऑर्डर '+prepared.order_number+' · देय '+rupees(prepared.amount)+'। उसी ऑर्डर का भुगतान खोलें।',{order_id:prepared.id,payment_url:link});}
      orderId = prepared?.id;
    }
    if (typeof orderId !== 'string' || !uuid.test(orderId)) return reply('invalid', refresh);

    const orderDetails = existing ?? (await db.from('kgn_orders').select('order_number')
      .eq('id', orderId).eq('retailer_user_id', retailer.user_id).eq('phone', phone).maybeSingle()).data;
    const orderReference = orderDetails?.order_number ?? orderId.slice(-8);

    const { error: consentError } = await db.from('kgn_orders').update({ whatsapp_receipt_consent_at: new Date().toISOString() })
      .eq('id', orderId).eq('retailer_user_id', retailer.user_id).eq('phone', phone).is('whatsapp_receipt_consent_at', null);
    if (consentError) return reply('payment_pending', `ऑर्डर ${orderReference} दर्ज है। भुगतान तैयार करने में थोड़ी देर लगी। इसी ऑर्डर पर फिर कोशिश करें।`, { order_id: orderId });

    const response = await fetch(`${url}/functions/v1/kgn-checkout`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${serviceKey}`, 'x-kgn-checkout-source': 'whatsapp' },
      body: JSON.stringify({ id: orderId, token: privateToken }),
    }).catch(() => null);
    const payment = response?.ok ? await response.json().catch(() => null) : null;
    if (payment?.id === orderId && payment.paid) return reply('paid', `ऑर्डर ${orderReference} का भुगतान दर्ज है।`, { order_id: orderId });
    const link = payment?.id === orderId && payment.amount === subtotal ? allowedPaymentURL(payment.url) : '';
    if (!link) return reply('payment_pending', `ऑर्डर ${orderReference} दर्ज है। भुगतान लिंक के लिए इसी ऑर्डर पर फिर कोशिश करें या टीम से बात करें।`, { order_id: orderId });
    return reply('payment_ready', 'ऑर्डर '+orderReference+' · देय '+rupees(subtotal)+
      '। डिलीवरी शुल्क कूरियर को अलग दें।'+(multi?'\n\nभुगतान के बाद नीचे «डिलीवरी पता दें» दबाएँ।':''), { order_id: orderId, payment_url: link });
  } catch {
    return failure('unavailable', temporary, 503);
  }
});
