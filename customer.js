const garmentCategoryDefinitions = typeof KGN_GARMENT_CATEGORIES === 'undefined' ? [] : KGN_GARMENT_CATEGORIES;
'use strict';
// Read-only customer client. Server-side RLS is the actual access boundary.
const $=id=>document.getElementById(id);
const T={
hi:{onlyWholesale:'केवल थोक ग्राहकों के लिए',search:'कलेक्शन या प्रोडक्ट खोजें',branchWarning:'सावधान! हमारी कोई दूसरी ब्रांच नहीं है।',bannerKicker:'K.G.N. WHOLESALE',bannerTitle:'फैशन की नई पहचान',bannerSub:'लेडीज़, जेंट्स और किड्स कलेक्शन एक ही जगह।',explore:'कलेक्शन देखें →',seasonKicker:'सीज़नल एडिट',seasonTitle:'सीज़नल कलेक्शन',seasonSub:'अपनी दुकान के लिए उपलब्ध डिज़ाइन की जानकारी लें।',browse:'अभी देखें →',trustedTitle:'सीधी थोक इन्क्वायरी',trustedSub:'पसंद के आइटम चुनें और WhatsApp पर अपनी ज़रूरत भेजें।',contact:'संपर्क करें →',illustration:'नमूना चित्र',benefitWholesale:'थोक बिक्री',benefitRange:'फैंसी गारमेंट्स',benefitWhatsApp:'WhatsApp इन्क्वायरी',browseBy:'EXPLORE',shopByCategory:'कैटेगरी चुनें',viewAll:'सभी देखें →',freshEdit:'LATEST EDIT',newArrivals:'नई आवक',featuredBrands:'हमारे कलेक्शन',ladiesEdit:'लेडीज़ एडिट',gentsEdit:'जेंट्स एडिट',kidsEdit:'किड्स एडिट',curated:'CURATED',featured:'फ़ीचर्ड कलेक्शन',festivalTag:'सीज़नल कलेक्शन',festivalTitle:'सीज़न के लिए कलेक्शन देखें',festivalSub:'उपलब्ध साइज़, रंग, स्टॉक और थोक रेट पूछें।',realNoticeTitle:'दुकान की सही पहचान',realNotice:'हमारी कोई दूसरी ब्रांच नहीं है। सामने मोटरसाइकिल स्टैंड पर पार्किंग उपलब्ध है।',directions:'पता और संपर्क →',collection:'सभी कलेक्शन',newNote:'यहाँ केवल नई आवक चिह्नित किए गए प्रोडक्ट दिखेंगे।',enquiry:'इन्क्वायरी',notOrder:'यह इन्क्वायरी है, पक्का ऑर्डर नहीं।',selected:'चुने गए आइटम',buyer:'दुकान / खरीदार का नाम',city:'शहर / मार्केट',sendWhatsApp:'WhatsApp पर इन्क्वायरी भेजें',copyEnquiry:'इन्क्वायरी कॉपी करें',address:'दुकान का पता',openMap:'मैप खोलें ↗',phone:'मोबाइल नंबर',important:'महत्वपूर्ण सूचना',branchFull:'केवल थोक ग्राहकों के लिए। हमारी कोई दूसरी ब्रांच नहीं है। नक़लियों से सावधान। सामने मोटरसाइकिल स्टैंड पर पार्किंग करें।',whatsApp:'WhatsApp',adminTitle:'प्रोडक्ट मैनेजमेंट',adminExplain:'इस फ़ोन के ब्राउज़र में फोटो, रेट और स्टॉक की जानकारी बदलें। बदलाव दूसरे ग्राहकों तक अपने-आप नहीं पहुँचते।',openAdmin:'लोकल एडमिन एडिटर खोलें',back:'वापस →',localWarning:'यह केवल इस डिवाइस का लोकल एडिटर है; सुरक्षित ऑनलाइन एडमिन लॉगिन या क्लाउड सिंक नहीं है। ग्राहकों के लिए अपडेट करने हेतु catalog.json साइट पर अपलोड करें।',settings:'स्टोर बैनर सेटिंग',showFestive:'सीज़नल बैनर दिखाएँ',saveSettings:'सेटिंग सेव करें',manageProducts:'प्रोडक्ट सूची',addProduct:'+ नया प्रोडक्ट',cancel:'रद्द करें',nameHi:'नाम — हिन्दी',nameEn:'Name — English',nameUr:'نام — اردو',descHi:'विवरण — हिन्दी',descEn:'Description — English',descUr:'تفصیل — اردو',sku:'प्रोडक्ट कोड / SKU',category:'कैटेगरी',rate:'थोक रेट (₹)',saleRate:'सेल रेट (₹)',moq:'न्यूनतम मात्रा',unit:'रेट की यूनिट',uploadPhoto:'असली स्टॉक फोटो जोड़ें',photoHint:'फोटो छोटी करके इसी ब्राउज़र में सेव होगी। वास्तविक स्टॉक फोटो अपलोड करें।',markNew:'नई आवक',markFeatured:'फ़ीचर्ड',markActive:'ग्राहकों को दिखाएँ',saveProduct:'प्रोडक्ट सेव करें',deleteProduct:'प्रोडक्ट हटाएँ',backupTitle:'बैकअप और पब्लिशिंग',backupExplain:'प्रोडक्ट और फोटो catalog.json में एक्सपोर्ट करें। लाइव ग्राहकों के लिए वेबसाइट पर catalog.json बदलें; सिर्फ यहाँ सेव करने से लाइव साइट नहीं बदलती।',exportCatalog:'catalog.json एक्सपोर्ट करें',importCatalog:'catalog.json इम्पोर्ट करें',resetDemo:'लोकल बदलाव रीसेट करें',home:'होम',newShort:'नया',more:'और',ladies:'लेडीज़',gents:'जेंट्स',kids:'किड्स',all:'सभी',sample:'नमूना चित्र',newBadge:'नई आवक',saleBadge:'सेल',rateAsk:'रेट पूछें',moqLabel:'न्यूनतम',addEnquiry:'+ इन्क्वायरी में जोड़ें',added:'✓ इन्क्वायरी में जोड़ा',noResults:'इस कैटेगरी में कोई प्रोडक्ट नहीं मिला।',noNew:'नई आवक अभी प्रकाशित नहीं की गई है।',emptyCart:'इन्क्वायरी अभी खाली है। कलेक्शन से प्रोडक्ट चुनें।',edit:'एडिट करें',units:{piece:'पीस',set:'सेट',dozen:'दर्जन'},confirmDelete:'इस प्रोडक्ट को हटाएँ?',confirmReset:'इस ब्राउज़र के सभी लोकल बदलाव हटाएँ?',saved:'सेव हो गया',photoReady:'फोटो तैयार है',imported:'कैटलॉग इम्पोर्ट हो गया',exported:'कैटलॉग एक्सपोर्ट हो गया',invalidFile:'फ़ाइल मान्य नहीं है',storageWarning:'ब्राउज़र में जगह कम है; JSON एक्सपोर्ट करके बैकअप रखें।',noCart:'पहले प्रोडक्ट चुनें',noLink:'पब्लिश करने के बाद शेयर लिंक मिलेगा',updatedLocally:'लोकल अपडेट सेव हुआ; साइट पर बदलाव के लिए catalog.json अपलोड करें',needName:'नाम और कैटेगरी भरें',invalidRate:'रेट, सेल रेट और MOQ जाँचें',saleRule:'सेल रेट, मूल रेट से कम होना चाहिए',invalidPhoto:'केवल JPG, PNG या WebP फोटो चुनें (अधिकतम 10 MB)।'},
en:{onlyWholesale:'WHOLESALE CUSTOMERS ONLY',search:'Search collection or products',branchWarning:'Beware: We have no other branch.',bannerKicker:'K.G.N. WHOLESALE',bannerTitle:'Fashion is our identity',bannerSub:'Ladies, Gents & Kids collections in one place.',explore:'Explore collection →',seasonKicker:'SEASONAL EDIT',seasonTitle:'Seasonal collection',seasonSub:'Ask about available designs for your store.',browse:'Browse now →',trustedTitle:'Direct wholesale enquiries',trustedSub:'Select items and send your requirements on WhatsApp.',contact:'Contact us →',illustration:'Sample image',benefitWholesale:'Wholesale only',benefitRange:'Fancy garments',benefitWhatsApp:'WhatsApp enquiry',browseBy:'EXPLORE',shopByCategory:'Shop by category',viewAll:'View all →',freshEdit:'LATEST EDIT',newArrivals:'New arrivals',featuredBrands:'Our collections',ladiesEdit:'Ladies edit',gentsEdit:'Gents edit',kidsEdit:'Kids edit',curated:'CURATED',featured:'Featured collection',festivalTag:'SEASONAL COLLECTION',festivalTitle:'Explore this season’s styles',festivalSub:'Enquire about available sizes, colours, stock and wholesale prices.',realNoticeTitle:'Know the genuine store',realNotice:'We have no other branch. Parking is available at the motorcycle stand opposite.',directions:'Address & contact →',collection:'All collections',newNote:'Only products marked as new by the editor appear here.',enquiry:'Enquiry',notOrder:'This is an enquiry, not a confirmed order.',selected:'Selected items',buyer:'Shop / buyer name',city:'City / market',sendWhatsApp:'Send enquiry on WhatsApp',copyEnquiry:'Copy enquiry',address:'Store address',openMap:'Open map ↗',phone:'Phone numbers',important:'Important notice',branchFull:'Wholesale customers only. No other branch. Beware of duplicates. Please park at the motorcycle stand opposite.',whatsApp:'WhatsApp',adminTitle:'Product management',adminExplain:'Edit products, photos, price and availability in this browser. Changes do not automatically sync to customers.',openAdmin:'Open local catalog editor',back:'Back →',localWarning:'Local editor on this device only — not a secured online admin or cloud sync. Upload catalog.json to your website to publish updates.',settings:'Store banner settings',showFestive:'Show seasonal banner',saveSettings:'Save settings',manageProducts:'Product list',addProduct:'+ Add product',cancel:'Cancel',nameHi:'Name — Hindi',nameEn:'Name — English',nameUr:'Name — Urdu',descHi:'Description — Hindi',descEn:'Description — English',descUr:'Description — Urdu',sku:'Product code / SKU',category:'Category',rate:'Wholesale price (₹)',saleRate:'Sale price (₹)',moq:'Minimum quantity',unit:'Pricing unit',uploadPhoto:'Upload actual stock photo',photoHint:'The photo will be resized and stored in this browser.',markNew:'New arrival',markFeatured:'Featured',markActive:'Show to customers',saveProduct:'Save product',deleteProduct:'Delete product',backupTitle:'Backup & publishing',backupExplain:'Export products and photos in catalog.json. To update the live site, upload the new catalog.json. Local edits alone do not publish.',exportCatalog:'Export catalog.json',importCatalog:'Import catalog.json',resetDemo:'Reset local edits',home:'Home',newShort:'New',more:'More',ladies:'Ladies',gents:'Gents',kids:'Kids',all:'All',sample:'Illustrative image',newBadge:'New',saleBadge:'Sale',rateAsk:'Ask for rate',moqLabel:'Minimum',addEnquiry:'+ Add to enquiry',added:'✓ Added',noResults:'No products found in this category.',noNew:'No new arrivals have been published yet.',emptyCart:'Enquiry is empty. Choose products from collection.',edit:'Edit',units:{piece:'piece',set:'set',dozen:'dozen'},confirmDelete:'Delete this product?',confirmReset:'Clear all local changes from this browser?',saved:'Saved',photoReady:'Photo ready',imported:'Catalog imported',exported:'Catalog exported',invalidFile:'Invalid file',storageWarning:'Browser storage may be full. Export JSON as a backup.',noCart:'Choose products first',noLink:'Publish the app to get a shareable link',updatedLocally:'Saved locally. Upload catalog.json to update the public site.',needName:'Enter names and category',invalidRate:'Check price, sale price and MOQ',saleRule:'Sale price must be below regular price',invalidPhoto:'Choose a JPG, PNG or WebP photo (max 10 MB).'},
ur:{onlyWholesale:'صرف ہول سیل خریداروں کے لیے',search:'کلیکشن یا پروڈکٹ تلاش کریں',branchWarning:'خبردار! ہماری کوئی دوسری برانچ نہیں ہے۔',bannerKicker:'کے جی این ہول سیل',bannerTitle:'فیشن ہماری پہچان ہے',bannerSub:'لیڈیز، جینٹس اور کڈز کلیکشن ایک ہی جگہ۔',explore:'کلیکشن دیکھیں ←',seasonKicker:'موسمی کلیکشن',seasonTitle:'موسمی کلیکشن',seasonSub:'اپنی دکان کے لیے دستیاب ڈیزائن کے بارے میں پوچھیں۔',browse:'ابھی دیکھیں ←',trustedTitle:'براہِ راست ہول سیل انکوائری',trustedSub:'پسندیدہ آئٹم منتخب کریں اور واٹس ایپ پر اپنی ضرورت بھیجیں۔',contact:'رابطہ کریں ←',illustration:'نمونہ تصویر',benefitWholesale:'صرف ہول سیل',benefitRange:'فینسی گارمنٹس',benefitWhatsApp:'واٹس ایپ انکوائری',browseBy:'ملاحظہ کریں',shopByCategory:'کیٹیگری منتخب کریں',viewAll:'سب دیکھیں ←',freshEdit:'نیا کلیکشن',newArrivals:'نئی آمد',featuredBrands:'ہمارے کلیکشن',ladiesEdit:'لیڈیز',gentsEdit:'جینٹس',kidsEdit:'کڈز',curated:'منتخب کلیکشن',featured:'نمایاں کلیکشن',festivalTag:'موسمی کلیکشن',festivalTitle:'اس موسم کا کلیکشن دیکھیں',festivalSub:'دستیاب سائز، رنگ، اسٹاک اور ہول سیل ریٹ معلوم کریں۔',realNoticeTitle:'اصلی دکان کی پہچان',realNotice:'ہماری کوئی دوسری برانچ نہیں ہے۔ سامنے موٹر سائیکل اسٹینڈ پر پارکنگ دستیاب ہے۔',directions:'پتہ اور رابطہ ←',collection:'تمام کلیکشن',newNote:'یہاں صرف نئی آمد کے طور پر نشان زد پروڈکٹس دکھائی دیں گی۔',enquiry:'انکوائری',notOrder:'یہ صرف انکوائری ہے، تصدیق شدہ آرڈر نہیں۔',selected:'منتخب آئٹم',buyer:'دکان / خریدار کا نام',city:'شہر / مارکیٹ',sendWhatsApp:'واٹس ایپ پر انکوائری بھیجیں',copyEnquiry:'انکوائری کاپی کریں',address:'دکان کا پتہ',openMap:'نقشہ کھولیں ←',phone:'موبائل نمبر',important:'اہم اطلاع',branchFull:'صرف ہول سیل خریداروں کے لیے۔ ہماری کوئی دوسری برانچ نہیں۔ نقل کرنے والوں سے خبردار۔ سامنے موٹر سائیکل اسٹینڈ پر پارکنگ کریں۔',whatsApp:'واٹس ایپ',adminTitle:'پروڈکٹ مینجمنٹ',adminExplain:'اس براؤزر میں پروڈکٹ، تصویر، ریٹ اور اسٹاک کی تفصیلات تبدیل کریں۔ تبدیلی دوسرے خریداروں تک خود بخود نہیں پہنچتی۔',openAdmin:'لوکل کیٹلاگ ایڈیٹر کھولیں',back:'واپس ←',localWarning:'یہ صرف اس ڈیوائس کا لوکل ایڈیٹر ہے؛ محفوظ آن لائن ایڈمن یا کلاؤڈ سنک نہیں۔ تبدیلی شائع کرنے کے لیے catalog.json ویب سائٹ پر اپ لوڈ کریں۔',settings:'اسٹور بینر سیٹنگ',showFestive:'موسمی بینر دکھائیں',saveSettings:'سیٹنگ محفوظ کریں',manageProducts:'پروڈکٹ فہرست',addProduct:'+ نئی پروڈکٹ',cancel:'منسوخ',nameHi:'نام — ہندی',nameEn:'نام — انگریزی',nameUr:'نام — اردو',descHi:'تفصیل — ہندی',descEn:'تفصیل — انگریزی',descUr:'تفصیل — اردو',sku:'پروڈکٹ کوڈ / SKU',category:'کیٹیگری',rate:'ہول سیل ریٹ (₹)',saleRate:'سیل ریٹ (₹)',moq:'کم از کم مقدار',unit:'ریٹ کی اکائی',uploadPhoto:'اصل اسٹاک تصویر شامل کریں',photoHint:'تصویر چھوٹی کر کے اسی براؤزر میں محفوظ ہوگی۔',markNew:'نئی آمد',markFeatured:'نمایاں',markActive:'خریداروں کو دکھائیں',saveProduct:'پروڈکٹ محفوظ کریں',deleteProduct:'پروڈکٹ حذف کریں',backupTitle:'بیک اپ اور اشاعت',backupExplain:'پروڈکٹ اور تصاویر catalog.json میں ایکسپورٹ کریں۔ ویب سائٹ پر فائل تبدیل کرنے سے عوامی ایپ اپ ڈیٹ ہوگی۔',exportCatalog:'catalog.json ایکسپورٹ کریں',importCatalog:'catalog.json امپورٹ کریں',resetDemo:'لوکل تبدیلیاں ری سیٹ کریں',home:'ہوم',newShort:'نیا',more:'مزید',ladies:'لیڈیز',gents:'جینٹس',kids:'کڈز',all:'سب',sample:'نمونہ تصویر',newBadge:'نئی آمد',saleBadge:'سیل',rateAsk:'ریٹ معلوم کریں',moqLabel:'کم از کم',addEnquiry:'+ انکوائری میں شامل کریں',added:'✓ شامل ہو گیا',noResults:'اس کیٹیگری میں کوئی پروڈکٹ نہیں ملی۔',noNew:'ابھی نئی آمد شائع نہیں کی گئی۔',emptyCart:'انکوائری خالی ہے۔ کلیکشن سے پروڈکٹ منتخب کریں۔',edit:'ترمیم',units:{piece:'پیس',set:'سیٹ',dozen:'درجن'},confirmDelete:'یہ پروڈکٹ حذف کریں؟',confirmReset:'اس براؤزر کی تمام لوکل تبدیلیاں ختم کریں؟',saved:'محفوظ ہوگیا',photoReady:'تصویر تیار ہے',imported:'کیٹلاگ امپورٹ ہوگیا',exported:'کیٹلاگ ایکسپورٹ ہوگیا',invalidFile:'فائل درست نہیں',storageWarning:'براؤزر میں جگہ کم ہو سکتی ہے؛ JSON بیک اپ محفوظ کریں۔',noCart:'پہلے پروڈکٹ منتخب کریں',noLink:'شائع کرنے کے بعد شیئر لنک دستیاب ہوگا',updatedLocally:'لوکل اپ ڈیٹ محفوظ ہوگئی؛ عوامی سائٹ کے لیے catalog.json اپ لوڈ کریں',needName:'نام اور کیٹیگری درج کریں',invalidRate:'ریٹ، سیل ریٹ اور کم از کم مقدار دیکھیں',saleRule:'سیل ریٹ اصل ریٹ سے کم ہونا چاہیے',invalidPhoto:'JPG، PNG یا WebP تصویر منتخب کریں (زیادہ سے زیادہ 10 MB)۔'}
};

const tr=k=>T[lang]?.[k]??T.hi[k]??k;
const safeText=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>'₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2});
const displayName=p=>p.name?.[lang]||p.name?.hi||p.name?.en||'';
const displayDesc=p=>p.desc?.[lang]||p.desc?.hi||p.desc?.en||'';
const categoryLabel=c=>garmentCategoryDefinitions.find(item=>item.id===c)?.[lang]||tr(c);
let lang='hi',cat='all',page='home',products=[],cart={},settings={festiveEnabled:true},sb=null,cloudConfigured=false;
let toastTimer;
function storeGet(k){try{return localStorage.getItem(k)}catch{return null}}
function storeSet(k,v){try{localStorage.setItem(k,v)}catch{}}
function toast(s){const e=$('toast');e.textContent=s;e.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove('show'),3000)}
function imgSrc(s){
 if(typeof s!=='string')return './logo.png';
 // Legacy fallback photos live at repository root, not in an assets/ directory.
 if(/^\.\/(?:assets\/)?[a-z0-9-]+\.png$/.test(s))return s.replace('./assets/','./');
 // Keep the existing Supabase storage-origin allowlist for real product photos.
 if(cloudConfigured){try{const u=new URL(s),base=new URL(window.KGN_CLOUD_CONFIG.url);if(u.origin===base.origin&&(/^\/storage\/v1\/object\/(?:public\/(?:public-catalogue|product-photos)|sign\/product-photos)\//).test(u.pathname))return u.href}catch{}}
 return './logo.png';
}
function setStatus(text,kind=''){const e=$('cloudStatus');e.className='cloud-state '+kind;e.textContent=text}
function mapRow(r){const modern=Array.isArray(r.image_urls)?r.image_urls.map(imgSrc).slice(0,4):null;const image=modern?(modern[0]||'./logo.png'):r.image_path?sb.storage.from('product-photos').getPublicUrl(r.image_path).data.publicUrl:'';return {images:modern||(Array.isArray(r.image_paths)&&r.image_paths.length?r.image_paths:r.image_path?[r.image_path]:[]).filter(path=>/^products\/[0-9a-f-]{36}\.jpg$/.test(path)).slice(0,4).map(path=>sb.storage.from('product-photos').getPublicUrl(path).data.publicUrl),id:r.id,sku:r.sku||'',name:{hi:r.name_hi,en:r.name_en,ur:r.name_ur},desc:{hi:r.desc_hi,en:r.desc_en,ur:r.desc_ur},category:r.category,garmentCategory:r.garment_category,image,rate:r.rate===null?null:Number(r.rate),saleRate:r.sale_rate===null?null:Number(r.sale_rate),moq:r.moq,unit:r.unit,isNew:r.is_new,isFeatured:r.is_featured,active:r.published,isSample:false,stockQty:r.stock_qty}}
function sampleRows(){const d=DEFAULT_CATALOG;return d.products.map(p=>({...p,isSample:true,rate:null,saleRate:null,isNew:false}));}
function renderCards(host,arr){host.innerHTML=arr.length?arr.map(cardMarkup).join(''):`<div class="empty" style="grid-column:1/-1">${safeText(tr(['newGrid','homeNew'].includes(host.id)?'noNew':'noResults'))}</div>`}
function cardMarkup(p){const pic=imgSrc(p.image),sale=p.rate!==null&&p.saleRate!==null&&p.saleRate<p.rate;
 const price=p.rate!==null?`<strong>${money(sale?p.saleRate:p.rate)}</strong>${sale?`<del>${money(p.rate)}</del>`:''}<span class="unit">/${safeText(tr('units')[p.unit]||p.unit)}</span>`:`<span class="ask">${safeText(tr('rateAsk'))}</span>`;
 const badge=p.isSample?`<span class="sample-mark">${safeText(tr('sample'))}</span>`:'';
 return `<article class="product-card"><div class="photo-wrap"><button type="button" class="kgn-photo-open" data-gallery="${safeText(p.id)}" aria-label="${safeText(displayName(p))} · ${lang==='hi'?'फोटो देखें':lang==='ur'?'تصاویر دیکھیں':'View photos'}"><img loading="lazy" decoding="async" src="${safeText(pic)}" alt="${safeText(displayName(p))}"></button><span class="kgn-photo-count">${p.images?.length||1} ${lang==='hi'?'फोटो':lang==='ur'?'تصاویر':'photos'}</span>${sale?`<span class="ribbon sale">${safeText(tr('saleBadge'))}</span>`:p.isNew?`<span class="ribbon">${safeText(tr('newBadge'))}</span>`:''}${badge}</div><div class="product-body"><small>${safeText(categoryLabel(p.garmentCategory||p.category))}${p.sku?' · '+safeText(p.sku):''}</small><h3>${safeText(displayName(p))}</h3><p>${safeText(displayDesc(p))}</p><div class="price-row">${price}</div><div class="moq">${p.moq?`${safeText(tr('moqLabel'))}: ${p.moq} ${safeText(tr('units')[p.unit]||p.unit)}`:''}</div><button class="add ${cart[p.id]?'added':''}" type="button" data-add="${safeText(p.id)}">${safeText(cart[p.id]?tr('added'):tr('addEnquiry'))}</button></div></article>`;
}
function renderFilters() {
  const host = $('filters');
  const groups = ['all','ladies','gents','kids'];
  host.innerHTML = groups.map(c=>`<button type="button" class="${cat===c?'active':''}" data-filter="${c}" aria-pressed="${cat===c}">${safeText(tr(c))}</button>`).join('');
  const picker = document.createElement('select');
  const label = lang==='hi'?'कपड़े की कैटेगरी चुनें':lang==='ur'?'کپڑوں کی قسم منتخب کریں':'Choose a garment category';
  picker.setAttribute('aria-label', label);
  picker.add(new Option(label, ''));
  for (const group of groups.slice(1)) {
    const section = document.createElement('optgroup');
    section.label = tr(group);
    for (const item of garmentCategoryDefinitions.filter(item=>item.group===group)) {
      section.append(new Option(item[lang] || item.en, item.id));
    }
    picker.append(section);
  }
  picker.value = groups.includes(cat) ? '' : cat;
  picker.onchange = () => { cat = picker.value || 'all'; renderFilters(); renderCatalog(); };
  host.append(picker);
}
function renderHome(){const cats=[['ladies','./home-sample-lehenga-v31.webp'],['gents','./home-sample-coat-v31.webp'],['kids','./home-sample-kids-v31.webp']];$('homeCategories').innerHTML=cats.map(([c,img])=>`<button class="category" data-category="${c}"><img src="${img}" alt="" width="640" height="640" loading="lazy" decoding="async"><strong>${safeText(tr(c))}</strong><small>${safeText(tr('shopByCategory'))}</small></button>`).join('');renderCards($('homeNew'),products.filter(p=>p.active&&!isStorefrontOffer(p.id)&&p.isNew).slice(0,4));$('homeNew').classList.add('product-grid');renderCards($('homeFeatured'),products.filter(p=>p.active&&!isStorefrontOffer(p.id)&&p.isFeatured).slice(0,4));document.querySelector('.festival').hidden=!settings.festiveEnabled;}
function renderCatalog(){const q=$('searchInput').value.trim().toLocaleLowerCase();const rows=products.filter(p=>p.active&&!isStorefrontOffer(p.id)&&(cat==='all'||p.category===cat||p.garmentCategory===cat)&&(!q||[...Object.values(p.name),...Object.values(p.desc),p.sku].some(s=>String(s).toLocaleLowerCase().includes(q))));$('resultCount').textContent=rows.length+' '+tr('collection');renderCards($('catalogGrid'),rows);renderCards($('newGrid'),products.filter(p=>p.active&&!isStorefrontOffer(p.id)&&p.isNew))}
function renderCart(){const chosen=products.filter(p=>cart[p.id]>0);$('cartCount').hidden=!chosen.length;$('cartCount').textContent=chosen.length;$('selectedCount').textContent=chosen.length;$('enquiryForm').hidden=!chosen.length;$('cartItems').innerHTML=chosen.length?chosen.map(p=>`<div class="cart-item"><img src="${safeText(imgSrc(p.image))}" alt=""><div class="cn"><b>${safeText(displayName(p))}</b><small>${safeText(categoryLabel(p.garmentCategory||p.category))}</small></div><div class="qty"><button data-qty="${safeText(p.id)}" data-d="-1" aria-label="Decrease">−</button><output>${cart[p.id]}</output><button data-qty="${safeText(p.id)}" data-d="1" aria-label="Increase">+</button></div></div>`).join(''):`<div class="empty">${safeText(tr('emptyCart'))}</div>`}
let storefrontPromotions = [];
let storefrontRead = 0;
let storefrontOfferIds = new Set();
let storefrontOfferRates = {};
function isStorefrontOffer(id) {
  return storefrontOfferIds.has(id);
}
function storefrontOfferRate(product, standard) {
  const paise = storefrontOfferRates[product?.id];
  return isStorefrontOffer(product?.id) && Number.isSafeInteger(paise) && paise > 0
    && standard !== null && paise < Math.round(standard * 100) ? paise / 100 : null;
}
function revealStorefrontOffer(id) {
  if (!isStorefrontOffer(id)) return false;
  setPage('home');
  const card = $('kgnStoreOfferProducts')?.querySelector('[data-gallery="' + id + '"]')?.closest('.product-card');
  card?.scrollIntoView({ block: 'start' });
  return Boolean(card);
}
function renderStorefrontPromotions() {
  const offerSection = $('kgnStoreOffers');
  if (!offerSection) return;
  const offer = storefrontPromotions.find(row => row.section === 'offers');
  const featured = (offer?.product_ids || [])
    .map(id => products.find(product => product.id === id && product.active && !product.isSample))
    .filter(Boolean);
  offerSection.hidden = !featured.length;
  $('kgnStoreOffersTitle').textContent = { hi: 'स्पेशल ऑफ़र', en: 'Special offers', ur: 'خصوصی آفرز' }[lang];
  const offerGrid = $('kgnStoreOfferProducts');
  if (featured.length) renderCards(offerGrid, featured);
  else offerGrid.replaceChildren();

  const notice = storefrontPromotions.find(row => row.section === 'notice');
  $('kgnStoreNotice').hidden = !notice;
  $('kgnStoreNoticeTitle').textContent = notice?.title || '';
  $('kgnStoreNoticeBody').textContent = notice?.body || '';
}
async function refreshStorefrontPromotions() {
  if (!$('kgnStoreOffers') || !sb) return;
  const request = ++storefrontRead;
  let visible = [];
  let prices;
  try {
    const [sections, approvedRates] = await Promise.all([
      sb.from('kgn_storefront_promotions').select('section,product_ids,title,body,revision,priced').eq('visible', true),
      Promise.resolve().then(() => sb.from('kgn_storefront_offer_rates')
        .select('rates,revision').eq('singleton', true).maybeSingle()).catch(() => null)
    ]);
    if (!sections.error && Array.isArray(sections.data)) visible = sections.data;
    if (approvedRates && !approvedRates.error) prices = approvedRates.data;
  } catch { /* An unavailable promotion feed must not interrupt catalogue loading. */ }
  if (request !== storefrontRead) return;
  const offer = visible.find(row => row.section === 'offers');
  storefrontPromotions = visible;
  storefrontOfferIds = new Set(offer?.priced ? offer.product_ids : []);
  storefrontOfferRates = prices && offer && prices.revision === offer.revision ? prices.rates || {} : {};
  renderAll();
  window.KGNBundle?.refreshOfferDialog?.();
}
function renderAll(){renderFilters();renderHome();renderCatalog();renderStorefrontPromotions();renderCart()}
function setPage(next){if(!$(next))return;page=next;document.querySelectorAll('.page').forEach(e=>e.classList.toggle('active',e.id===next));document.querySelectorAll('.navbtn').forEach(e=>{e.classList.toggle('active',e.dataset.page===next);if(e.dataset.page===next)e.setAttribute('aria-current','page');else e.removeAttribute('aria-current')});if(next==='enquiry')renderCart();if(next==='catalog'||next==='new')renderCatalog();window.scrollTo({top:0,behavior:'instant'})}
function applyLang(next){lang=['hi','en','ur'].includes(next)?next:'hi';document.documentElement.lang=lang;document.documentElement.dir=lang==='ur'?'rtl':'ltr';document.body.dir=lang==='ur'?'rtl':'ltr';document.querySelectorAll('[data-lang]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.lang===lang)));document.querySelectorAll('[data-i]').forEach(e=>{const v=tr(e.dataset.i);if(typeof v==='string')e.textContent=v});document.querySelectorAll('[data-ph]').forEach(e=>e.placeholder=tr(e.dataset.ph));storeSet('kgn_lang',lang);renderAll()}
function makeMessage(){const lines=lang==='hi'?['नमस्ते K.G.N. Fashion Zone,','मुझे थोक कपड़ों के लिए जानकारी चाहिए।']:lang==='ur'?['السلام علیکم K.G.N. Fashion Zone،','مجھے ہول سیل ملبوسات کی معلومات چاہیے۔']:['Hello K.G.N. Fashion Zone,','Please share wholesale garment details.'];const buyer=$('buyerName').value.trim(),city=$('buyerCity').value.trim();if(buyer)lines.push(tr('buyer')+': '+buyer);if(city)lines.push(tr('city')+': '+city);for(const p of products.filter(p=>cart[p.id]>0)){const amount=p.saleRate??p.rate;lines.push('• '+displayName(p)+' × '+cart[p.id]+(amount!==null?' · '+money(amount)+'/'+tr('units')[p.unit]:'')+(p.sku?' · '+p.sku:''))}lines.push(lang==='hi'?'कृपया वास्तविक स्टॉक, साइज़, रंग और कुल थोक रेट बताइए। यह केवल इन्क्वायरी है।':lang==='ur'?'براہِ کرم اسٹاک، سائز، رنگ اور ہول سیل ریٹ بتائیں۔ یہ صرف انکوائری ہے۔':'Please confirm actual stock, sizes, colours and wholesale rates. This is an enquiry only.');return lines.join('\n')}
async function copyText(s){try{await navigator.clipboard.writeText(s);toast(tr('saved'))}catch{window.prompt('Copy',s)}}
function moveSlide(i){const row=$('heroSlides'),slide=row.children[i];if(!slide)return;row.scrollTo({left:slide.offsetLeft,behavior:window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});document.querySelectorAll('[data-slide]').forEach(b=>b.classList.toggle('active',Number(b.dataset.slide)===i))}
function sendWhatsAppEnquiry() {
 const currentCart = window.KGNBundle;
 const hasItems = currentCart
   ? currentCart.ready() && currentCart.getLines().length > 0
   : products.some(product => cart[product.id] > 0);
 if (!hasItems) {
   toast(tr('noCart'));
   return;
 }
 const destination = new URL('https://wa.me/917388111630');
 destination.searchParams.set('text','KGN APP ENQUIRY\n' + makeMessage());
 window.location.href = destination.href;
}
function initEvents(){document.addEventListener('click',e=>{const go=e.target.closest('[data-page]');if(go){setPage(go.dataset.page);return}const l=e.target.closest('[data-lang]');if(l){applyLang(l.dataset.lang);return}const filter=e.target.closest('[data-filter]');if(filter){cat=filter.dataset.filter;renderFilters();renderCatalog();return}const c=e.target.closest('[data-category]');if(c){cat=c.dataset.category;setPage('catalog');renderFilters();return}const add=e.target.closest('[data-add]');if(add){if(window.KGNRetailer&&!window.KGNRetailer.allowed()){window.KGNRetailer.open();return;}const id=add.dataset.add;cart[id]=Math.min(999,(cart[id]||0)+1);storeSet('kgn_v11_cart',JSON.stringify(cart));renderAll();toast(tr('added'));return}const qty=e.target.closest('[data-qty]');if(qty){const id=qty.dataset.qty;cart[id]=(cart[id]||0)+Number(qty.dataset.d);if(cart[id]<=0)delete cart[id];storeSet('kgn_v11_cart',JSON.stringify(cart));renderAll();return}const slide=e.target.closest('[data-slide]');if(slide)moveSlide(Number(slide.dataset.slide))});$('searchInput').addEventListener('input',()=>{if(page!=='catalog')setPage('catalog');renderCatalog()});$('clearSearch').onclick=()=>{$('searchInput').value='';renderCatalog()};$('sendEnquiry').onclick=sendWhatsAppEnquiry;$('copyEnquiry').onclick=()=>copyText(makeMessage())}
async function refreshCloud(){if(!cloudConfigured)return;const promotionsReady=refreshStorefrontPromotions();setStatus('Cloud catalog से जानकारी लोड हो रही है…');try{const {data,error}=window.KGNRetailer?{data:await window.KGNRetailer.catalog(),error:null}:await sb.from('products').select('*').eq('published',true).order('updated_at',{ascending:false}).limit(250);if(error)throw error;const cfg=await sb.from('store_settings').select('festive_enabled').eq('id',1).maybeSingle();if(cfg.error)throw cfg.error;const rows=data||[];const garmentCategories=new Map();
try {
 for(let start=0;start<rows.length && typeof sb.rpc==='function';start+=250){
  const {data: labels}=await sb.rpc('kgn_catalog_garment_categories',{p_ids:rows.slice(start,start+250).map(row=>row.id)});
  for(const row of labels||[]) garmentCategories.set(row.id,row.garment_category);
 }
} catch { /* The existing broad catalogue remains usable during a metadata outage. */ }
await promotionsReady;products=rows.map(row=>mapRow({...row,garment_category:garmentCategories.get(row.id)??row.garment_category}));settings.festiveEnabled=cfg.data?.festive_enabled!==false;cart=Object.fromEntries(Object.entries(cart).filter(([id,n])=>products.some(p=>p.id===id)&&Number.isInteger(n)&&n>0&&n<=999));storeSet('kgn_v11_cart',JSON.stringify(cart));renderAll();setStatus('✓ Cloud catalog synced · '+products.length+' products','ok')}catch(err){console.error('KGN cloud read:',err);products=[];renderAll();setStatus('Cloud connection failed. Check config and internet; no stale product claims shown.','error')}}
function openLinkedProduct() {
 const productId = new URL(window.location.href).searchParams.get('product');
 if (!productId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(productId)) return;
 if (!products.some(product => product.id === productId && product.active)) return;
 if (revealStorefrontOffer(productId)) return;
 setPage('catalog');
 const photo = $('catalogGrid').querySelector('[data-gallery="' + productId + '"]');
 if (!photo) return;
 const card = photo.closest('.product-card');
 card?.scrollIntoView({ block: 'start' });
 card?.querySelector('[data-add]')?.focus({ preventScroll: true });
}
async function boot(){initEvents();try{const c=JSON.parse(storeGet('kgn_v11_cart')||'{}');if(c&&typeof c==='object'&&!Array.isArray(c))cart=c}catch{}const cfg=window.KGN_CLOUD_CONFIG||{};cloudConfigured=/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.url||'')&&/^(sb_publishable_|eyJ)/.test(cfg.publishableKey||'');products=cloudConfigured?[]:sampleRows();settings={festiveEnabled:true};applyLang(storeGet('kgn_lang')||'hi');$('splash').classList.add('hide');if('serviceWorker'in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))navigator.serviceWorker.register('./sw.js').catch(()=>{});if(cloudConfigured){if(!window.supabase?.createClient){products=[];renderAll();setStatus('Supabase SDK unavailable. Internet required for cloud catalog.','error')}else{sb=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{storageKey:'kgn-retailer-session-v41',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false},global:{fetch:window.KGNFetch||window.fetch.bind(window)}});await refreshCloud();openLinkedProduct();window.addEventListener('focus',()=>refreshCloud())}}else setStatus('DEMO MODE · configure Supabase before publishing real stock');}
setTimeout(()=>{$('splash')?.classList.add('hide')},4000);
window.addEventListener('DOMContentLoaded',()=>boot().catch(e=>{console.error(e);$('splash')?.classList.add('hide');setStatus('App loading error; check browser console.','error')}));
