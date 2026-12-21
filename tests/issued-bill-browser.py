"""Real headless Chromium with intercepted local-only fixtures. No live API/payment.
Run with Python playwright and Chromium installed; no network needed.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw
import base64, hashlib, io, json, os, shutil, re
from decimal import Decimal
from urllib.parse import urlparse
root=Path(__file__).resolve().parent.parent
# Synthetic marks only; no actual user's signature or customer data.
# Transparent synthetic mark, visibly labelled; no real signature or stamp.
mark=Image.new('RGBA',(192,192),(0,0,0,0)); draw=ImageDraw.Draw(mark)
draw.ellipse((10,10,182,182),outline='#172b3b',width=5)
draw.text((63,80),'FIXTURE',fill='#172b3b'); draw.text((70,100),'ONLY',fill='#172b3b')
buf=io.BytesIO(); mark.save(buf,format='PNG')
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
output=Path(os.environ.get('KGN_BROWSER_ARTIFACTS',root/'artifacts/browser'))
output.mkdir(parents=True,exist_ok=True)
executable=os.environ.get('KGN_BROWSER_EXECUTABLE') or next((shutil.which(name) for name in ('google-chrome','google-chrome-stable','chromium','chromium-browser') if shutil.which(name)),None)
if not executable: raise RuntimeError('No installed Chrome/Chromium. This test does not download a browser.')
report={'fixture_only':True,'passed':False,'passed_checks':0,'marks':'synthetic transparent fixture only','visual_review':'pending','checks':[],'screenshots':[],'unexpected_requests':[],'request_count':0,'browser_executable':executable}
with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=executable,headless=True,args=['--no-sandbox'])
  report['browser_version']=browser.version
  context=browser.new_context(viewport={'width':1280,'height':1000},device_scale_factor=1,service_workers='block',locale='en-IN',timezone_id='Asia/Kolkata')
  page=context.new_page(); page_errors=[]
  page.on('pageerror',lambda error:page_errors.append(str(error)))
  page.set_default_timeout(5000)
  def route(r):
    url=r.request.url
    report['request_count']+=1
    parsed=urlparse(url)
    resources={'/receipt.html':('text/html',html),'/cloud-config.js':('application/javascript',mock),'/composition-bill.css':('text/css',css),'/composition-bill.js':('application/javascript',js),'/receipt.js':('application/javascript',receipt)}
    if r.request.method=='GET' and parsed.scheme=='http' and parsed.netloc=='localhost:8765' and parsed.path in resources:
      kind,body=resources[parsed.path]; r.fulfill(status=200,content_type=kind,body=body)
    elif r.request.method=='GET' and url=='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2': r.fulfill(status=200,content_type='application/javascript',body='/* stub; no network */')
    else:
      report['unexpected_requests'].append({'method':r.request.method,'url':url}); r.abort()
  context.route('**/*',route)
  def capture(name):
    page.screenshot(path=str(output/name),full_page=True); report['screenshots'].append(name)
  def passed(label):
    global count
    count+=1; report['passed_checks']=count; report['checks'].append(label); print('PASS '+label,flush=True)
    (output/'browser-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False))
  def visible(): page.locator('#receipt').wait_for(state='visible')
  def hidden(): page.locator('#receipt').wait_for(state='hidden')
  def reload_mode(mode,delay=0): page.evaluate('([m,d])=>{__test.mode=m;__test.delay=d;__test.auth("SIGNED_IN")}',[mode,delay])
  try:
    page.goto('http://localhost:8765/receipt.html?order=10030'); visible()
    assert page.locator('#billNo').inner_text()=='10030' and page.locator('#issueDate').inner_text()=='2026-12-20'; assert page.locator('#issuerMarks').is_visible(); passed('numeric bill with fixed serial and date; approved fixture assets loaded')
    assert Decimal(re.sub(r'[^0-9.]','',page.locator('#total').inner_text()))==Decimal('300')
    assert Decimal(re.sub(r'[^0-9.]','',page.locator('#amountDue').inner_text()))==Decimal('0')
    passed('exact INR300 total and zero verified paid balance')
    page.wait_for_function('["issuerStamp","issuerSignature"].every(id=>{const i=document.getElementById(id);return i.complete&&i.naturalWidth>0})')
    def layout():
      return page.evaluate('''() => {const w=document.querySelector('.items-wrap'),m=document.getElementById('issuerMarks').getBoundingClientRect(),s=document.getElementById('receipt').getBoundingClientRect();return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,tableViewport:w.clientWidth,tableContent:w.scrollWidth,marks:{left:m.left,right:m.right},sheet:{left:s.left,right:s.right}}}''')
    desktop=layout(); assert desktop['documentWidth']<=desktop['width']; assert desktop['sheet']['left']<=desktop['marks']['left']<desktop['marks']['right']<=desktop['sheet']['right']
    report['desktop_layout']=desktop; capture('receipt-desktop.png'); passed('desktop layout contains bill and decoded synthetic marks')
    page.locator('#print').click(); page.wait_for_function('__test.prints===1'); passed('issued print waits for actual PNG decoding')
    # Verify genuine browser print-to-PDF layout (fixture-only output in temp location).
    pdf=page.pdf(path=str(output/'receipt-a4.pdf'),format='A4',print_background=True); assert pdf.startswith(b'%PDF'); import fitz
    doc=fitz.open(stream=pdf,filetype='pdf'); assert len(doc)==1
    printed=doc[0].get_text(); assert '10030' in printed and '2026-12-20' in printed and 'BILL OF SUPPLY' in printed and '300' in printed
    assert len(doc[0].get_images())>=1  # Identical fixture pixels can be deduplicated into one PDF image object.
    doc[0].get_pixmap(matrix=fitz.Matrix(1.5,1.5)).save(output/'receipt-a4-preview.png'); doc.close()
    report['pdf']='receipt-a4.pdf'; report['screenshots'].append('receipt-a4-preview.png'); passed('Chromium A4 print is one page with correct number, date, amount and marks')
    page.set_viewport_size({'width':390,'height':844}); mobile=layout()
    assert mobile['documentWidth']<=mobile['width']; assert mobile['tableContent']>mobile['tableViewport']
    assert mobile['sheet']['left']<=mobile['marks']['left']<mobile['marks']['right']<=mobile['sheet']['right']
    report['mobile_layout']=mobile; capture('receipt-mobile.png'); passed('390px mobile bill contains table scrolling and signer panel')
    reload_mode('draft'); visible(); assert page.locator('#issuerMarks').is_hidden(); assert page.locator('#issuerSignature').get_attribute('src') is None; assert page.locator('#issueDate').inner_text()==''; passed('draft hides signer assets and has no issue date')
    capture('receipt-draft-mobile.png')
    assert page.evaluate('__test.calls.filter(c=>c.name==="kgn_read_bill_signer_assets").length')==1; page.locator('#print').click(); page.wait_for_function('__test.prints===2'); passed('draft prints without requesting private signer assets')
    reload_mode('missing'); hidden(); page.wait_for_function('document.querySelector("#status").textContent.includes("लोड नहीं")'); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('missing version assets fail closed')
    reload_mode('tampered'); hidden(); page.wait_for_function('document.querySelector("#status").textContent.includes("लोड नहीं")'); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('hash mismatch fails closed')
    reload_mode('issued',500); page.wait_for_function('__test.calls.filter(c=>c.name==="kgn_read_bill_signer_assets").length>=4'); page.evaluate('()=>{__test.session=null;__test.auth("SIGNED_OUT")}'); page.wait_for_timeout(650); hidden(); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('logout during signer fetch cannot reveal stale marks')
    page.goto('http://localhost:8765/receipt.html?order='+fixture['id']); visible(); assert page.evaluate('__test.calls[0].name')=='kgn_app_payment_receipt'; assert page.locator('#billNo').inner_text()=='10030'; passed('legacy UUID URL works in same renderer')
    reload_mode('other'); hidden(); page.wait_for_function('document.querySelector("#status").textContent.includes("उपलब्ध नहीं")'); assert page.locator('#issuerSignature').get_attribute('src') is None; passed('no receipt from owner-only RPC means no assets displayed')
    assert report['unexpected_requests']==[],report['unexpected_requests']; assert page_errors==[],page_errors
    report['page_errors']=page_errors; report['passed']=True
    passed('all requests fulfilled locally; no real backend requests or browser errors')
  except Exception as error:
    report["failure"]=str(error); report["page_errors"]=page_errors
    try: capture("failure.png")
    except Exception: pass
    (output/"browser-report.json").write_text(json.dumps(report,indent=2,ensure_ascii=False))
    raise
  finally:
    browser.close()
print(f'{count}/{count} real browser fixture checks passed')
