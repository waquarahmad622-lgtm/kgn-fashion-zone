import { hex, listVariants, pricedSelection, totalStockLimit, rupees, validProductKey, type Product } from './checkout.ts';

export type Row = { sku: string; size: string; pack: number; pieces: number };
export type Basket = { rows: Row[]; expires: number; nonce: string; subtotal?: number; removal?: number[] };
const asBytes = new TextEncoder();
const encode = (s: string) => btoa(s).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const maxRows = 21;
const maxSubtotal = 100_000_000;
const validPack = (n: unknown): n is number => typeof n === 'number' && [3,4,5,6].includes(n);

export function rowFromVariant(sku: string, value: unknown): Row | undefined {
  if (typeof value !== 'string') return;
  const parsed = /^([A-Z0-9-]{1,33})_([A-Z0-9-]{1,20})_([3456])_([3456])$/.exec(value.trim());
  if (!parsed || parsed[1] !== sku) return;
  return { sku,size:parsed[2],pack:Number(parsed[3]),pieces:Number(parsed[4]) };
}

export async function issueBasket(key: CryptoKey, shopper: string, policy: string, rows: Row[], now: number, subtotal?: number, cartNonce?: string, removal: number[] = []) {
  const tag = subtotal === undefined ? 'cart' : 'bill';
  const expiry = now + (tag === 'cart' ? 1800 : 600);
  const nonce = cartNonce ?? hex(crypto.getRandomValues(new Uint8Array(12)));
  const parts = [expiry, nonce, subtotal ?? '', rows.map(r => [r.sku,r.size,r.pack,r.pieces].join(':')).join(',')];
  if (tag === 'cart' && removal.length) parts.push(removal.join(','));
  const payload = encode(parts.join('|'));
  const signature = await crypto.subtle.sign('HMAC', key, asBytes.encode('kgn-wa-' + tag + '-v2\n' + shopper + '\n' + policy + '\n' + payload));
  return [tag, payload, hex(new Uint8Array(signature))].join('.');
}

export async function readBasket(key: CryptoKey, shopper: string, policy: string, token: unknown, now: number, kind: 'cart'|'bill'): Promise<Basket|undefined> {
  if (typeof token !== 'string') return;
  const fields = /^(cart|bill)\.([A-Za-z0-9_-]{1,2000})\.([a-f0-9]{64})$/.exec(token);
  if (!fields || fields[1] !== kind) return;
  const signature = Uint8Array.from(fields[3].match(/../g)!, (byte)=>parseInt(byte,16));
  const data = asBytes.encode('kgn-wa-' + kind + '-v2\n' + shopper + '\n' + policy + '\n' + fields[2]);
  if (!await crypto.subtle.verify('HMAC',key,signature,data)) return;
  let decoded: string;
  try { decoded=atob(fields[2].replaceAll('-', '+').replaceAll('_', '/')); } catch { return; }
  const [rawExpiry, nonce, rawTotal, encoded, encodedRemoval, ...rest] = decoded.split('|');
  const expires = Number(rawExpiry), subtotal = rawTotal ? Number(rawTotal) : undefined;
  if (rest.length || (kind === 'bill' && encodedRemoval !== undefined) || !Number.isSafeInteger(expires) || expires < now ||
      expires > now+(kind==='cart'?1800:600) || !/^[a-f0-9]{24}$/.test(nonce)) return;
  if (kind==='bill' ? !Number.isSafeInteger(subtotal) || subtotal! < 1 || subtotal! > maxSubtotal : rawTotal !== '') return;
  const items = encoded?.split(',') ?? [];
  if (items.length < 1 || items.length > maxRows) return;
  const rows: Row[] = [];
  for (const item of items) {
    const match = /^([A-Z0-9-]{1,33}):([A-Z0-9-]{1,20}):([3456]):([3456])$/.exec(item);
    if (!match || !validProductKey(match[1]) || rows.some(row=>row.sku===match[1]&&row.size===match[2])) return;
    rows.push({sku:match[1],size:match[2],pack:Number(match[3]),pieces:Number(match[4])});
  }
  if (encodedRemoval === undefined) return { rows, expires, nonce, subtotal };
  if (!/^\d{1,2}(,\d{1,2})*$/.test(encodedRemoval)) return;
  const removal = encodedRemoval.split(',').map(Number);
  if (new Set(removal).size !== removal.length || removal.some(index => index >= rows.length)) return;
  return { rows, expires, nonce, subtotal, removal };
}

export function resolveRows(products: Map<string, Product>, rows: Row[]) {
  if (!rows.length || rows.length>maxRows || new Set(rows.map(r=>r.sku+':'+r.size)).size!==rows.length) return;
  const selections = [];
  const totals = new Map<string, number>();
  let subtotal=0, quantity=0;
  for (const row of rows) {
    if (!validPack(row.pack) || !validPack(row.pieces)) return;
    const product=products.get(row.sku);
    if (!product) return;
    const selection={...row,sku:'',pin:'',bundles:1};
    const price=pricedSelection(product,selection);
    if (!price) return;
    const combined=(totals.get(product.id)??0)+price.quantity;
    const limit=totalStockLimit(product);
    if (limit===null || combined>limit) return;
    totals.set(product.id,combined);
    const name=product.name_hi||product.name_en||product.sku||'डिज़ाइन';
    selections.push({ id:product.id,size:row.size,pack:row.pack,pieces:row.pieces,bundles:1,rate:price.ratePaise,name:[...name].slice(0,30).join('') });
    subtotal+=price.subtotal;
    quantity+=price.quantity;
  }
  if (subtotal>maxSubtotal) return;
  return { subtotal, quantity, lines:selections };
}

export function basketSummary(bill: NonNullable<ReturnType<typeof resolveRows>>) {
  const rows=bill.lines.slice(0,10).map(r=>r.name+' · '+r.size+' × '+r.pieces+' पीस');
  if(bill.lines.length>10)rows.push('और '+(bill.lines.length-10)+' चयन');
  return [...rows,'कुल '+bill.quantity+' पीस · '+rupees(bill.subtotal)].join('\n');
}

export function basketOptions(sku: string, product: Product | undefined, basket: Basket|undefined, chooser: unknown) {
  const number = typeof chooser==='string' ? /^cart:page:([1-9]\d?)$/.exec(chooser)?.[1] : undefined;
  const variants = product ? listVariants(sku,product,undefined,true) : [];
  const all = variants.filter((row, i, rows) => {
    const parsed = rowFromVariant(sku,row.id);
    return !!parsed && rows.findIndex(other=>{
      const candidate = rowFromVariant(sku,other.id);
      return candidate?.size===parsed.size && candidate?.pieces===parsed.pieces;
    }) === i;
  });
  const perPage = basket ? 5 : 6;
  const offset = Math.min(Number(number ?? '0'), Math.max(0, Math.ceil(all.length/perPage)-1))*perPage;
  const options = all.slice(offset,offset+perPage);
  if (basket?.rows.length) {
    options.unshift({id:'cart:bill',name:'एक साथ बिल देखें',description:'सभी चुने साइज़ की समीक्षा करें'});
  }
  if (all.length>perPage) {
    const page = (offset+perPage)<all.length ? offset/perPage+1 : 0;
    options.push({id:'cart:page:'+page,name:page?'और साइज़ देखें':'पहले साइज़ देखें',description:'डिज़ाइन के और विकल्प खोलें'});
  }
  options.push({id:'cart:designs',name:'और डिज़ाइन जोड़ें',description:'कैटलॉग में लौटें और कार्ट में दूसरा डिज़ाइन जोड़ें'});
  if (basket?.rows.length) {
    options.push({id:'cart:remove',name:'आइटम हटाएँ',description:'एक या अधिक डिज़ाइन और साइज़ चुनकर हटाएँ'});
    options.push({id:'cart:clear',name:'कार्ट खाली करें',description:'इसी डिज़ाइन से फिर शुरू करें'});
  }
  return options;
}

export function basketRemovalPage(choice: unknown) {
  if (choice === 'cart:remove') return 0;
  if (typeof choice === 'string') {
    const page = /^cart:remove-page:(\d{1,2})$/.exec(choice)?.[1] ?? removalSelection.exec(choice)?.[2];
    if (page) return Number(page);
  }
}

const removalSelection = /^cart:(mark|unmark):(\d{1,2}):([A-Z0-9-]{1,33}):([A-Z0-9-]{1,20})$/;

export function basketRemovalSelection(basket: Basket, choice: string) {
  const match = removalSelection.exec(choice);
  if (!match) return;
  const index = basket.rows.findIndex(row => row.sku === match[3] && row.size === match[4]);
  if (index === -1) return;
  const selection = new Set(basket.removal ?? []);
  if (match[1] === 'mark') selection.add(index);
  else selection.delete(index);
  return [...selection];
}

function removalChoice(row: Row) {
  return 'cart:remove:' + row.sku + ':' + row.size;
}

export function basketRemovalOptions(
  basket: Basket,
  products: Map<string, Pick<Product, 'sku' | 'name_hi' | 'name_en'>>,
  page: number,
) {
  const pageSize = 7;
  const lastPage = Math.ceil(basket.rows.length / pageSize) - 1;
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * pageSize;
  const choices = basket.rows.slice(start, start + pageSize).map((row, index) => {
    const selected = basket.removal?.includes(start + index) ?? false;
    const product = products.get(row.sku);
    const name = product?.name_hi || product?.name_en || product?.sku || 'पुराना डिज़ाइन';
    const description = [product?.sku, name, row.pieces + ' पीस'].filter(Boolean).join(' · ');
    return {
      id: ['cart',selected?'unmark':'mark',currentPage,row.sku,row.size].join(':'),
      name: [...((selected?'✓ ':'')+'साइज़ '+row.size)].slice(0,24).join(''),
      description: [...description].slice(0, 72).join(''),
    };
  });
  if (lastPage > 0) {
    const next = currentPage < lastPage ? currentPage + 1 : 0;
    choices.push({
      id: 'cart:remove-page:' + next,
      name: next ? 'और आइटम देखें' : 'पहले आइटम देखें',
      description: 'कार्ट में दूसरे चुने आइटम देखें',
    });
  }
  if (basket.removal?.length) {
    choices.unshift({
      id: 'cart:remove-apply',
      name: 'एक साथ हटाएँ',
      description: basket.removal.length + ' चुने हुए आइटम कार्ट से हटाएँ',
    });
  }
  choices.push({ id: 'cart:back', name: 'कार्ट में लौटें', description: 'हटाने का चयन रद्द करें' });
  return choices;
}

export function basketWithoutRow(basket: Basket, choice: string) {
  const rows = basket.rows.filter(row => removalChoice(row) !== choice);
  if (rows.length !== basket.rows.length) return rows;
}

export function deliveryInput(raw: unknown) {
  if (typeof raw!=='string' || raw.length>650) return;
  const parts=raw.trim().split('|').map(p=>p.trim());
  if (parts.length!==4&&parts.length!==5) return;
  const prefix=parts.length===5?parts.shift()!.toLowerCase():null;
  const [mobile,address,city,pin]=parts;
  const phone=/^(?:\+?91)?([6-9]\d{9})$/.exec(mobile)?.[1];
  if (!phone || (prefix!==null&&!/^(?:[a-f0-9-]{8}|[1-9][0-9]{4,14})$/.test(prefix)) || !/^[1-9]\d{5}$/.test(pin) ||
      address.length<10 || address.length>450 || city.length<2 || city.length>100) return;
  return { suffix:prefix,phone,address,city,pin };
}

