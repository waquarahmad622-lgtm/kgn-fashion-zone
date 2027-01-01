/* Guest order requests and private tracking. All totals and transitions are server validated. */
(()=>{'use strict';
const words={hi:{checkout:'ऑर्डर का अनुरोध करें',title:'Delivery और payment',name:'खरीदार / दुकान का नाम',phone:'मोबाइल नंबर',address:'पूरा delivery address',city:'शहर',pin:'पिन कोड',method:'Payment option',online:'Online payment · दुकान की पुष्टि के बाद',cod:'Cash on delivery',consent:'मैं order और delivery के लिए नीचे बताए डेटा उपयोग से सहमत हूँ।',notice:'आपका नाम, फोन, पता और चुने गए सामान दुकान के सुरक्षित order database में सेव होंगे। ऑर्डर नंबर और private key इस browser में रखी जाएगी। दुकान पहले stock, shipping और final total की पुष्टि करेगी।',policy:'Order privacy notice पढ़ें',submit:'अनुरोध भेजें',track:'Order tracking',id:'ऑर्डर नंबर',key:'Private tracking key',find:'स्थिति देखें',saved:'Order request मिल गया। दुकान की पुष्टि बाकी है।',private:'यह key निजी रखें। दूसरे फोन पर tracking के लिए ऑर्डर नंबर और key दोनों चाहिए।',subtotal:'सामान का कुल',shipping:'Delivery charge',total:'Final total',pending:'पुष्टि बाकी',pay:'सुरक्षित payment पेज खोलें',refresh:'स्थिति refresh करें',empty:'पहले product का size और bundle चुनें।',unavailable:'Online ordering अभी चालू नहीं है। दुकान से संपर्क करें।',privacy:'Order privacy notice',status:{requested:'अनुरोध मिला',confirmed:'दुकान ने पुष्टि की',packed:'Packed',shipped:'Courier को दिया',out_for_delivery:'Delivery के लिए निकला',delivered:'Delivered',cancelled:'Cancelled',payment_verified:'Payment verified'},payment:'Payment',paid:'Payment verified',unpaid:'Payment बाकी',cod_due:'Delivery पर भुगतान',carrier:'Courier',courierTrack:'Courier पर tracking खोलें',source:'नीचे की delivery स्थिति दुकान द्वारा अपडेट की जाती है। Courier की ताज़ा स्थिति उसके tracking पेज पर देखें।'},
en:{checkout:'Request an order',title:'Delivery and payment',name:'Buyer / shop name',phone:'Mobile number',address:'Full delivery address',city:'City',pin:'PIN code',method:'Payment option',online:'Online payment · after store confirmation',cod:'Cash on delivery',consent:'I agree to the order and delivery data use described below.',notice:'Your name, phone, address and selected items will be saved in the store’s private order database. Your order number and private tracking key will be stored in this browser. The store confirms stock, delivery charges and the final total first.',policy:'Read order privacy notice',submit:'Send order request',track:'Order tracking',id:'Order number',key:'Private tracking key',find:'Track order',saved:'Order request received. Awaiting store confirmation.',private:'Keep this key private. Tracking on another phone needs both the order number and key.',subtotal:'Items subtotal',shipping:'Delivery charge',total:'Final total',pending:'Awaiting confirmation',pay:'Open secure payment page',refresh:'Refresh status',empty:'Choose a product size and bundle first.',unavailable:'Online ordering is not available yet. Contact the store.',privacy:'Order privacy notice',status:{requested:'Request received',confirmed:'Confirmed by store',packed:'Packed',shipped:'Handed to courier',out_for_delivery:'Out for delivery',delivered:'Delivered',cancelled:'Cancelled',payment_verified:'Payment verified'},payment:'Payment',paid:'Payment verified',unpaid:'Awaiting payment',cod_due:'Pay on delivery',carrier:'Courier',courierTrack:'Open courier tracking',source:'Delivery stages below are updated by the store. Open the courier page for its latest tracking updates.'},
ur:{checkout:'آرڈر کی درخواست کریں',title:'ڈیلیوری اور ادائیگی',name:'خریدار / دکان کا نام',phone:'موبائل نمبر',address:'مکمل ڈیلیوری پتہ',city:'شہر',pin:'پن کوڈ',method:'ادائیگی کا طریقہ',online:'آن لائن · دکان کی تصدیق کے بعد',cod:'ڈیلیوری پر نقد ادائیگی',consent:'میں درج ذیل آرڈر اور ڈیلیوری ڈیٹا کے استعمال سے متفق ہوں۔',notice:'آپ کا نام، فون، پتہ اور منتخب اشیاء دکان کے محفوظ آرڈر ڈیٹا بیس میں محفوظ ہوں گے۔ آرڈر نمبر اور نجی کلید اس براؤزر میں رہیں گی۔ دکان پہلے اسٹاک، ڈیلیوری خرچ اور آخری رقم کی تصدیق کرے گی۔',policy:'آرڈر کی رازداری پڑھیں',submit:'درخواست بھیجیں',track:'آرڈر ٹریکنگ',id:'آرڈر نمبر',key:'نجی ٹریکنگ کلید',find:'حالت دیکھیں',saved:'درخواست موصول ہوئی۔ دکان کی تصدیق باقی ہے۔',private:'یہ کلید نجی رکھیں۔ دوسرے فون پر آرڈر نمبر اور کلید دونوں درکار ہیں۔',subtotal:'اشیاء کی رقم',shipping:'ڈیلیوری خرچ',total:'آخری رقم',pending:'تصدیق باقی',pay:'محفوظ ادائیگی صفحہ کھولیں',refresh:'حالت دوبارہ دیکھیں',empty:'پہلے سائز اور بنڈل منتخب کریں۔',unavailable:'آن لائن آرڈر ابھی دستیاب نہیں۔ دکان سے رابطہ کریں۔',privacy:'آرڈر کی رازداری',status:{requested:'درخواست موصول',confirmed:'دکان نے تصدیق کی',packed:'پیک ہو گیا',shipped:'کوریئر کو دیا',out_for_delivery:'ڈیلیوری کے لیے روانہ',delivered:'پہنچ گیا',cancelled:'منسوخ',payment_verified:'ادائیگی کی تصدیق'},payment:'ادائیگی',paid:'ادائیگی کی تصدیق',unpaid:'ادائیگی باقی',cod_due:'ڈیلیوری پر ادائیگی',carrier:'کوریئر',courierTrack:'کوریئر ٹریکنگ کھولیں',source:'یہ مراحل دکان اپ ڈیٹ کرتی ہے۔ تازہ کوریئر حالت اس کے صفحے پر دیکھیں۔'}};
const directWords={"hi": {"checkout": "खरीदें / Checkout", "online": "अभी ऑनलाइन भुगतान करें", "notice": "आपकी जानकारी सुरक्षित order database में सेव होगी। उपलब्ध stock की जाँच अपने-आप होगी। ऑनलाइन केवल सामान की कीमत दें; delivery charge courier को अलग देना होगा।", "submit": "भुगतान करें", "saved": "Order तैयार है। अपना भुगतान पूरा करें।", "shippingCollect": "Courier को अलग देना होगा", "deliveryNote": "Delivery charge इस ऑनलाइन रकम में शामिल नहीं है। यह राशि courier को अलग देनी होगी; courier charge अलग से बताया जाएगा।", "payable": "अभी ऑनलाइन भुगतान", "received": "Order मिला", "busy": "सुरक्षित payment पेज खुल रहा है…", "retry": "भुगतान जारी रखें", "failed": "Checkout पूरा नहीं हुआ। इसी checkout को दोबारा खोलें या Order ID के साथ दुकान से संपर्क करें।", "expired": "इस checkout का समय समाप्त हो गया। सामान फिर चुनकर नया checkout करें।", "stockError": "चुनी मात्रा का stock उपलब्ध नहीं है। मात्रा कम करें या दुकान से संपर्क करें।", "priceError": "सामान की कीमत बदल गई है। Catalog refresh करके नई रकम जाँचें।", "review": "कुल रकम जाँचें", "unpriced": "इस सामान का ऑनलाइन rate उपलब्ध नहीं है। दुकान से संपर्क करें।"}, "en": {"checkout": "Buy / Checkout", "online": "Pay online now", "notice": "Your details are stored in the private order database. Available stock is checked automatically. Pay for items online; delivery charges are payable separately to the courier.", "submit": "Pay now", "saved": "Your order is ready. Complete your payment.", "shippingCollect": "Pay separately to courier", "deliveryNote": "Delivery charges are not included in this online amount. Pay the courier separately; the courier charge will be communicated separately.", "payable": "Pay online now", "received": "Order received", "busy": "Opening secure payment…", "retry": "Continue payment", "failed": "Checkout could not finish. Resume this checkout or contact the store with your Order ID.", "expired": "This checkout has expired. Select your items again and start a new checkout.", "stockError": "The selected quantity is not available. Reduce the quantity or contact the store.", "priceError": "Item prices have changed. Refresh the catalogue and review the new amount.", "review": "Review total", "unpriced": "An online price is not available for these items. Contact the store."}, "ur": {"checkout": "خریدیں / چیک آؤٹ", "online": "ابھی آن لائن ادائیگی کریں", "notice": "آپ کی معلومات محفوظ آرڈر ڈیٹابیس میں رکھی جائیں گی۔ دستیاب اسٹاک خودکار طور پر جانچا جائے گا۔ سامان کی قیمت آن لائن دیں؛ ڈیلیوری خرچ کوریئر کو الگ دینا ہوگا۔", "submit": "ادائیگی کریں", "saved": "آرڈر تیار ہے۔ اپنی ادائیگی مکمل کریں۔", "shippingCollect": "کوریئر کو الگ دینا ہوگا", "deliveryNote": "ڈیلیوری خرچ اس آن لائن رقم میں شامل نہیں ہے۔ یہ رقم کوریئر کو الگ دینی ہوگی؛ کوریئر کا خرچ الگ بتایا جائے گا۔", "payable": "ابھی آن لائن ادائیگی", "received": "آرڈر موصول ہوا", "busy": "محفوظ ادائیگی صفحہ کھل رہا ہے…", "retry": "ادائیگی جاری رکھیں", "failed": "چیک آؤٹ مکمل نہیں ہوا۔ اسی چیک آؤٹ کو دوبارہ کھولیں یا آرڈر آئی ڈی کے ساتھ دکان سے رابطہ کریں۔", "expired": "اس چیک آؤٹ کا وقت ختم ہو گیا۔ سامان دوبارہ منتخب کر کے نیا چیک آؤٹ کریں۔", "stockError": "منتخب مقدار کا اسٹاک دستیاب نہیں ہے۔ مقدار کم کریں یا دکان سے رابطہ کریں۔", "priceError": "سامان کی قیمت بدل گئی ہے۔ کیٹلاگ ریفریش کر کے نئی رقم دیکھیں۔", "review": "کل رقم دیکھیں", "unpriced": "اس سامان کی آن لائن قیمت دستیاب نہیں ہے۔ دکان سے رابطہ کریں۔"}};

const paymentReceiptCopy = {
  hi: { optIn: 'इस ऑर्डर की भुगतान रसीद मेरे रजिस्टर्ड नंबर पर WhatsApp से भेजें।', view: 'भुगतान रसीद देखें', billStatus: 'बिल की स्थिति देखें', failed: 'WhatsApp रसीद की अनुमति दर्ज नहीं हो सकी। भुगतान के बाद ऐप में रसीद देखें।' },
  en: { optIn: 'Send this order’s payment receipt to my registered number on WhatsApp.', view: 'View payment receipt', billStatus: 'View bill status', failed: 'WhatsApp consent could not be saved. The receipt will be available in the app after payment.' },
  ur: { optIn: 'اس آرڈر کی ادائیگی کی رسید میرے رجسٹرڈ نمبر پر واٹس ایپ سے بھیجیں۔', view: 'ادائیگی کی رسید دیکھیں', billStatus: 'بل کی حالت دیکھیں', failed: 'واٹس ایپ کی اجازت محفوظ نہیں ہو سکی۔ ادائیگی کے بعد رسید ایپ میں دیکھیں۔' }
};
const paymentReceiptWords = () => paymentReceiptCopy[document.documentElement.lang] || paymentReceiptCopy.hi;

async function saveOrderWhatsAppConsent(id) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const {data, error} = await sb.rpc('kgn_opt_in_order_whatsapp', {p_id: id}).abortSignal(controller.signal);
    if (!error && data === true) return;
  } catch {} finally {
    clearTimeout(timeout);
  }
  toast(paymentReceiptWords().failed);
}

const t=()=>words[document.documentElement.lang]||words.hi,$=id=>document.getElementById(id),esc=v=>safeText(v);
const dw=()=>directWords[document.documentElement.lang]||directWords.hi;
let cfg=null,current=null,placing=false,pendingToken='',pendingBody='',lastOrder=null,accountId='',trackingEpoch=0,trackingBusy=false,lastTrackKey='';
const KEY='kgn_private_orders_v34',ATTEMPT='kgn_checkout_attempt_v36';let saved=[];
try{const data=JSON.parse(localStorage.getItem(KEY)||'[]');if(Array.isArray(data))saved=data.filter(x=>/^[a-f0-9-]{36}$/.test(x.id)&&/^[a-f0-9]{64}$/.test(x.token)).slice(-20)}catch{}
const isDirect=()=>Boolean(cfg?.direct_checkout_enabled&&cfg?.online_enabled&&$('kgnPayment')?.value!=='cod');
const statusText=(el,text,error=false)=>{el.textContent=text;el.className=error?'kgn-commerce-error':''};
function safeLink(value,payment=false){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return '';if(payment&&!['rzp.io','rzp.pay','razorpay.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))return '';return u.href}catch{return ''}}
function errorText(message){const s=String(message||'');if(/retailer/i.test(s))return window.KGNRetailer?.locked()||s;if(/mobile verification|verify.*mobile|phone verification/i.test(s)){window.KGNPhone?.invalidate();return window.KGNPhone?.needed()||s}if(/expired/i.test(s))return dw().expired;if(/stock|availability/i.test(s))return dw().stockError;if(/price|total changed/i.test(s))return dw().priceError;return dw().failed}
const orderNumberPattern = /^[1-9][0-9]{4,14}$/;
const orderReference = order => orderNumberPattern.test(order.order_number) ? String(order.order_number) : order.id;
function remember(id,key,orderNumber){
 const previous=saved.find(x=>x.id===id);
 current={id,token:key,order_number:orderNumber ?? previous?.order_number};
 saved=saved.filter(x=>x.id!==id).concat({...previous,...current}).slice(-20);
 localStorage.setItem(KEY,JSON.stringify(saved));
 $('kgnTrackId').value=orderReference(current);
 $('kgnTrackKey').value=key;
 document.dispatchEvent(new Event('kgn:orders-changed'));
}
function totalPaise(){const lines=window.KGNBundle?.getLines()||[];let amount=0;if(!lines.length)return null;for(const x of lines){const p=products.find(z=>z.id===x.id);if(!p)return null;const price=window.KGNBundle.priceFor(p,x.size);if(price===null||!Number.isFinite(price)||price<=0)return null;amount+=Math.round(price*100)*x.pieces*x.bundles}return Number.isSafeInteger(amount)&&amount>0?amount:null}
function updateTotal(){if(!$('kgnCheckoutTotal'))return;const direct=isDirect(),w=direct?{...t(),...dw()}:t(),total=totalPaise();$('kgnOpenOrder').textContent=cfg?.direct_checkout_enabled&&cfg.online_enabled?dw().checkout:t().checkout;$('kgnCheckoutTotal').hidden=!direct;$('kgnCheckoutTotal').innerHTML=direct?`<h3>${esc(dw().review)}</h3><dl><dt>${esc(dw().payable)}</dt><dd>${total===null?'—':esc(money(total/100))}</dd><dt>${esc(t().shipping)}</dt><dd>${esc(dw().shippingCollect)}</dd></dl><p class="kgn-commerce-note">${esc(dw().deliveryNote)}</p>`:'';$('kgnCheckoutNotice').textContent=w.notice+' '+(window.KGNCustomerData?.retentionNotice()||'');$('kgnSubmitOrder').textContent=direct&&total!==null?`${w.submit} · ${money(total/100)}`:w.submit;$('kgnSubmitOrder').disabled=placing||(direct&&total===null)||(Boolean(cfg?.phone_verification_required)&&!window.KGNPhone?.getToken());
 const whatsapp = $('kgnWhatsAppPay');
 whatsapp.hidden = !(direct && cfg?.retailer_access_required);
 $('kgnOrderWhatsAppConsent').hidden = whatsapp.hidden;
 whatsapp.disabled = $('kgnSubmitOrder').disabled;
}
function whatsappCopy() {
  const labels = {
    hi: { button: 'WhatsApp पर भुगतान लिंक लें', title: 'अपना भुगतान कोड कॉपी करें। WhatsApp पर “KGNPAY” भेजें और फिर यह कोड उसी चैट में भेजें।', copy: 'कोड कॉपी करें', copied: 'कोड कॉपी हो गया', open: 'WhatsApp खोलें', unavailable: 'WhatsApp लिंक इस ऑर्डर के लिए उपलब्ध नहीं है। रजिस्टर नंबर जाँचें या नीचे ऐप का भुगतान लिंक इस्तेमाल करें।' },
    en: { button: 'Get payment link on WhatsApp', title: 'Copy your payment code. Send “KGNPAY” on WhatsApp, then send the code in the same chat.', copy: 'Copy code', copied: 'Code copied', open: 'Open WhatsApp', unavailable: 'WhatsApp payment is unavailable for this order. Check your registered number or use the app payment link below.' },
    ur: { button: 'واٹس ایپ پر ادائیگی کا لنک لیں', title: 'اپنا ادائیگی کوڈ کاپی کریں۔ واٹس ایپ پر “KGNPAY” اور پھر اسی چیٹ میں کوڈ بھیجیں۔', copy: 'کوڈ کاپی کریں', copied: 'کوڈ کاپی ہو گیا', open: 'واٹس ایپ کھولیں', unavailable: 'اس آرڈر کے لیے واٹس ایپ ادائیگی دستیاب نہیں۔ رجسٹرڈ نمبر چیک کریں یا نیچے ایپ کا لنک استعمال کریں۔' },
  };
  return labels[document.documentElement.lang] || labels.hi;
}
async function showWhatsAppPayment(orderId) {
  const labels = whatsappCopy();
  const { data, error } = await sb.functions.invoke('kgn-whatsapp-pay', {
    body: { action: 'issue', order_id: orderId },
  });
  if (current?.id !== orderId) return;
  let destination;
  try { destination = new URL(data?.whatsapp_url); } catch {}
  const token = destination?.searchParams.get('text')?.match(/^KGNPAY ([0-9a-f]{32})$/)?.[1];
  if (error || !token || destination.origin !== 'https://wa.me' || destination.pathname !== '/917388111630') {
    statusText($('kgnOrderMessage'), labels.unavailable, true);
    return;
  }
  const panel = document.createElement('div');
  panel.className = 'kgn-commerce-note';
  const description = document.createElement('p');
  description.textContent = labels.title;
  const code = document.createElement('input');
  code.type = 'text';
  code.readOnly = true;
  code.dir = 'ltr';
  code.value = token;
  code.setAttribute('aria-label', labels.copy);
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn btn-outline full';
  copy.textContent = labels.copy;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(token);
      copy.textContent = labels.copied;
    } catch {
      code.focus();
      code.select();
    }
  };
  const chat = document.createElement('a');
  chat.className = 'btn btn-red full';
  destination.searchParams.set('text', 'KGNPAY');
  chat.href = destination.href;
  chat.target = '_blank';
  chat.rel = 'noopener noreferrer';
  chat.textContent = labels.open;
  panel.append(description, code, copy, chat);
  $('kgnOrderReceipt').prepend(panel);
  statusText($('kgnOrderMessage'), '');
}
function install(){
 const checkout=document.createElement('section');checkout.id='kgnCheckout';checkout.className='kgn-commerce-box';checkout.hidden=true;checkout.innerHTML='<button id="kgnOpenOrder" type="button" class="btn btn-red full"></button><form id="kgnOrderForm" hidden></form><p id="kgnOrderMessage" role="status"></p><div id="kgnOrderReceipt" class="kgn-order-result"></div>';$('enquiryForm').before(checkout);
 const track=document.createElement('section');track.className='information kgn-commerce-box';track.id='kgnTrackPanel';track.innerHTML='<h3 id="kgnTrackTitle"></h3><form id="kgnTrackForm"><label for="kgnTrackId" id="kgnTrackIdLabel"></label><input id="kgnTrackId" required maxlength="36" autocomplete="off" dir="ltr"><label for="kgnTrackKey" id="kgnTrackKeyLabel"></label><input id="kgnTrackKey" required maxlength="64" autocomplete="off" dir="ltr"><button id="kgnTrackSubmit" class="btn btn-red full" type="submit"></button></form><p id="kgnTrackMessage" role="status"></p><div id="kgnTrackResult" class="kgn-order-result"></div>';$('kgnPrivacyInfo').before(track);
 $('kgnOpenOrder').onclick=()=>{if(window.KGNSharedCart?.checkout()){window.KGNSharedCart.resume();return;}if(window.KGNRetailer&&!window.KGNRetailer.allowed()){window.KGNRetailer.open();return;}if(!window.KGNBundle?.ready()||!window.KGNBundle.getLines().length){toast(t().empty);return}$('kgnOrderForm').hidden=!$('kgnOrderForm').hidden;updateTotal()};
 $('kgnOrderForm').onsubmit=place;$('kgnTrackForm').onsubmit=async e=>{e.preventDefault();await trackOrder($('kgnTrackId').value.trim(),$('kgnTrackKey').value.trim())};
 if(saved.length){$('kgnTrackId').value=orderReference(saved[saved.length-1]);$('kgnTrackKey').value=saved[saved.length-1].token}
 document.addEventListener('kgn:cart-updated',updateTotal);
 translate();const original=window.applyLang;window.applyLang=function(...args){original(...args);translate()};
 const old=window.refreshCloud;window.refreshCloud=async function(...args){await old(...args);await loadConfig()};loadConfig();
 document.addEventListener('kgn:retailer-profile',e=>{const next=e.detail?.user_id||'';if(next===accountId){refreshTrackedOrder();return}accountId=next;trackingEpoch++;trackingBusy=false;lastTrackKey='';$('kgnTrackSubmit').disabled=false;lastOrder=null;current=null;$('kgnOrderReceipt').replaceChildren();$('kgnTrackResult').replaceChildren();$('kgnTrackId').value='';$('kgnTrackKey').value='';});
 const returned=new URL(location.href).searchParams.get('checkout_return');const record=saved.find(x=>x.id===returned);
 if(record){$('kgnTrackId').value=record.id;$('kgnTrackKey').value=record.token;setPage('more');trackOrder(record.id,record.token);$('kgnTrackPanel').scrollIntoView({block:'start'});history.replaceState(null,'',location.pathname)}
 window.addEventListener('pageshow',refreshTrackedOrder);
}
function translate(){const w=t();$('kgnOpenOrder').textContent=w.checkout;$('kgnTrackTitle').textContent=w.track;$('kgnTrackIdLabel').textContent=w.id;$('kgnTrackKeyLabel').textContent=w.key;$('kgnTrackSubmit').textContent=w.find;
 const form=$('kgnOrderForm'),values={};for(const el of form.elements)if(el.name)values[el.name]=el.type==='checkbox'?el.checked:el.value;
 form.innerHTML=`<h3>${w.title}</h3><label for="kgnBuyer">${w.name}</label><input name="name" id="kgnBuyer" required minlength="2" maxlength="100" autocomplete="name"><label for="kgnPhone">${w.phone}</label><input name="phone" id="kgnPhone" type="tel" required pattern="[6-9][0-9]{9}" maxlength="10" inputmode="numeric" autocomplete="tel-national"><div id="kgnPhoneVerification" hidden></div><label for="kgnAddress">${w.address}</label><textarea name="address" id="kgnAddress" required minlength="10" maxlength="500" rows="3" autocomplete="street-address"></textarea><label for="kgnCity">${w.city}</label><input name="city" id="kgnCity" required minlength="2" maxlength="100" autocomplete="address-level2"><label for="kgnPin">${w.pin}</label><input name="pincode" id="kgnPin" required pattern="[1-9][0-9]{5}" maxlength="6" inputmode="numeric" autocomplete="postal-code"><label for="kgnPayment">${w.method}</label><select name="payment" id="kgnPayment" required>${cfg?.online_enabled?`<option value="online">${cfg.direct_checkout_enabled?dw().online:w.online}</option>`:''}${cfg?.cod_enabled?`<option value="cod">${w.cod}</option>`:''}</select><div id="kgnDeliveryPreview" class="kgn-delivery-preview" hidden></div><div id="kgnCheckoutTotal" class="kgn-checkout-total" aria-live="polite" hidden></div><p class="kgn-commerce-note"><span id="kgnCheckoutNotice"></span> <a href="./order-privacy.html" target="_blank" rel="noopener">${w.policy} ↗</a></p><label><input type="checkbox" name="consent" required> ${w.consent}</label><label id="kgnOrderWhatsAppConsent" hidden><input type="checkbox" name="whatsappReceipt"> ${paymentReceiptWords().optIn}</label><button class="btn btn-red full" id="kgnSubmitOrder" type="submit">${w.submit}</button><button class="btn btn-outline full" id="kgnWhatsAppPay" type="submit" hidden>${esc(whatsappCopy().button)}</button>`;
 for(const el of form.elements)if(el.name&&values[el.name]!==undefined){if(el.type==='checkbox')el.checked=values[el.name];else if(el.tagName!=='SELECT'||Array.from(el.options).some(o=>o.value===values[el.name]))el.value=values[el.name]}
 document.dispatchEvent(new Event('kgn:checkout-form'));window.KGNPhone?.attach({required:cfg?.phone_verification_required,onChange:updateTotal});$('kgnPayment').onchange=updateTotal;updateTotal();if(lastOrder)renderOrder($('kgnTrackResult'),lastOrder);
}
async function loadConfig(){if(!sb)return;const {data,error}=await sb.from('kgn_commerce_settings').select('*').eq('id',1).maybeSingle();if(placing)return;const next=error?null:data,changed=JSON.stringify(cfg)!==JSON.stringify(next);cfg=next;$('kgnCheckout').hidden=!(cfg?.orders_enabled&&(cfg.online_enabled||cfg.cod_enabled));if(changed)translate();else updateTotal()}
function token(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')}
async function attemptKey(fingerprint){const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprint))),b=>b.toString(16).padStart(2,'0')).join('');let attempt;try{attempt=JSON.parse(localStorage.getItem(ATTEMPT)||'null')}catch{}if(attempt?.fingerprint===digest&&/^[a-f0-9]{64}$/.test(attempt.token))return attempt.token;const value=token();localStorage.setItem(ATTEMPT,JSON.stringify({fingerprint:digest,token:value}));return value}
function receipt(direct=false,url=''){const w=direct?{...t(),...dw()}:t();$('kgnOrderReceipt').innerHTML=`<p><strong>${esc(w.saved)}</strong></p><p>${w.id}</p><code>${esc(orderReference(current))}</code><p>${w.key}</p><code>${esc(current.token)}</code><p>${w.private}</p>${url?`<a class="btn btn-red full" id="kgnContinuePayment" href="${esc(url)}">${esc(dw().retry)}</a>`:''}${direct&&cfg?.retailer_access_required&&/^[a-f0-9-]{36}$/i.test(current.id)?`<a class="btn btn-outline full" href="./receipt.html?order=${encodeURIComponent(current.id)}">${esc(paymentReceiptWords().billStatus)}</a>`:''}<button class="btn btn-outline full" type="button" id="kgnGoTrack">${w.track}</button>`;$('kgnGoTrack').onclick=()=>{setPage('more');$('kgnTrackId').value=orderReference(current);$('kgnTrackKey').value=current.token;trackOrder(orderReference(current),current.token);$('kgnTrackPanel').scrollIntoView({behavior:'smooth',block:'start'})}}
async function invokeCheckout(body){const phoneToken=!body.id?window.KGNPhone?.getToken(body.buyer?.phone):'';const opts={body:{...body,phone_verification:Boolean(phoneToken)}};if(phoneToken)opts.headers={'x-kgn-phone-authorization':'Bearer '+phoneToken};const result=await sb.functions.invoke('kgn-checkout',opts);let data=result.data;if(result.error?.context){try{data=await result.error.context.clone().json()}catch{}}if(data?.id&&!data.shared_existing&&/^[a-f0-9-]{36}$/.test(data.id)){remember(data.id,body.token,data.order_number);receipt(true)}if(result.error||data?.error)throw Error(data?.error||dw().failed);return data}
async function continuePayment(data, viaWhatsApp = false) {
  if (data.paid) {
    setPage('more');
    await trackOrder(current.id, current.token);
    return;
  }
  const url = safeLink(data.url, true);
  if (!url) throw Error(dw().failed);
  const orderId = current.id;
  receipt(true, url);
  if (viaWhatsApp) {
    await showWhatsAppPayment(orderId);
    return;
  }
  statusText($('kgnOrderMessage'), dw().busy);
  location.assign(url);
}
async function place(e){e.preventDefault();if(window.KGNSharedCart?.checkout()){window.KGNSharedCart.resume();return;}if(placing)return;if(window.KGNRetailer&&!window.KGNRetailer.allowed()){window.KGNRetailer.open();return;}if(!cfg?.orders_enabled||!sb){toast(t().unavailable);return}const form=$('kgnOrderForm');if(!form.reportValidity())return;if(cfg?.phone_verification_required&&!window.KGNPhone?.getToken()){statusText($('kgnOrderMessage'),window.KGNPhone?.needed()||'Verify your mobile OTP before payment.',true);return}
 const lines=(window.KGNBundle?.getLines()||[]).map(line=>{
  const product=products.find(item=>item.id===line.id);
  const rate=window.KGNBundle.priceFor(product,line.size);
  return {...line,expected_unit_paise:rate===null?null:Math.round(rate*100)};
 });if(!window.KGNBundle?.ready()||!lines.length){toast(t().empty);return}
 const buyer={name:form.elements.name.value.trim(),phone:form.elements.phone.value.trim(),address:form.elements.address.value.trim(),city:form.elements.city.value.trim(),pincode:form.elements.pincode.value.trim()};const method=form.elements.payment.value,direct=isDirect();
 const wantsWhatsAppReceipt=direct && cfg.retailer_access_required && form.elements.whatsappReceipt.checked;
 const fingerprint=JSON.stringify({buyer,lines,method});
 window.KGNCustomerData?.capture();placing=true;updateTotal();statusText($('kgnOrderMessage'),direct?dw().busy:'…');
 try{
  if(direct){const expected=totalPaise();if(expected===null)throw Error(dw().unpriced);pendingToken=await attemptKey(fingerprint);const data=await invokeCheckout({buyer,lines,token:pendingToken,policy:cfg.policy_version,expected_subtotal:expected});if(data.shared_existing){await window.KGNSharedCart?.refresh();window.KGNSharedCart?.resume();return}if(wantsWhatsAppReceipt)await saveOrderWhatsAppConsent(data.id);await continuePayment(data,e.submitter?.id==='kgnWhatsAppPay');return}
  if(!pendingToken||pendingBody!==fingerprint){pendingToken=token();pendingBody=fingerprint}
  const args={p_buyer:buyer,p_lines:lines,p_payment:method,p_token:pendingToken,p_policy:cfg.policy_version};const {data,error}=await (cfg.phone_verification_required?window.KGNPhone.placeOrder(args):sb.rpc('kgn_place_order',args));if(error)throw error;remember(data.id,pendingToken,data.order_number);receipt();form.reset();form.hidden=true;statusText($('kgnOrderMessage'),'');pendingToken='';pendingBody='';
 }catch(err){statusText($('kgnOrderMessage'),direct?errorText(err.message):err.message||dw().failed,true);if(/expired/i.test(err.message)){localStorage.removeItem(ATTEMPT);pendingToken=''}}finally{placing=false;updateTotal()}
}
async function resumePayment(id,key){if(placing)return;placing=true;statusText($('kgnTrackMessage'),dw().busy);try{await continuePayment(await invokeCheckout({id,token:key}))}catch(err){statusText($('kgnTrackMessage'),errorText(err.message),true)}finally{placing=false;updateTotal()}}
function refreshTrackedOrder(){if(document.hidden||placing||trackingBusy||!lastOrder)return;const id=$('kgnTrackId').value.trim(),key=$('kgnTrackKey').value.trim();if((id===orderReference(lastOrder)||id===lastOrder.id)&&key===lastTrackKey)return trackOrder(id,key)}
async function trackOrder(id,key){if(!sb){statusText($('kgnTrackMessage'),t().unavailable,true);return}const isOrderNumber=orderNumberPattern.test(id);if((!isOrderNumber&&!/^[0-9a-f-]{36}$/i.test(id))||!/^[0-9a-f]{64}$/i.test(key)){statusText($('kgnTrackMessage'),'Check the order number and private key.',true);return}const serial=++trackingEpoch;trackingBusy=true;$('kgnTrackSubmit').disabled=true;$('kgnTrackResult').replaceChildren();statusText($('kgnTrackMessage'),'…');try{const {data,error}=await (isOrderNumber
  ? sb.rpc('kgn_track_order_number',{p_order_number:id,p_token:key})
  : sb.rpc('kgn_track_order',{p_id:id,p_token:key}));if(error)throw error;if(serial!==trackingEpoch)return;lastOrder=data;lastTrackKey=key;
 const record=saved.find(x=>x.id===data.id && x.token===key);
 if(record && data.order_number && record.order_number!==data.order_number){
  record.order_number=data.order_number;
  localStorage.setItem(KEY,JSON.stringify(saved));
 }
 if($('kgnTrackId').value.trim()===id && $('kgnTrackKey').value.trim()===key){
  $('kgnTrackId').value=orderReference(data);
 }
 window.KGNCustomerData?.saveOrder(data);renderOrder($('kgnTrackResult'),data);statusText($('kgnTrackMessage'),'');if(data.checkout_mode==='direct'&&data.payment_status==='paid'){const record=saved.find(x=>x.id===data.id);if(record&&!record.cartCleared){window.KGNBundle?.clearPurchased?.(data.items);record.cartCleared=true;localStorage.setItem(KEY,JSON.stringify(saved))}try{const a=JSON.parse(localStorage.getItem(ATTEMPT)||'null');if(a?.token===key)localStorage.removeItem(ATTEMPT)}catch{}}}catch(err){if(serial!==trackingEpoch)return;lastOrder=null;lastTrackKey='';statusText($('kgnTrackMessage'),!cfg?t().unavailable:err.message||dw().failed,true)}finally{if(serial===trackingEpoch){trackingBusy=false;$('kgnTrackSubmit').disabled=false}}}
function renderOrder(host,o){const direct=o.checkout_mode==='direct',w=t(),label=s=>direct&&s==='confirmed'?dw().received:w.status[s]||s,currency=n=>money(n/100),stages=direct?['confirmed','packed','shipped','out_for_delivery','delivered']:['requested','confirmed','packed','shipped','out_for_delivery','delivered'];const pay=safeLink(o.payment_url,true),courier=safeLink(o.tracking_url),collect=o.delivery_payment==='courier_collect';host.innerHTML=`<h3>${esc(label(o.status))}</h3><p>${esc(w.id)} <bdi>${esc(orderReference(o))}</bdi></p><p>${esc(new Date(o.created_at).toLocaleString())}</p><dl><dt>${w.subtotal}</dt><dd>${currency(o.subtotal_paise)}</dd><dt>${w.shipping}</dt><dd>${collect?esc(dw().shippingCollect):o.shipping_paise===null?w.pending:currency(o.shipping_paise)}</dd><dt>${collect?esc(dw().payable):w.total}</dt><dd>${o.shipping_paise===null?w.pending:currency(o.subtotal_paise+o.shipping_paise)}</dd><dt>${w.payment}</dt><dd>${o.payment_status==='paid'?w.paid:o.payment_method==='cod'?w.cod_due:w.unpaid}</dd></dl>${collect?`<p class="kgn-commerce-note">${esc(dw().deliveryNote)}</p>`:''}<p>${w.source}</p><p class="kgn-commerce-note">${esc(window.KGNCustomerData?.retentionNotice()||'')}</p><ol class="kgn-order-timeline">${(o.status==='cancelled'?[stages[0],'cancelled']:stages).map(s=>{const event=o.events.find(x=>x.status===s);return `<li class="${event?'done':''}">${esc(label(s))}${event?`<small>${esc(new Date(event.at).toLocaleString())}</small>`:''}</li>`}).join('')}</ol>${o.courier?`<p><strong>${w.carrier}: ${esc(o.courier)}</strong><br>${esc(o.awb)}</p>`:''}${courier?`<a class="btn btn-outline full" href="${esc(courier)}" target="_blank" rel="noopener noreferrer">${w.courierTrack} ↗</a>`:''}${pay&&o.payment_status!=='paid'?`<a class="btn btn-red full" href="${esc(pay)}" ${direct?'':'target="_blank" rel="noopener noreferrer"'}>${w.pay} ↗</a>`:''}${direct&&!pay&&o.status==='confirmed'&&o.payment_status==='unpaid'?`<button type="button" class="btn btn-red full" id="kgnResumeCheckout">${esc(dw().retry)}</button>`:''}${direct&&(o.payment_status==='paid'||cfg?.retailer_access_required)&&/^[a-f0-9-]{36}$/i.test(o.id)?`<a class="btn btn-outline full" href="./receipt.html?order=${encodeURIComponent(o.id)}">${esc(o.payment_status==='paid'?paymentReceiptWords().view:paymentReceiptWords().billStatus)}</a>`:''}<button type="button" class="btn btn-outline full" id="kgnRefreshOrder">${w.refresh}</button>`;host.querySelector('#kgnRefreshOrder').onclick=()=>trackOrder($('kgnTrackId').value.trim(),$('kgnTrackKey').value.trim());const resume=host.querySelector('#kgnResumeCheckout');if(resume)resume.onclick=()=>resumePayment(o.id,$('kgnTrackKey').value.trim())}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();
