/* Owner-only application review and explicitly reviewed public catalogue photos. */
(()=>{'use strict';
const $=id=>document.getElementById(id);let rows=[],working=false,publicPaths=[],newFiles=[],publicProduct=null;
let phoneFilter='', listRequest=0;
const panel=document.createElement('section');panel.className='panel';panel.id='kgnRetailerAdmin';
panel.innerHTML='<div class="section-head"><h2>दुकानदार · Registration और approval</h2><button type="button" id="kgnRetailerReload">Refresh</button></div><p>जानकारी और दुकान की फोटो जाँचकर account approve करें। यह हर order की approval नहीं है। OTP के बिना दर्ज मोबाइल को verified न मानें।</p><form id="kgnRetailerPhoneSearch" role="search" aria-label="दुकानदार खोज"><label for="kgnRetailerPhone">मोबाइल नंबर से दुकानदार खोजें</label><input type="search" inputmode="tel" autocomplete="off" maxlength="28" id="kgnRetailerPhone" placeholder="पूरा मोबाइल नंबर या आख़िरी अंक"><div class="kgn-retailer-actions"><button type="submit" class="primary">खोजें</button><button type="button" class="ghost" id="kgnRetailerClearSearch">खोज हटाएँ</button></div></form><p id="kgnRetailerAdminNote" role="status"></p><div id="kgnRetailerList"></div>';
const photos=document.createElement('section');photos.className='kgn-public-photos';photos.innerHTML='<h3>Public catalogue · बिना भाव वाली photos</h3><p>ये फोटो सभी visitors देख सकेंगे। Original catalogue ऊपर सुरक्षित रहता है और केवल approved दुकानदारों को दिखता है। भाव फोटो, product title या description में न लिखें।</p><p id="kgnPublicPhotoHelp"></p><div id="kgnPublicPhotoPreview"></div><label>अलग बिना भाव वाली photos जोड़ें<input id="kgnPublicPhotoFiles" type="file" accept="image/jpeg,image/png,image/webp" multiple></label><label><input type="checkbox" id="kgnPublicPhotoConsent"> मैंने जाँचा है: इन public photos में कोई भाव / rate नहीं है।</label><div class="kgn-retailer-actions"><button type="button" id="kgnPublicPhotoSave">Public photos save करें</button><button type="button" id="kgnPublicPhotoCopy">ऊपर की photos को public में copy करें</button></div><p id="kgnPublicPhotoNote" role="status"></p>';
function note(value,bad=false){$('kgnRetailerAdminNote').textContent=value;$('kgnRetailerAdminNote').className=bad?'status error':''}
function retailerPhoneQuery(value) {
  const input = value.normalize('NFKC').trim().replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x0966));
  if (!input) return '';
  if (!/^\+?[\d\s().-]+$/.test(input)) return null;
  let digits = input.replace(/\D/g, '');
  if (input.startsWith('+')) {
    if (!digits.startsWith('91')) return null;
    digits = digits.slice(2);
  } else digits = digits.replace(/^(?:0091|91|0)(?=\d{10}$)/, '');
  return /^\d{1,10}$/.test(digits) ? digits : null;
}

async function load() {
  if (!db || !sessionUser) return;
  const owner = sessionUser.id;
  const request = ++listRequest;
  const filter = phoneFilter;
  try {
    let query = db.from('kgn_retailers').select('*');
    if (filter) query = query.like('phone', '%' + filter + '%');
    const {data, error} = await query.order('created_at', {ascending:false}).limit(250);
    if (request !== listRequest || owner !== sessionUser?.id) return;
    if (error) throw error;
    rows = data || [];
    note(filter ? rows.length + ' दुकानदार मिले' : rows.length + ' applications');
    render();
  } catch {
    if (request === listRequest && owner === sessionUser?.id) {
      note('दुकानदार सूची load नहीं हुई। Refresh करें।', true);
    }
  }
}

function findRetailers(filter) {
  phoneFilter = filter;
  rows = [];
  $('kgnRetailerList').replaceChildren();
  note(filter ? 'मोबाइल नंबर खोजा जा रहा है…' : 'दुकानदार सूची लोड हो रही है…');
  return load();
}

function installPhoneSearch() {
  const input = $('kgnRetailerPhone');
  $('kgnRetailerPhoneSearch').onsubmit = e => {
    e.preventDefault();
    const filter = retailerPhoneQuery(input.value);
    if (filter === null) {
      note('मोबाइल नंबर या उसके आख़िरी अंक सही भरें।', true);
      return;
    }
    findRetailers(filter);
  };
  $('kgnRetailerClearSearch').onclick = () => {
    input.value = '';
    findRetailers('');
    input.focus();
  };
  input.oninput = () => {
    if (!input.value && phoneFilter) findRetailers('');
  };
  $('logoutBtn')?.addEventListener('click', () => {
    listRequest++;
    phoneFilter = '';
    rows = [];
    input.value = '';
    $('kgnRetailerList').replaceChildren();
    note('');
  });
}
function render(){const list=$('kgnRetailerList');list.replaceChildren();if(!rows.length){list.textContent=phoneFilter?'इस मोबाइल नंबर से कोई दुकानदार नहीं मिला।':'अभी कोई नया आवेदन नहीं है।';return;}for(const r of rows){const card=document.createElement('article');card.className='kgn-retailer-card';card.innerHTML=`<h3>${esc(r.shop_name)} · ${esc(r.status)}</h3><p>${esc(r.contact_name)}\n${esc(r.address)}\n${esc(r.city)}</p><p><a href="tel:+91${esc(r.phone)}">+91 ${esc(r.phone)}</a> · मोबाइल OTP verification का प्रमाण नहीं</p>${r.gst?`<p>GST (दुकानदार द्वारा दिया गया): ${esc(r.gst)}</p>`:''}${r.proof_path?`<button type="button" data-proof="${esc(r.user_id)}">दुकान की फोटो / visiting card देखें</button>${r.status==='approved'?'<button type="button" data-delete-proof>जाँची हुई photo / visiting card हटाएँ</button>':''}`:'<p>पहचान की photo हटा दी गई है। नाम, मोबाइल, पता और account सुरक्षित हैं।</p>'}<div data-proof-host></div><label>दुकानदार को दिखने वाली सूचना<textarea maxlength="500" data-note>${esc(r.review_note)}</textarea></label><label>Account status<select data-review><option value="pending">Pending · जाँच बाकी</option><option value="approved">Approved · भाव और order चालू</option><option value="rejected">Rejected · आवेदन अस्वीकृत</option><option value="blocked">Blocked · access बंद</option></select></label><div class="kgn-retailer-actions"><button type="button" data-save-retailer="${esc(r.user_id)}">Status save करें</button></div><section><h4>ग्राहक password भूल गया?</h4><p>नीचे से केवल अंकों वाला reset code बनाएँ। ग्राहक इसे App → Login → Password भूल गए? में भरकर अपना नया password बनाएगा।</p><button class="btn btn-red" type="button" data-recovery-code="${esc(r.user_id)}">Reset code बनाएँ · Forgot password</button></section><details><summary>दूसरा विकल्प: अस्थायी Login password</summary><p>यह ग्राहक का वर्तमान password बदल देगा। पूरा अस्थायी password सामान्य Login के Password खाने में भरना है। इसे Reset code वाले खाने में न भरें।</p><button type="button" data-reset-retailer="${esc(r.user_id)}">अस्थायी Login password बनाएँ</button></details><p data-result role="status"></p>`;card.querySelector('[data-review]').value=r.status;
 if(r.proof_path)card.querySelector('[data-proof]').onclick=async()=>{const result=await db.storage.from('retailer-documents').createSignedUrl(r.proof_path,300);if(result.error){card.querySelector('[data-result]').textContent='फोटो नहीं खुली। फिर कोशिश करें।';return;}const img=document.createElement('img');img.src=result.data.signedUrl;img.alt='दुकान की पहचान के लिए भेजी गई फोटो';card.querySelector('[data-proof-host]').replaceChildren(img)};
 const deleteProof=card.querySelector('[data-delete-proof]');if(deleteProof)deleteProof.onclick=async()=>{if(working||!confirm(r.shop_name+' की photo / visiting card, वैकल्पिक GST entry और review note हमेशा के लिए हटाएँ? इसे वापस नहीं लाया जा सकेगा। नाम, मोबाइल, पता और approved account बने रहेंगे।'))return;working=true;deleteProof.disabled=true;try{const {data,error}=await db.functions.invoke('kgn-retailers',{body:{action:'deleteProof',user_id:r.user_id,confirm:true}});if(error||!data?.deleted)throw Error();await load();note('✓ Photo storage से हटा दी गई। ग्राहक का account और संपर्क विवरण सुरक्षित हैं।');}catch{card.querySelector('[data-result]').textContent='Photo हटाने की प्रक्रिया पूरी नहीं हुई। Refresh करके दोबारा कोशिश करें।';}finally{working=false;deleteProof.disabled=false}};
 card.querySelector('[data-save-retailer]').onclick=async()=>{if(working)return;working=true;const button=card.querySelector('[data-save-retailer]');button.disabled=true;try{const next=card.querySelector('[data-review]').value;const {error}=await db.from('kgn_retailers').update({status:next,review_note:card.querySelector('[data-note]').value.trim(),reviewed_at:new Date().toISOString(),reviewed_by:sessionUser.id}).eq('user_id',r.user_id);if(error)throw error;await load();note('✓ Account status save हुआ। दुकानदार Refresh करके स्थिति देख सकता है।');}catch{card.querySelector('[data-result]').textContent='Status save नहीं हुआ। फिर कोशिश करें।';}finally{working=false;button.disabled=false}};
 card.querySelector('[data-recovery-code]').onclick=async()=>{if(working||!confirm('Registered मोबाइल पर वापस कॉल करके या दुकान में ग्राहक की पहचान जाँच ली है? केवल नाम/नंबर बताना पर्याप्त नहीं। Reset code केवल उसी ग्राहक को दें; उसका नया password न माँगें।'))return;working=true;const button=card.querySelector('[data-recovery-code]');button.disabled=true;const out=card.querySelector('[data-result]');try{const {data,error}=await db.functions.invoke('kgn-retailers',{body:{action:'issueRecoveryCode',user_id:r.user_id,identity_checked:true}});if(error||!/^\d{6,10}$/.test(data?.code||''))throw Error();out.textContent='Reset code (केवल अंक): '+data.code+' — ग्राहक App → Login → Password भूल गए? → Reset code वाले खाने में यह पूरा code भरे। फिर अपना नया password बनाए। Code एक बार इस्तेमाल होगा।';setTimeout(()=>{out.textContent='';},120000);}catch{out.textContent='Reset code नहीं बन पाया। कुछ देर बाद फिर कोशिश करें।';}finally{working=false;button.disabled=false}};
 card.querySelector('[data-reset-retailer]').onclick=async()=>{if(working||!confirm('पहचान जाँचने के बाद ग्राहक का वर्तमान password बदलकर अस्थायी Login password बनाएँ? यह सामान्य Login के लिए है, Forgot password का reset code नहीं। केवल reset code चाहिए तो Cancel करें और Reset code बनाएँ दबाएँ।'))return;working=true;try{const {data,error}=await db.functions.invoke('kgn-retailers',{body:{action:'resetPassword',user_id:r.user_id}});if(error||!data?.password)throw Error();const out=card.querySelector('[data-result]');out.textContent='अस्थायी LOGIN password: '+data.password+' — ग्राहक सामान्य Login के Password खाने में इसे पूरा भरे, फिर account में Password बदलें दबाए। इसे Forgot password के Reset code खाने में न भरें।';setTimeout(()=>{out.textContent='';},120000);}catch{card.querySelector('[data-result]').textContent='Password reset नहीं हुआ।';}finally{working=false}};
 list.append(card);}}
function showPublic(){if(!$('kgnPublicPhotoPreview'))return;const w=$('kgnPublicPhotoPreview');w.replaceChildren();for(const [i,path] of publicPaths.entries()){const tile=document.createElement('span'),img=document.createElement('img'),remove=document.createElement('button');img.src=db.storage.from('public-catalogue').getPublicUrl(path).data.publicUrl;img.alt='Public photo '+(i+1);remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Public photo '+(i+1)+' हटाएँ');remove.onclick=()=>{if(working)return;publicPaths.splice(i,1);showPublic()};tile.append(img,remove);w.append(tile)}$('kgnPublicPhotoHelp').textContent=publicProduct?publicPaths.length+' saved · '+newFiles.length+' नई photos · अधिकतम 4':'पहले product save करें, फिर Edit खोलकर public photos जोड़ें।';for(const id of ['kgnPublicPhotoSave','kgnPublicPhotoCopy','kgnPublicPhotoFiles'])$(id).disabled=!publicProduct||working;}
async function savePublic(copyOriginal=false){if(working||!publicProduct)return;if(!$('kgnPublicPhotoConsent').checked){$('kgnPublicPhotoNote').textContent='पहले पुष्टि करें कि फोटो में भाव नहीं हैं।';return;}if(!copyOriginal&&publicPaths.length+newFiles.length>4){$('kgnPublicPhotoNote').textContent='अधिकतम 4 public photos रख सकते हैं।';return;}working=true;showPublic();const uploaded=[];let saved=false;try{const paths=copyOriginal?[]:[...publicPaths],blobs=[];if(copyOriginal){const p=products.find(p=>p.id===publicProduct);for(const path of p.image_paths?.length?p.image_paths:p.image_path?[p.image_path]:[]){const result=await db.storage.from('product-photos').download(path);if(result.error)throw result.error;blobs.push(result.data);}}else for(const file of newFiles)blobs.push(await imageBlob(file));
 for(const blob of blobs){const path='products/'+imageId()+'.jpg';const result=await db.storage.from('public-catalogue').upload(path,blob,{contentType:'image/jpeg',upsert:false,cacheControl:'3600'});if(result.error)throw result.error;uploaded.push(path);paths.push(path)}
 if(!editorRevision)throw Error('Product changed; close the editor, refresh and reopen it.');const result=await db.from('products').update({public_image_paths:paths,updated_at:new Date().toISOString()}).eq('id',publicProduct).eq('updated_at',editorRevision).select('id,updated_at').maybeSingle();if(result.error)throw result.error;if(!result.data)throw Error('Product changed elsewhere; your unsaved edits remain. Close the editor, refresh and reopen it.');editorRevision=result.data.updated_at;saved=true;publicPaths=paths;newFiles=[];$('kgnPublicPhotoFiles').value='';$('kgnPublicPhotoConsent').checked=false;$('kgnPublicPhotoNote').textContent='✓ बिना भाव वाली public photos save हो गईं।';await loadAdmin();
 }catch(error){if(!saved&&uploaded.length)await db.storage.from('public-catalogue').remove(uploaded);$('kgnPublicPhotoNote').textContent=saved?'Photos save हो गईं; सूची के लिए Refresh करें।':/Product changed/.test(error.message)?error.message:'Public photos save नहीं हुईं। फिर कोशिश करें।';}finally{working=false;showPublic()}}
function install(){const host=$('kgnAdminRetailers');if(host)host.append(panel);else $('productList').closest('.panel').after(panel);$('photoPreview').after(photos);$('kgnRetailerReload').onclick=load;installPhoneSearch();$('kgnPublicPhotoFiles').onchange=e=>{newFiles=Array.from(e.target.files||[]);showPublic()};$('kgnPublicPhotoSave').onclick=()=>savePublic(false);$('kgnPublicPhotoCopy').onclick=()=>savePublic(true);const loadOld=window.loadAdmin;window.loadAdmin=async function(...args){const result=await loadOld(...args);if(result!==false&&!args[0]?.background)await load();return result};const openOld=window.openEditor;window.openEditor=function(id){openOld(id);publicProduct=editId;publicPaths=[...(products.find(p=>p.id===id)?.public_image_paths||[])];newFiles=[];$('kgnPublicPhotoFiles').value='';$('kgnPublicPhotoConsent').checked=false;$('kgnPublicPhotoNote').textContent='';showPublic()};setTimeout(load,1200);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();
 
 
 
