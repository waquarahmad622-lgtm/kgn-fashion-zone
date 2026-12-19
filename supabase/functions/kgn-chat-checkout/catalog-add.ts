import { decode, encode } from 'npm:jpeg-js@0.4.4';
import { listVariants } from './checkout.ts';

const owner = '7905275441';
const photoHost = 'botbiz.sfo3.cdn.digitaloceanspaces.com';
const buckets = ['product-photos', 'public-catalogue'] as const;
const inputLimit = 5 * 1024 * 1024;
const outputLimit = 2 * 1024 * 1024;
const categories = new Set(['ladies', 'gents', 'kids']);
const sizes = new Set(['0-0','16-18','20-20','20-24','26-30','32-34','32-36','38-40','32-32',
  '20-30','22-32','28-32','32-40','34-36','S','M','L','XL','XXL','XXXL','4XL']);
const allowedPacks = new Set([3, 4, 5, 6]);
const accessMessage = 'एडमिन पैनल में WhatsApp कैटलॉग की 15 मिनट की अनुमति चालू करें।';
const invalidDetails = 'जानकारी जाँचें और फिर KGN ADD भेजें। फ़ॉर्मेट: SKU | kids | प्रोडक्ट का नाम | 20-24=245,32-34=260 | 3,6 | 24';
const invalidPhoto = 'फ़ोटो सेव नहीं हो सकी। फिर KGN ADD भेजें और WhatsApp में JPG फ़ोटो के रूप में भेजें।';
const temporary = 'प्रोडक्ट सेव होने की पुष्टि नहीं मिली। SKU कैटलॉग में जाँचें और फिर ज़रूरत हो तो दोबारा कोशिश करें।';

export function listingDetails(value: unknown) {
  if (typeof value !== 'string' || value.length > 800) return;
  const fields = value.trim().split('|').map(field => field.trim());
  if (fields.length !== 6) return;
  const [key, group, name, prices, bundle, stock] = fields;
  const sku = key.toUpperCase(), category = group.toLowerCase();
  if (!/^[A-Z0-9][A-Z0-9-]{0,39}$/.test(sku) || !categories.has(category) ||
      !name || name.length > 100 || /[\r\n<>]/.test(name) || !/^(?:0|[1-9]\d{0,7})$/.test(stock)) return;
  const stock_qty = Number(stock);
  if (stock_qty > 10_000_000 || !/^[3-6](?:\s*,\s*[3-6]){0,3}$/.test(bundle)) return;
  const pack_options = bundle.split(',').map(Number).sort((a, b) => a - b);
  if (pack_options.some(pack => !allowedPacks.has(pack)) || new Set(pack_options).size !== pack_options.length) return;

  const size_rates: Record<string, number> = {};
  for (const pair of prices.split(',')) {
    const match = /^([A-Za-z0-9-]{1,20})\s*=\s*(\d{1,6}(?:\.\d{1,2})?)$/.exec(pair.trim());
    if (!match) return;
    const [, rawSize, rawPrice] = match;
    const size = rawSize.toUpperCase(), price = Number(rawPrice);
    if (!sizes.has(size) || price <= 0 || Object.hasOwn(size_rates, size)) return;
    size_rates[size] = price;
  }
  const size_options = Object.keys(size_rates);
  const product = { id: '', name_hi: name, name_en: name, unit: 'piece', size_options, size_rates, pack_options, stock_qty: Math.max(6, stock_qty) };
  const variants = listVariants(sku, product);
  if (!size_options.every(size => variants.some(item => item.id.startsWith(`${sku}_${size}_`)))) return;
  return { sku, category, name, size_options, pack_options, size_rates, stock_qty };
}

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
        !/^\/uploads\/[a-z0-9._/-]+\.jpe?g$/i.test(url.pathname)) return;
    return url;
  } catch {
    return;
  }
}

async function cleanJpeg(url: URL) {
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
  if (photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) throw Error('Invalid JPEG');
  const original = decode(photo, { useTArray: true, tolerantDecoding: false, maxResolutionInMP: 16, maxMemoryUsageInMB: 112 });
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

type Store = ReturnType<typeof import('npm:@supabase/supabase-js@2.117.2').createClient>;
export async function addListing(db: Store, phone: string, input: { details?: unknown; photo?: unknown }) {
  if (phone !== owner) return 'यह विकल्प इस नंबर के लिए उपलब्ध नहीं है।';
  const permit = await db.rpc('kgn_can_add_whatsapp_catalog_product', { p_phone: phone });
  if (permit.error) return temporary;
  if (permit.data !== true) return accessMessage;

  const details = listingDetails(input.details), url = botbizPhotoURL(input.photo);
  if (!details) return invalidDetails;
  if (!url) return invalidPhoto;
  const duplicate = `SKU ${details.sku} पहले से है। नया SKU चुनें।`;
  const known = await db.from('products').select('id').ilike('sku', details.sku).limit(1);
  if (known.error) return temporary;
  if (known.data.length) return duplicate;

  let image: Uint8Array;
  try { image = await cleanJpeg(url); } catch { return invalidPhoto; }

  const id = crypto.randomUUID();
  const path = `products/${id}.jpg`;
  const remove = () => Promise.allSettled(buckets.map(bucket => db.storage.from(bucket).remove([path])));
  try {
    const uploads = await Promise.allSettled(buckets.map(bucket => db.storage.from(bucket).upload(path, image, {
      contentType: 'image/jpeg', cacheControl: '3600', upsert: false,
    })));
    if (uploads.some(item => item.status !== 'fulfilled' || item.value.error)) {
      await remove();
      return invalidPhoto;
    }
  } catch {
    await remove();
    return invalidPhoto;
  }

  const created = `SKU ${details.sku} की लिस्टिंग K.G.N. ऐप और WhatsApp कैटलॉग में जुड़ गई।`;
  const save = await Promise.resolve(db.rpc('kgn_add_whatsapp_catalog_product', {
    p_phone: phone, p_id: id, p_details: details, p_photo: path,
  })).catch(() => ({ data: null, error: true }));
  if (save.data === 'created') return created;
  if (!save.error) {
    await remove();
    if (save.data === 'duplicate') return duplicate;
    if (save.data === 'locked') return accessMessage;
    return temporary;
  }
  // The write may have committed before a transport error. Preserve photos
  // unless the result can be checked with certainty.
  const live = await db.from('products').select('id').eq('id', id).eq('image_path', path).maybeSingle();
  if (live.data) return created;
  if (!live.error && typeof save.error === 'object' && save.error !== null && 'code' in save.error && typeof save.error.code === 'string' && /^[A-Z0-9]{5}$/.test(save.error.code)) {
    await remove();
  }
  return temporary;
}
