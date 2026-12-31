// Run with Node24 and exact test dependencies available: pdf-lib@1.17.1,
// @pdf-lib/fontkit@1.1.1, regenerator-runtime@0.14.1,
// @fontsource/noto-sans@5.2.5, @fontsource/noto-sans-devanagari@5.2.5.
// Uses actual WOFF containers, not StandardFonts mocks: catches invalid FontFile2.
import 'regenerator-runtime/runtime.js';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url), fontkit=require('@pdf-lib/fontkit');
const root=new URL('../supabase/functions/_shared/kgn-bill-pdf/',import.meta.url);
const source=(await readFile(new URL('render.mjs',root),'utf8')).replace("'npm:pdf-lib@1.17.1'",JSON.stringify(pathToFileURL(require.resolve('pdf-lib')).href));
const {renderBillPdf}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const fontFile=(f,s,w)=>readFile(require.resolve(`@fontsource/${f}/files/${f}-${s}-${w}-normal.woff`));
const assets={fontkit,latinFont:await fontFile('noto-sans','latin',400),latinBoldFont:await fontFile('noto-sans','latin',700),
 hindiFont:await fontFile('noto-sans-devanagari','devanagari',400),hindiBoldFont:await fontFile('noto-sans-devanagari','devanagari',700)};
// Synthetic 1x1 PNG only: real authorised marks are tested privately, never committed.
assets.stamp=assets.signature=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
const bill={id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',order_number:55555,bill_issued:true,payment_verified:true,payment_status:'paid',
 payment_method:'online',delivery_payment:'courier_collect',order_date:'2026-12-29',issue_date:'2026-12-30',paid_at:'2026-12-30T06:32:00Z',shipping_paise:0,subtotal_paise:40500,
 template_version:'composition-v1',supplier:{name:'K.G.N. FASHION ZONE',address:'Synthetic supplier address',gstin:'TEST-ONLY',stamp_sha256:sha(assets.stamp),signature_sha256:sha(assets.signature)},
 recipient:{name:'Test buyer',address:'Synthetic buyer address',gstin:'Unregistered',state_code:'09'},delivery_recipient:{address:'Synthetic delivery address',city:'Test city',pincode:'000000'},billing_state_code:'09',
 items:[{name_hi:'बच्चियों की शाइनी वूवन फ्रॉक',sku:'QA-001',size:'16-18',quantity:3,rate_paise:13500,hsn:'6209'}]};
const output=await mkdtemp(tmpdir()+'/kgn-pdf-layout-');
const fixed=await renderBillPdf(bill,assets);await writeFile(output+'/one-page.pdf',fixed);
const {PDFDocument}=require('pdf-lib');assert.equal((await PDFDocument.load(fixed)).getPageCount(),1);
for(const mutate of [b=>b.subtotal_paise++,b=>b.payment_verified=false,b=>b.recipient.state_code='10',b=>b.items[0].hsn='X',b=>b.order_date='2026-02-30',b=>b.supplier.stamp_sha256='a'.repeat(64)]){
 const b=structuredClone(bill);mutate(b);await assert.rejects(()=>renderBillPdf(b,assets));
}
const long=structuredClone(bill);long.items=Array.from({length:30},(_,i)=>({...long.items[0],name_hi:'लंबा प्रोडक्ट विवरण '.repeat(3),sku:'QA-'+i,hsn:undefined,hsn_parts:[{name:'Top',hsn:'6206',count:1},{name:'Jeans',hsn:'6203',count:1}]}));
long.template_version='composition-v2';long.subtotal_paise=long.items.reduce((n,it)=>n+it.quantity*it.rate_paise,0);
const multi=await renderBillPdf(long,assets);assert.ok((await PDFDocument.load(multi)).getPageCount()>1);await writeFile(output+'/multipage.pdf',multi);
const {getOrCreateBillFile}=await import(new URL('file.mjs',root));
const objects=new Map([[bill.id+'/KGN-Bill-55555.pdf',fixed]]);let uploads=0;
const db={storage:{from:()=>({download:async path=>objects.has(path)?{data:new Blob([objects.get(path)])}:{error:{status:404}},upload:async(path,bytes,options)=>{
 assert.equal(options.upsert,false);uploads++;if(objects.has(path))return {error:{status:409}};objects.set(path,bytes);return {};}})}};
const [app,whatsapp]=await Promise.all([getOrCreateBillFile(db,bill,async()=>fixed),getOrCreateBillFile(db,bill,async()=>fixed)]);
assert.match(app.path,/\/app-layout-v2\/KGN-Bill-55555.pdf$/);assert.deepEqual(app.bytes,whatsapp.bytes);assert.equal(objects.size,2);assert.equal(uploads,2);
await getOrCreateBillFile(db,bill,()=>{throw Error('Must reuse canonical revision');});
// Independent renderers must accept the embedded Latin fonts and paint all values.
const {spawnSync}=await import('node:child_process');
for(const file of ['one-page','multipage']){
 const render=spawnSync('pdftoppm',['-scale-to','700','-png',output+'/'+file+'.pdf',output+'/'+file]);
 assert.equal(render.status,0,render.stderr.toString());assert.doesNotMatch(render.stderr.toString(),/font.*invalid|Couldn't create a font/i);
}
const text=spawnSync('pdftotext',['-layout',output+'/one-page.pdf','-']);assert.equal(text.status,0);assert.match(text.stdout.toString(),/55555/);assert.match(text.stdout.toString(),/405\.00/);assert.match(text.stdout.toString(),/135\.00/);
console.log('PASS: real WOFF embedding, one-page/multipage render, snapshot guards, canonical revision cache and race. Review PNGs at '+output);
