import { decode, encode } from 'npm:jpeg-js@0.4.4';
import { PNG } from 'npm:pngjs@7.0.0';
import { Buffer } from 'node:buffer';

const photoHost = 'botbiz.sfo3.cdn.digitaloceanspaces.com';
const inputLimit = 5 * 1024 * 1024;
const outputLimit = 2 * 1024 * 1024;

export function botbizPhotoURL(value: unknown): URL | undefined {
  if (typeof value === 'string' && value.trim().startsWith('{')) {
    try { value = JSON.parse(value); } catch { return; }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const photo = value as Record<string, unknown>;
    value = photo.url ?? photo.mediaUrl ?? photo.media_url ?? photo.link;
  }
  if (typeof value !== 'string' || value.length > 1200) return;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.hostname !== photoHost || url.port || url.username || url.password ||
        !/^\/uploads\/[a-z0-9._/-]+\.(?:jpe?g|png)$/i.test(url.pathname)) return;
    return url;
  } catch {
    return;
  }
}

export async function cleanJpeg(url: URL) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  const stream = response.body;
  if (!response.ok || !stream || Number(response.headers.get('content-length')) > inputLimit) {
    await stream?.cancel();
    throw Error('Image unavailable');
  }
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > inputLimit) throw Error('Image above input limit');
      parts.push(next.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const photo = new Uint8Array(length);
  let offset = 0;
  for (const chunk of parts) {
    photo.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const original = decodePhoto(photo);
  const scale = Math.min(1, 1600 / Math.max(original.width, original.height));
  const width = Math.max(1, Math.round(original.width * scale));
  const height = Math.max(1, Math.round(original.height * scale));
  const data = scale === 1 ? original.data : new Uint8Array(width * height * 4);
  if (scale < 1) {
    for (let y = 0; y < height; y++) {
      const sourceY = Math.min(original.height - 1, Math.floor(y / scale));
      for (let x = 0; x < width; x++) {
        const sourceX = Math.min(original.width - 1, Math.floor(x / scale));
        const start = (sourceY * original.width + sourceX) * 4;
        data.set(original.data.subarray(start, start + 4), (y * width + x) * 4);
      }
    }
  }
  const jpeg = encode({ width, height, data }, 82).data;
  if (jpeg.byteLength > outputLimit) throw Error('Image above storage limit');
  return jpeg;
}

function decodePhoto(photo: Uint8Array) {
  if (photo[0] === 0xff && photo[1] === 0xd8 && photo[2] === 0xff) {
    return decode(photo, { useTArray: true, tolerantDecoding: false, maxResolutionInMP: 16, maxMemoryUsageInMB: 112 });
  }
  const bytes = Buffer.from(photo);
  if (photo.length < 33 || !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
      bytes.toString('ascii',12,16) !== 'IHDR' || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 12_000_000) {
    throw Error('Invalid PNG or JPEG');
  }
  const png = PNG.sync.read(bytes);
  // The app flattens transparency onto white before saving JPEGs.
  for (let offset = 0; offset < png.data.length; offset += 4) {
    const opacity = png.data[offset+3] / 255;
    if (opacity === 1) continue;
    for (let channel = 0; channel < 3; channel++) {
      png.data[offset+channel] = Math.round(png.data[offset+channel] * opacity + 255 * (1 - opacity));
    }
    png.data[offset+3] = 255;
  }
  return png;
}

const owner = '7905275441';
const originalBucket = 'product-photos';
const publicBucket = 'public-catalogue';
const sizes = new Set(['0-0','16-18','20-20','20-24','26-30','32-34','32-36','38-40','32-32',
  '20-30','22-32','28-32','32-40','34-36','S','M','L','XL','XXL','XXXL','4XL']);
const categories = new Set(['ladies','gents','kids']);
const units = new Set(['piece','set','dozen']);
const skuPattern = /^[A-Z0-9][A-Z0-9 ._-]{0,39}$/;
const moneyPattern = /^\d{1,8}(?:\.\d{1,2})?$/;
const locked = 'एडमिन पैनल में WhatsApp कैटलॉग की 15 मिनट की अनुमति चालू करें।';
const temporary = 'सेव की पुष्टि नहीं मिली। दोबारा भेजने से पहले SKU की स्थिति जाँचें।';
const syntax = 'NEW | SKU | kids | हिन्दी नाम | English name | اردو نام | हिन्दी विवरण | English description | اردو تفصیل | 20-24=245/280,32-34=260 | 3,6 | piece | new,featured';
const rules = 'भाव का क्रम Selling/Actual है। Actual, विवरण और टैग खाली छोड़ सकते हैं, उनके | रखें। कैटेगरी ladies/gents/kids और यूनिट piece/set/dozen है।';
const guide = 'KGN ADD से NEW या PHOTO | SKU | ORIGINAL भेजें और फ़ोटो लगाएँ। सार्वजनिक फ़ोटो के लिए PHOTO | SKU | PUBLIC | YES लिखें। YES का मतलब आपने जाँच लिया है कि उसमें भाव नहीं है।\nKGN LISTING से NEW/EDIT, STATUS SKU, COVER SKU 2, REMOVE SKU ORIGINAL 2, COPY SKU 1 YES, STOCK SKU 24, DIKHAO SKU या HATAO SKU भेजें। NEW ड्राफ़्ट बनाता है।';

type Store = ReturnType<typeof import('npm:@supabase/supabase-js@2.117.2').createClient>;
type Item = {
  id: string; updated_at: string; published: boolean; image_paths: string[];
  public_image_paths: string[]; name_hi: string; name_en: string; name_ur: string;
  stock_qty: number | null; is_new: boolean; is_featured: boolean;
};
type Result = { status: string; item?: Item; balance?: number };
type Input = { details?: unknown; photo?: unknown };

function message(value: unknown) {
  return typeof value === 'string' && value.length <= 1900 ? value.trim() : '';
}

export function listingDetails(value: unknown) {
  const [kind, rawSku, group, name_hi, name_en, name_ur, desc_hi, desc_en, desc_ur, prices, pack, unit, tags, ...rest] =
    message(value).split('|').map(part => part.trim());
  const action = kind?.toLowerCase(), sku = rawSku?.toUpperCase(), category = group?.toLowerCase(), rateUnit = unit?.toLowerCase();
  if ((action !== 'new' && action !== 'edit') || !skuPattern.test(sku || '') || !categories.has(category) ||
      !units.has(rateUnit) || tags === undefined || rest.length) return;
  if ([name_hi, name_en, name_ur].some(name => !name || [...name].length > 100 || /[\r\n<>]/.test(name)) ||
      [desc_hi, desc_en, desc_ur].some(desc => [...desc].length > 300 || /[<>]/.test(desc))) return;
  if (!/^[3-6](?:\s*,\s*[3-6]){0,3}$/.test(pack)) return;
  const pack_options = pack.split(',').map(Number).sort((a, b) => a - b);
  if (new Set(pack_options).size !== pack_options.length) return;
  const flags = tags.toLowerCase().split(',').map(tag => tag.trim()).filter(Boolean);
  if (flags.some(flag => flag !== 'new' && flag !== 'featured')) return;

  const size_rates: Record<string, number> = {};
  const size_original_rates: Record<string, number> = {};
  for (const part of prices.split(',')) {
    const [rawSize, selling, actual, extra] = part.trim().split(/[=/]/).map(field => field.trim());
    const size = rawSize.toUpperCase();
    const price = Number(selling);
    if (!sizes.has(size) || Object.hasOwn(size_rates, size) || extra !== undefined ||
        !moneyPattern.test(selling || '') || price <= 0 || price > 99999999) return;
    size_rates[size] = price;
    if (actual) {
      const original = Number(actual);
      if (!moneyPattern.test(actual) || original < price || original > 99999999) return;
      size_original_rates[size] = original;
    }
  }
  return { action, sku, row: { category, name_hi, name_en, name_ur, desc_hi, desc_en, desc_ur,
    unit: rateUnit, size_options: Object.keys(size_rates), pack_options, size_rates, size_original_rates,
    rate: Math.min(...Object.values(size_rates)), is_new: flags.includes('new'), is_featured: flags.includes('featured'),
  } };
}

async function callDraft(db: Store, sku: string, action: string, data: object): Promise<Result> {
  const result = await db.rpc('kgn_whatsapp_catalog_draft', { p_phone: owner, p_sku: sku, p_action: action, p_data: data });
  if (result.error) return { status: action === 'stock' && (result.error.code === '22023' || result.error.code === '23514') ? 'stock_rejected' : 'unknown' };
  return result.data ?? { status: 'unknown' };
}

function outcome(result: Result, sku: string) {
  switch (result.status) {
    case 'draft_saved': return sku + ' का ड्राफ़्ट सेव है। फ़ोटो जोड़ने या Publish करने के लिए KGN ADMIN से अपना विकल्प चुनें।';
    case 'edited': return sku + ' की जानकारी सेव हो गई।';
    case 'photos_saved': return sku + ' की फ़ोटो सेव हो गईं। स्थिति देखने के लिए KGN ADMIN में लिस्टिंग की स्थिति चुनें।';
    case 'stock_saved': return sku + ' का शुरुआती स्टॉक Inventory में दर्ज हो गया। कुल ' + result.balance + '।';
    case 'stock_rejected': return 'स्टॉक पहले से दर्ज है या मात्रा सही नहीं है। बदलाव के लिए ऐप का Inventory खोलें।';
    case 'duplicate': return sku + ' एक नया SKU होना चाहिए। मौजूदा SKU बदलने के लिए EDIT इस्तेमाल करें।';
    case 'missing': return sku + ' कैटलॉग में नहीं मिला।';
    case 'photo_required': return 'Publish करने के लिए कम से कम एक असली फ़ोटो रखें। हटाने से पहले HATAO इस्तेमाल करें।';
    case 'stale': return 'इस लिस्टिंग में अभी बदलाव हुआ है। STATUS देखकर फिर कोशिश करें।';
    case 'locked': return locked;
    case 'invalid': return 'जानकारी जाँचें और फिर भेजें। उदाहरण\n' + syntax + '\n' + rules;
    default: return temporary;
  }
}

async function checkAccess(db: Store, phone: string) {
  if (phone !== owner) return 'यह विकल्प इस नंबर के लिए उपलब्ध नहीं है।';
  const permit = await db.rpc('kgn_can_add_whatsapp_catalog_product', { p_phone: phone });
  return permit.error ? temporary : permit.data === true ? '' : locked;
}

function photoList(item: Item) {
  return {
    original: [...item.image_paths],
    public: [...item.public_image_paths],
    expected: item.updated_at,
  };
}

async function storePhoto(
  db: Store, sku: string, bucket: string, data: Uint8Array, save: (path: string) => Promise<Result>,
) {
  const path = 'products/' + crypto.randomUUID() + '.jpg';
  const storage = db.storage.from(bucket);
  const upload = await storage.upload(path, data, { contentType: 'image/jpeg', cacheControl: '3600', upsert: false });
  if (upload.error) return 'फ़ोटो क्लाउड में सेव नहीं हो सकी। फिर कोशिश करें।';
  const result = await save(path).catch(() => ({ status: 'unknown' }));
  if (['draft_saved','photos_saved'].includes(result.status)) return outcome(result,sku);
  // A lost response may have happened after saving. Never delete an image then.
  if (result.status !== 'unknown') await storage.remove([path]).catch(() => {});
  return outcome(result,sku);
}

export async function addListing(db: Store, phone: string, input: Input) {
  const denial = await checkAccess(db,phone);
  if (denial) return denial;
  const command = message(input.details);
  const fields = command.split('|').map(part => part.trim().toUpperCase());
  const [kind, sku, target, confirmed] = fields;
  const listing = listingDetails(command);
  if (kind === 'PHOTO') {
    if (!skuPattern.test(sku || '') || !((target === 'ORIGINAL' && fields.length === 3) ||
        (target === 'PUBLIC' && confirmed === 'YES' && fields.length === 4))) return guide;
  } else if (listing?.action !== 'new') {
    return outcome({status:'invalid'},sku);
  }
  const url = botbizPhotoURL(input.photo);
  if (!url) return 'JPG या PNG फ़ोटो WhatsApp में फ़ोटो के रूप में भेजें। फिर KGN ADD से कोशिश करें।';
  if (listing) {
    const found = await callDraft(db, listing.sku, 'get', {});
    if (found.status !== 'missing') return outcome(found.status === 'found' ? {status:'duplicate'} : found, listing.sku);
    let image: Uint8Array;
    try { image = await cleanJpeg(url); } catch { return 'फ़ोटो पढ़ी नहीं जा सकी। दूसरी JPG या PNG फ़ोटो भेजें।'; }
    return storePhoto(db, listing.sku, originalBucket, image, path =>
      callDraft(db,listing.sku,'new',{...listing.row,original:[path]}));
  }

  const found = await callDraft(db,sku,'get',{});
  if (!found.item) return outcome(found,sku);
  const photos = photoList(found.item);
  const gallery = target === 'PUBLIC' ? photos.public : photos.original;
  if (gallery.length >= 4) return 'इस गैलरी में 4 फ़ोटो हैं। KGN LISTING में REMOVE से एक फ़ोटो हटाएँ।';
  let image: Uint8Array;
  try { image = await cleanJpeg(url); } catch { return 'फ़ोटो पढ़ी नहीं जा सकी। दूसरी JPG या PNG फ़ोटो भेजें।'; }
  return storePhoto(db, sku, target === 'PUBLIC' ? publicBucket : originalBucket, image, path => {
    gallery.push(path);
    return callDraft(db,sku,'photos',photos);
  });
}

export async function manageListing(db: Store, phone: string, value: unknown, setVisibility: (visibility: string) => Promise<string>) {
  const denial = await checkAccess(db,phone);
  if (denial) return denial;
  const command = message(value);
  if (/^(?:HELP\s+EN)$/i.test(command)) return 'Use KGN ADD to save a draft with an original JPG, then KGN LISTING → STATUS, COVER, REMOVE, COPY, STOCK, DIKHAO or HATAO. Rates go in the pricing fields only. NEW / EDIT format:\n' + syntax;
  if (/^(?:HELP\s+UR)$/i.test(command)) return 'اصل JPG کے ساتھ مسودہ بنانے کے لیے KGN ADD بھیجیں۔ پھر KGN LISTING کے ذریعے DIKHAO سے شائع یا HATAO سے چھپائیں۔ نئی یا موجودہ لسٹنگ کا فارم:\n' + syntax;
  if (/^(?:HELP|मदद)?$/i.test(command)) return guide + '\n\n' + syntax + '\n' + rules;
  const details = listingDetails(command);
  if (details) return outcome(await callDraft(db,details.sku,details.action,details.row),details.sku);
  if (/^(?:DIKHAO|HATAO)\s+/i.test(command)) return setVisibility(command);

  const simple = /^(STATUS) (.+)$/i.exec(command);
  const numbered = /^(COVER|COPY|REMOVE|STOCK) (.+?) (?:(ORIGINAL|PUBLIC) )?(\d{1,8})(?: (YES))?$/i.exec(command);
  if (!simple && !numbered) return guide + '\n\n' + syntax + '\n' + rules;
  const [ , verb, rawSku, rawGallery, rawNumber, confirmed] = (simple || numbered)!;
  const sku = rawSku.toUpperCase(), action = verb.toUpperCase(), number = Number(rawNumber);
  if (!skuPattern.test(sku)) return guide;
  if (action === 'STOCK') {
    if (rawGallery || confirmed || !Number.isInteger(number) || number < 0 || number > 10_000_000) return 'शुरुआती स्टॉक के लिए STOCK SKU 24 जैसे लिखें।';
    return outcome(await callDraft(db,sku,'stock',{quantity:number,action:'opening',note:'WhatsApp catalogue'}),sku);
  }
  const found = await callDraft(db,sku,'get',{});
  if (!found.item) return outcome(found,sku);
  const { item } = found;
  if (action === 'STATUS') return [
    sku + (item.published ? ' · Published' : ' · Draft'), item.name_hi, item.name_en, item.name_ur,
    'Original फोटो ' + item.image_paths.length + '/4 · Public फोटो ' + item.public_image_paths.length + '/4',
    'स्टॉक ' + (item.stock_qty ?? 'दर्ज नहीं') + (item.is_new ? ' · New Arrival' : '') + (item.is_featured ? ' · Featured' : ''),
  ].join('\n');

  const photos = photoList(item);
  const gallery = rawGallery?.toUpperCase() === 'PUBLIC' ? photos.public : photos.original;
  const index = number - 1;
  if (index < 0 || !gallery[index]) return 'यह फ़ोटो नंबर नहीं मिला। STATUS में गैलरी की संख्या जाँचें।';
  if (action === 'COPY') {
    if (rawGallery || confirmed?.toUpperCase() !== 'YES') return 'बिना भाव वाली Original फ़ोटो जाँचें। फिर COPY ' + sku + ' ' + number + ' YES भेजें।';
    if (photos.public.length >= 4) return 'Public गैलरी में 4 फ़ोटो हैं। पहले एक हटाएँ।';
    const { data, error } = await db.storage.from(originalBucket).download(gallery[index]);
    if (!data || error || data.type !== 'image/jpeg' || data.size > outputLimit) return 'Original फ़ोटो नहीं मिली। अलग Public फ़ोटो भेजें।';
    return storePhoto(db,sku,publicBucket,new Uint8Array(await data.arrayBuffer()),path => {
      photos.public.push(path);
      return callDraft(db,sku,'photos',photos);
    });
  }
  const [selected] = gallery.splice(index,1);
  if (action === 'COVER') gallery.unshift(selected);
  return outcome(await callDraft(db,sku,'photos',photos),sku);
}


type AdminMenuInput = Input & { choice?: unknown; photo_choice?: unknown };
const menuRetry = 'KGN ADMIN भेजें और मेन्यू से अपना काम चुनें।';
const skuPrompt = 'सही SKU भेजें, जैसे KGN-005। ' + menuRetry;
const adminMenuActions = new Map([
  ['लिस्टिंग की स्थिति','STATUS'], ['प्रकाशित करें','DIKHAO'], ['लिस्टिंग छिपाएँ','HATAO'],
]);
const adminPhotoActions = new Map([
  ['Original कवर चुनें','COVER ORIGINAL'], ['Public कवर चुनें','COVER PUBLIC'],
  ['Original फ़ोटो हटाएँ','REMOVE ORIGINAL'], ['Public फ़ोटो हटाएँ','REMOVE PUBLIC'],
]);

export async function manageAdminMenu(
  db: Store, phone: string, input: AdminMenuInput, setVisibility: (visibility: string) => Promise<string>,
) {
  if (phone !== owner) return 'खरीदारी के विकल्प देखने के लिए Hi भेजें।';
  const choice = message(input.choice).normalize('NFC');
  const details = message(input.details);
  const run = (command: string) => manageListing(db, phone, command, setVisibility);

  if (choice === 'नया ड्राफ़्ट बनाएँ' || choice === 'जानकारी बदलें') {
    const verb = choice === 'नया ड्राफ़्ट बनाएँ' ? 'NEW' : 'EDIT';
    const command = verb + ' | ' + details.replace(/^(?:NEW|EDIT)\s*\|\s*/i, '');
    if (!listingDetails(command)) {
      return 'जानकारी अधूरी है या फ़ॉर्मेट गलत है। ' + menuRetry + '\n\n' + syntax.replace('NEW | ', '') + '\n' + rules;
    }
    return run(command);
  }

  const [sku, argument, confirmation, ...extra] = details.split('|').map(value => value.trim().toUpperCase());
  const action = adminMenuActions.get(choice);
  if (action) return skuPattern.test(sku) && argument === undefined ? run(action + ' ' + sku) : skuPrompt;
  if (choice === 'शुरुआती स्टॉक') {
    if (!skuPattern.test(sku) || !/^\d{1,8}$/.test(argument || '') || confirmation !== undefined) {
      return 'SKU और शुरुआती स्टॉक भेजें, जैसे KGN-005 | 24। ' + menuRetry;
    }
    return run('STOCK ' + sku + ' ' + argument);
  }
  if (choice !== 'फ़ोटो के विकल्प') return menuRetry;
  if (!skuPattern.test(sku)) return skuPrompt;

  const photoChoice = message(input.photo_choice).normalize('NFC');
  if (photoChoice === 'Original फ़ोटो जोड़ें' || photoChoice === 'Public फ़ोटो जोड़ें') {
    const isPublic = photoChoice === 'Public फ़ोटो जोड़ें';
    if (confirmation !== undefined || (isPublic ? argument !== 'YES' : argument !== undefined)) {
      return (isPublic ? 'बिना भाव वाली फ़ोटो की पुष्टि करें। उदाहरण KGN-005 | YES। ' : 'केवल SKU भेजें, जैसे KGN-005। ') + menuRetry;
    }
    const target = isPublic ? 'PUBLIC | YES' : 'ORIGINAL';
    return addListing(db, phone, { details: 'PHOTO | ' + sku + ' | ' + target, photo: input.photo });
  }
  if (!/^[1-4]$/.test(argument || '') || extra.length) {
    return 'SKU और फ़ोटो का नंबर भेजें, जैसे KGN-005 | 2। ' + menuRetry;
  }
  if (photoChoice === 'Public में कॉपी करें') {
    if (confirmation !== 'YES') return 'फ़ोटो में भाव जाँचकर SKU, नंबर और YES भेजें, जैसे KGN-005 | 2 | YES। ' + menuRetry;
    return run('COPY ' + sku + ' ' + argument + ' YES');
  }
  const photoAction = adminPhotoActions.get(photoChoice);
  if (!photoAction || confirmation !== undefined) return menuRetry;
  const [verb, gallery] = photoAction.split(' ');
  return run([verb, sku, gallery, argument].join(' '));
}
