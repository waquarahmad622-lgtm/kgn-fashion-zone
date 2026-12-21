export type Product = {
  id: string;
  sku?: string;
  name_hi: string | null;
  name_en: string;
  unit: string;
  size_options: string[];
  pack_options: number[];
  size_rates: Record<string, number>;
  stock_qty: number | null;
  size_stock?: { managed: boolean; available: Record<string, number | null>; total_available: number | null };
};

const sixOnly = new Set(['20-30', '22-32']);
const fiveOnly = new Set(['32-40', '28-32']);
const threeOrSix = new Set(['0-0', '16-18', '20-20', '20-24', '26-30', '32-34', '32-36', '38-40', '32-32']);
const letterSizes = new Set(['S', 'M', 'L', 'XL', 'XXL', 'XXXL', '4XL']);
const legacySkuPattern = /^[A-Z0-9-]{1,30}$/;
const productKeyPattern = /^P([A-F0-9]{32})$/;
export const validProductKey = (value: unknown): value is string =>
  typeof value === 'string' && (legacySkuPattern.test(value) || productKeyPattern.test(value));

export function listingProductKey(id: string) {
  return 'P' + id.replaceAll('-', '').toUpperCase();
}

export function listingProductId(key: string) {
  const value = productKeyPattern.exec(key)?.[1]?.toLowerCase();
  if (!value) return;
  return [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
}
const sizePattern = /^[A-Z0-9-]{1,20}$/;
const pinPattern = /^[1-9][0-9]{5}$/;
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export type Selection = { sku: string; size: string; pack: number; pieces: number; bundles: number; pin: string };
type Quote = Selection & { subtotal: number; expires: number; nonce: string };

export function piecesForPack(size: string, pack: number) {
  if (sixOnly.has(size)) return pack === 6 ? [6] : [];
  if (fiveOnly.has(size)) return pack === 5 ? [5] : [];
  if (threeOrSix.has(size) || letterSizes.has(size)) {
    return pack === 6 ? [3, 6] : pack === 3 || (pack === 4 && letterSizes.has(size)) ? [pack] : [];
  }
  return [pack];
}

export function phoneNumber(value: unknown) {
  return typeof value === 'string' ? /^\+?91([6-9][0-9]{9})$/.exec(value)?.[1] : undefined;
}

export function selectionFrom(variant: unknown, delivery: unknown): Selection | undefined {
  if (typeof variant !== 'string' || typeof delivery !== 'string') return;
  const match = /^([A-Z0-9-]{1,33})_([A-Z0-9-]{1,20})_([3456])_([3456])$/.exec(variant.trim());
  const details = /^([1-9][0-9]{0,2})\s+([1-9][0-9]{5})$/.exec(delivery.trim());
  if (!match || !details || !validProductKey(match[1])) return;
  return { sku: match[1], size: match[2], pack: Number(match[3]), pieces: Number(match[4]), bundles: Number(details[1]), pin: details[2] };
}

type SizeStock = NonNullable<Product['size_stock']>;
// RPC responses must be validated before a quote. An unknown count is null, not zero.
export function validSizeStock(value: unknown): value is SizeStock {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row=value as Record<string, unknown>;
  const count=(q:unknown)=>q===null||integer(q,0,10000000);
  return typeof row.managed==='boolean' && count(row.total_available) && !!row.available &&
    typeof row.available==='object' && !Array.isArray(row.available) &&
    Object.values(row.available).every(count);
}
export function readSizeStockRows(data: unknown, ids: string[]) {
  if (!Array.isArray(data)) return null;
  const allowed=new Set(ids), result=new Map<string,SizeStock>();
  for(const row of data){
    if (!validSizeStock(row) || typeof (row as SizeStock & {id?:unknown}).id!=='string') return null;
    const id=(row as SizeStock & {id:string}).id;
    if (!allowed.has(id)||result.has(id)) return null;
    result.set(id,row);
  }
  return result;
}
export function totalStockLimit(product: Product): number | null {
  if (product.size_stock !== undefined && !validSizeStock(product.size_stock)) return null;
  const total = product.size_stock ? product.size_stock.total_available : product.stock_qty;
  return integer(total, 0, Number.MAX_SAFE_INTEGER) ? total : null;
}

export function sizeStockLimit(product: Product, size: string): number | null {
  const stock = product.size_stock;
  const value = stock?.available?.[size];
  return integer(value, 0, Number.MAX_SAFE_INTEGER) ? value! : null;
}

export function pricedSelection(product: Product, selection: Selection) {
  const { size, pack, pieces, bundles } = selection;
  if (product.unit !== 'piece' || !product.size_options.includes(size) || !product.pack_options.includes(pack) ||
      !integer(pack, 3, 6) || !integer(pieces, 3, 6) || !integer(bundles, 1, 999)) return;
  if (!piecesForPack(size, pack).includes(pieces)) return;
  const rate = product.size_rates?.[size];
  const ratePaise = Math.round(rate * 100);
  const quantity = pieces * bundles;
  const subtotal = ratePaise * quantity;
  if (!Number.isFinite(rate) || Math.abs(rate * 100 - ratePaise) > 1e-6 ||
      !integer(subtotal, 1, 100000000) || !integer(totalStockLimit(product), quantity, Number.MAX_SAFE_INTEGER)) return;
  const available = sizeStockLimit(product, size);
  if ((product.size_stock?.managed && available === null) || (available !== null && available < quantity)) return;
  return { ratePaise, quantity, subtotal };
}

export const rupees = (amount: number) => `₹${(amount / 100).toFixed(2)}`;

export function listVariants(sku: string, product: Product, size?: string, showRates = false) {
  return product.size_options.filter(option => !size || option === size).flatMap(option =>
    product.pack_options.flatMap(pack => [3, 4, 5, 6].flatMap(pieces => {
      const selection = { sku, size: option, pack, pieces, bundles: 1, pin: '' };
      const price = pricedSelection(product, selection);
      if (!price) return [];
      const bundle = `${pack} पीस की क्षमता वाला बंडल`;
      const description = showRates ? `${rupees(price.ratePaise)} प्रति पीस · ${bundle}` : bundle;
      return [{ id: `${sku}_${option}_${pack}_${pieces}`, name: `साइज़ ${option} · ${pieces} पीस`, description }];
    })),
  );
}

export const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const utf8 = new TextEncoder();
const base64url = (text: string) => btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export async function signingKey(secret: string) {
  return await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

const scoped = (shopper: string, policy: string) => `${shopper}\n${policy}`;

export async function signQuote(key: CryptoKey, shopper: string, policy: string, selection: Selection, subtotal: number, now: number) {
  const { sku, size, pack, pieces, bundles, pin } = selection;
  const expires = now + 10 * 60;
  const nonce = hex(crypto.getRandomValues(new Uint8Array(12)));
  const payload = base64url([sku, size, pack, pieces, bundles, pin, subtotal, expires, nonce].join('|'));
  const signature = await crypto.subtle.sign('HMAC', key, utf8.encode(`kgn-wa-quote\n${scoped(shopper, policy)}\n${payload}`));
  return `${payload}.${hex(new Uint8Array(signature))}`;
}

export async function verifyQuote(key: CryptoKey, shopper: string, policy: string, token: unknown, now: number): Promise<Quote | undefined> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{1,190}\.[0-9a-f]{64}$/.test(token)) return;
  const [payload, signature] = token.split('.');
  const bytes = Uint8Array.from(signature.match(/../g)!, pair => Number.parseInt(pair, 16));
  if (!await crypto.subtle.verify('HMAC', key, bytes, utf8.encode(`kgn-wa-quote\n${scoped(shopper, policy)}\n${payload}`))) return;
  const [sku, size, pack, pieces, bundles, pin, total, expiry, nonce, ...extra] = atob(payload.replaceAll('-', '+').replaceAll('_', '/')).split('|');
  const expires = Number(expiry), subtotal = Number(total);
  if (extra.length || !validProductKey(sku) || !sizePattern.test(size) || !pinPattern.test(pin) ||
      !integer(Number(pack), 3, 6) || !integer(Number(pieces), 3, 6) || !integer(Number(bundles), 1, 999) ||
      !integer(subtotal, 1, 100000000) || !integer(expires, now, now + 600) || !/^[0-9a-f]{24}$/.test(nonce)) return;
  return { sku, size, pack: Number(pack), pieces: Number(pieces), bundles: Number(bundles), pin, subtotal, expires, nonce };
}

export async function checkoutKey(key: CryptoKey, shopper: string, quote: Pick<Quote,'nonce'>) {
  const signature = await crypto.subtle.sign('HMAC', key, utf8.encode(`kgn-wa-checkout\n${shopper}\n${quote.nonce}`));
  return hex(new Uint8Array(signature));
}

export function confirmationCode(token: string) {
  return token.slice(-6).toUpperCase();
}

