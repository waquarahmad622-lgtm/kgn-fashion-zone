"""Real headless Chromium with intercepted local-only fixtures. No live API/payment.
Run with Python playwright and Chromium installed; no network needed.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image
import base64, hashlib, io, json
root=Path(__file__).resolve().parent.parent
# Synthetic marks only; no actual user's signature or customer data.
buf=io.BytesIO(); Image.new('RGBA',(40,40),(20,20,20,255)).save(buf,format='PNG')
raw=buf.getvalue(); b64=base64.b64encode(raw).decode(); digest=hashlib.sha256(raw).hexdigest()
fixture={'id':'aaaaaaaa-aaaa-4aaa-8aaa-000000000001','order_number':10030,'items':[{'name':'Fixture blouse','hsn':'6206','quantity':3,'rate_paise':10000}],'subtotal_paise':30000,'shipping_paise':0,'delivery_payment':'courier_collect','paid_at':'2026-12-20T04:00:00Z','payment_verified':True,'payment_status':'paid','payment_method':'online','billing_state_code':'09','recipient':{'name':'Fixture recipient','address':'Fixture billing address','gstin':'Unregistered','registration':'unregistered','state_code':'09'},'bill_issued':True,'issue_date':'2026-12-20','template_version':'composition-v1','place_of_supply_state':'09','supplier':{'gstin':'09AXKPA0346E1ZV','signer_version':'fixture-v1','signature_sha256':digest,'stamp_sha256':digest},'delivery_recipient':{'address':'Separate fixture delivery address','city':'Fixture city','pincode':'272175'}}
marks={'version':'fixture-v1','signature_png':b64,'stamp_png':b64}
mock='''window.KGN_CLOUD_CONFIG={url:'https://fixture.invalid',publishableKey:'fixture'};
window.__test={session:{user:{id:'fixture-owner'}},calls:[],prints:0,mode:'issued',delay:0};
window.print=()=>window.__test.prints++;
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:window.__test.session}}),onAuthStateChange(cb){window.__test.auth=cb;queueMicrotask(()=>cb('INITIAL_SESSION'))}},rpc:async(name,args)=>{const t=window.__test;t.calls.push({name,args});if(name==='kgn_read_bill_signer_assets'){if(t.delay)await new Promise(r=>setTimeout(r,t.delay));return {data:t.mode==='missing'?null:t.mode==='tampered'?{...MARKS,signature_png:BAD}:MARKS}};const d=JSON.parse(JSON.stringify(FIXTURE));if(t.mode==='draft')delete d.bill_issued;if(t.mode==='other')return {data:null};return {data:d}}})};'''.replace('MARKS',json.dumps(marks)).replace('FIXTURE',json.dumps(fixture)).replace('BAD',json.dumps(base64.b64encode(raw+b'bad').decode()))
# Replace second external script with empty stub; never issue a real network request.
html=(root/'receipt.html').read_text()
css=(root/'composition-bill.css').read_text()
js=(root/'composition-bill.js').read_text(); receipt=(root/'receipt.js').read_text()
count=0
with sync_playwright() as p:
  browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
  page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=1)
  page.set_default_timeout(5000)
  def route(r):
    url=r.request.url
    if url.startswith('http://localhost:8765/receipt.html'): r.fulfill(status=200,content_type='text/html',body=html)
    elif url.startswith('http://localhost:8765/cloud-config.js'): r.fulfill(status=200,content_type='application/javascript',body=mock)
    elif 'cdn.jsdelivr.net/npm/@supabase/supabase-js@2' in url: r.fulfill(status=200,content_type='application/javascript',body='')
    elif url.startswith('http://localhost:8765/composition-bill.css'): r.fulfill(status=200,content_type='text/css',body=css)
    elif url.startswith('http://localhost:8765/composition-bill.js'): r.fulfill(status=200,content_type='application/javascript',body=js)
    elif url.startswith('http://localhost:8765/receipt.js'): r.fulfill(status=200,content_type='application/javascript',body=receipt)
    else: r.abort()
  page.route('**/*',route)
  def passed(label):
    global count
    count+=1; print('PASS '+label,flush=True)
  def visible(): page.locator('#receipt').wait_for(state='visible')
  def hidden(): page.locator('#receipt').wait_for(state='hidden')
  def reload_mode(mode,delay=0): page.evaluate('([m,d])=>{__test.mode=m;__test.delay=d;__test.auth("SIGNED_IN")}',[mode,delay])
  page.goto('http://localhost:8765/receipt.html?order=10030'); visible()
  assert page.locator('#billNo').inner_text()=='10030' and page.locator('#issueDate').inner_text()=='2026-12-20'; assert page.locator('#issuerMarks').is_visible(); passed('numeric bill with fixed serial and date; approved fixture assets loaded')
  page.locator('#print').click(); page.wait_for_function('__test.prints===1'); passed('issued print waits for actual PNG decoding')
  # Verify genuine browser print-to-PDF layout (fixture-only output in temp location).
  pdf=page.pdf(format='A4',print_background=True); assert pdf.startswith(b'%PDF'); import fitz
  doc=fitz.open(stream=pdf,filetype='pdf'); assert len(doc)==1; assert '10030' in doc[0].get_text(); doc.close(); passed('Chromium A4 print is one page with correct number')
  reload_mode('draft'); visible(); assert page.locator('#issuerMarks').is_hidden(); assert page.locator('#issuerSignature').get_attribute('src') is None; assert page.locator('#issueDate').inner_text()==''; passed('draft hides signer assets and has no issue date')
  assert page.evaluate('__test.calls.filter(c=>c.name==="kgn_read_bill_signer_assets").length')==1; page.locator('#print').click(); page.wait_for_function('__test.prints===2'); passed('draft prints without requesting private signer assets')
  reload_mode('missing'); hidden(); page.wait_for_function('document.querySelector("#status").textContent.includes("लोड नहीं")'); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('missing version assets fail closed')
  reload_mode('tampered'); hidden(); page.wait_for_function('document.querySelector("#status").textContent.includes("लोड नहीं")'); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('hash mismatch fails closed')
  reload_mode('issued',500); page.wait_for_function('__test.calls.filter(c=>c.name==="kgn_read_bill_signer_assets").length>=4'); page.evaluate('()=>{__test.session=null;__test.auth("SIGNED_OUT")}'); page.wait_for_timeout(650); hidden(); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('logout during signer fetch cannot reveal stale marks')
  page.goto('http://localhost:8765/receipt.html?order='+fixture['id']); visible(); assert page.evaluate('__test.calls[0].name')=='kgn_app_payment_receipt'; assert page.locator('#billNo').inner_text()=='10030'; passed('legacy UUID URL works in same renderer')
  reload_mode('other'); hidden(); page.wait_for_function('document.querySelector("#status").textContent.includes("उपलब्ध नहीं")'); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('no receipt from owner-only RPC means no assets displayed')
  browser.close()
print(f'{count}/{count} real browser fixture checks passed')
