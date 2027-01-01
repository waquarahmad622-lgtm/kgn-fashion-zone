import { piecesForPack, sizeStockLimit, rupees, type Product } from './checkout.ts';

type CatalogueProduct = Product & { public_image_paths: string[] };
const apiRoot = 'https://app.botbiz.io/api/workspace/v1';
const channelId = 'ec6c58cc-28a0-4420-b142-6523cd54a2af';
const imagePath = /^products\/[a-z0-9_-]+\.(?:jpg|jpeg|png)$/i;
const units: Record<string, string> = { piece: 'पीस', set: 'सेट', dozen: 'दर्जन' };

export function catalogueCard(product: CatalogueProduct, approved: boolean) {
  const title = (product.name_hi || product.name_en || product.sku || 'डिज़ाइन').trim().slice(0, 100);
  const packs = [...new Set(product.pack_options)].filter(pack => Number.isInteger(pack) && pack >= 3 && pack <= 6).sort((a,b) => a-b);
  const rows = product.size_options.filter(size => /^[A-Z0-9-]{1,20}$/i.test(size)).map(size => {
    const pieces = [...new Set(packs.flatMap(pack => piecesForPack(size, pack)))].sort((a,b) => a-b);
    const count = pieces.length ? ' · ' + pieces.join('/') + ' पीस' : '';
    const rawRate = approved ? product.size_rates?.[size] : undefined;
    const rate = Number.isFinite(rawRate) && Number(rawRate) > 0
      ? ' · ' + rupees(Math.round(Number(rawRate)*100)) + '/' + (units[product.unit] || 'पीस') : '';
    const available = sizeStockLimit(product, size);
    const stock = approved ? ' · ' + (available === null ? 'स्टॉक की गिनती बाकी' : available === 0 ? 'स्टॉक खत्म' : available + ' पीस उपलब्ध') : '';
    return (size + count + rate + stock).trim();
  });
  const heading = [title, product.sku ? 'SKU ' + product.sku : '', rows.length ? 'साइज़ · पीस' + (approved ? ' · थोक भाव' : '') : 'साइज़ और पैक की जानकारी के लिए टीम से पूछें।'].filter(Boolean);
  const caption = [...heading, ...rows].reduce((body, line) => body.length + line.length + 1 <= 820
    ? (body ? body + '\n' : '') + line : body, '');
  return {
    caption,
    cover: product.public_image_paths?.find(path => typeof path === 'string' && imagePath.test(path)) || '',
  };
}

export async function sendCataloguePhoto(key: string | undefined, phone: string, url: string, caption: string) {
  if (!key || !/^[6-9]\d{9}$/.test(phone) || !url) return false;
  try {
    const res = await fetch(apiRoot + '/whatsapp/message/send', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channelId, to: '91' + phone, type: 'image', url, caption }),
    });
    const payload = await res.json();
    const messageId = payload?.data?.messages?.[0]?.id;
    return res.ok && payload?.success === true && typeof messageId === 'string' && messageId.trim().length > 0;
  } catch {
    return false;
  }
}

// A product link is captured in each message, rather than a mutable contact SKU.
// Uses Botbiz's documented session CTA endpoint; never retries an ambiguous send.
export async function sendCatalogueChoice(key: string | undefined, phone: string, image: string, caption: string, purchaseUrl: string) {
  if (!key || !/^[6-9]\d{9}$/.test(phone) || !image || caption.length>950) return false;
  try {
    const target=new URL(purchaseUrl);
    if(target.origin!=='https://wa.me'||target.pathname!=='/917388111630'||
      !/^KGNSHOP P(?:[A-F0-9]{32}|[1-9][0-9]{3,8})$/.test(target.searchParams.get('text')||''))return false;
    const res=await fetch(apiRoot+'/whatsapp/message/interactive',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{'X-API-Key':key,'Content-Type':'application/json'},
      body:JSON.stringify({channelId,to:'91'+phone,type:'cta_url',headerType:'image',headerUrl:image,
        body:caption+'\n\nसाइज़, पैक और पीस चुनें।',buttonLabel:'साइज़/पैक/पीस चुनें',buttonUrl:target.href}),
    });
    const payload=await res.json();const id=payload?.data?.messages?.[0]?.id;
    return res.ok&&payload?.success===true&&typeof id==='string'&&id.trim().length>0;
  }catch{return false;}
}

