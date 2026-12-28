'use strict';
const $=id=>document.getElementById(id);
const config=window.KGN_CLOUD_CONFIG||{};
const configured=/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url||'')&&/^(sb_publishable_|eyJ)/.test(config.publishableKey||'');
let db=null, sessionUser=null, products=[], editId=null, currentImagePath='', selectedFile=null, busy=false, photoItems=[], gallerySupported=false, hsnSupported=false, hsnPartsSupported=false;
let hsnMode='single',hsnPartGroups=[],hsnSavedSizes=[],hsnCurrentSizes=[],hsnStoredParts=false,hsnLegacyUnclassified=false;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hsnPresets = Array.isArray(window.KGN_HSN_PRESETS) ? window.KGN_HSN_PRESETS : [];
function showHsnPresetHelp(){
 const hsn=$('hsn').value.trim(), preset=hsnPresets.find(item=>item.hsn===hsn);
 $('hsnPresetHelp').textContent=preset?.hint||'';
 $('hsnPreset').value=preset?.id||'';
}
function renderHsnPresets(){
 const list=$('hsnOptions');list.replaceChildren();
 const picker=$('hsnPreset');
 for(const preset of hsnPresets){const option=document.createElement('option');option.value=preset.hsn;option.label=preset.label;option.dataset.preset=preset.id;list.append(option);
 const choice=document.createElement('option');choice.value=preset.id;choice.textContent=preset.label+' — '+preset.hsn;picker.append(choice)}
 picker.addEventListener('change',()=>{
  if(busy||!hsnSupported||hsnMode!=='single'||(hsnStoredParts&&!hsnPartsSupported)){showHsnPresetHelp();return}
  const preset=hsnPresets.find(item=>item.id===picker.value);if(!preset){showHsnPresetHelp();return}
  const current=$('hsn').value.trim(),keepDetailed=/^[0-9]{6}([0-9]{2})?$/.test(current)&&current.startsWith(preset.hsn);
  if(!keepDetailed)$('hsn').value=preset.hsn;
  showHsnPresetHelp();
  if(keepDetailed){picker.value=preset.id;$('hsnPresetHelp').textContent=preset.hint+' आपका मौजूदा 6/8-अंकीय HSN रखा गया है।'}
 });
 $('hsn').addEventListener('input',showHsnPresetHelp);
 $('hsn').addEventListener('change',showHsnPresetHelp);
}
function hsnPartBlank(){return {name:'',hsn:'',count:1}}
function fillHsnSizeOptions(select,size){
 const values=[...new Set([...hsnCurrentSizes,...hsnSavedSizes,...(typeof size==='string'&&size!=='*'&&size?[size]:[])])];
 const blank=document.createElement('option');blank.value='';blank.textContent='Size चुनें';
 const all=document.createElement('option');all.value='*';all.textContent='सभी चुने हुए Sizes (default)';select.replaceChildren(blank,all);
 for(const value of values){const option=document.createElement('option');option.value=value;option.textContent=value+(hsnCurrentSizes.includes(value)?'':' — अभी चुना नहीं है');select.append(option)}
 select.value=typeof size==='string'?size:'';
}
function setHsnPartSizes(values){
 hsnCurrentSizes=Array.isArray(values)?[...new Set(values.filter(value=>typeof value==='string'&&value))]:[];
 for(const select of $('hsnPartGroups').querySelectorAll('[data-hsn-size]')){
  const group=hsnPartGroups[Number(select.closest('[data-hsn-group]').dataset.hsnGroup)];fillHsnSizeOptions(select,group?.size);
 }
}
function updateHsnControls(){
 const supported=hsnSupported&&hsnPartsSupported,parts=hsnMode==='parts',locked=busy||!supported||!parts;
 const unavailable=!supported&&(hsnStoredParts||parts);
 $('hsnField').hidden=!hsnSupported&&!unavailable;$('hsnModeField').hidden=!supported;$('hsnMode').disabled=busy||!supported;
 $('hsnMode').value=hsnMode;$('hsnSingleFields').hidden=parts;
 $('hsn').disabled=$('hsnPreset').disabled=busy||!hsnSupported||parts||(hsnStoredParts&&!hsnPartsSupported);
 $('hsnPartsEditor').hidden=!supported||!parts;$('hsnPartsUnavailable').hidden=!unavailable;
 $('hsnPartsUnavailable').textContent=hsnStoredParts?'इस product की Set / Size-wise HSN जानकारी अभी edit नहीं हो सकती। बाकी बदलाव सेव करने पर मौजूदा HSN जानकारी सुरक्षित रहेगी। दोबारा Refresh करके जाँचें।':'नई Set / Size-wise HSN जानकारी अभी सेव नहीं हो सकती। आपके भरे हुए विवरण सुरक्षित हैं; Refresh करके दोबारा जाँचें।';
 for(const input of $('hsnPartGroups').querySelectorAll('input,select'))input.disabled=locked;
 for(const button of $('hsnPartGroups').querySelectorAll('button')){
  const group=hsnPartGroups[Number(button.closest('[data-hsn-group]').dataset.hsnGroup)];
  button.disabled=locked||(button.hasAttribute('data-hsn-add-part')&&group?.parts?.length>=8)||
   (button.hasAttribute('data-hsn-remove-part')&&group?.parts?.length<=1)||
   (button.hasAttribute('data-hsn-remove-group')&&hsnPartGroups.length<=1);
 }
 $('addHsnGroup').disabled=locked||hsnPartGroups.length>=25;
}
function renderHsnParts(){
 const host=$('hsnPartGroups');host.replaceChildren();
 hsnPartGroups.forEach((group,index)=>{
  const box=document.createElement('fieldset');box.className='hsn-group';box.dataset.hsnGroup=index;
  const legend=document.createElement('legend');legend.textContent='HSN / Size समूह '+(index+1);
  const header=document.createElement('div');header.className='bar';
  const sizeLabel=document.createElement('label');sizeLabel.textContent='किस Size के लिए?';
  const select=document.createElement('select');select.dataset.hsnSize='';select.required=true;fillHsnSizeOptions(select,group?.size);sizeLabel.append(select);
  const remove=document.createElement('button');remove.type='button';remove.className='ghost';remove.dataset.hsnRemoveGroup='';remove.textContent='समूह हटाएँ';header.append(sizeLabel,remove);box.append(legend,header);
  const parts=Array.isArray(group?.parts)?group.parts:[];
  parts.forEach((part,partIndex)=>{
   const row=document.createElement('div');row.className='hsn-part';row.dataset.hsnPart=partIndex;
   for(const [field,title] of [['name','Garment का नाम'],['hsn','HSN / Custom code'],['count','प्रति यूनिट गिनती']]){
    const label=document.createElement('label');label.textContent=title;
    const input=document.createElement('input');input.dataset.hsnPartField=field;input.required=true;
    input.value=part?.[field]??'';
    if(field==='name'){input.maxLength=80;input.minLength=2;input.placeholder='जैसे Shirt या Pants'}
    if(field==='hsn'){input.inputMode='numeric';input.maxLength=8;input.pattern='[0-9]{4}([0-9]{2}){0,2}';input.setAttribute('list','hsnOptions')}
    if(field==='count'){input.type='number';input.inputMode='numeric';input.min='1';input.max='9';input.step='1'}
    label.append(input);row.append(label);
   }
   const removePart=document.createElement('button');removePart.type='button';removePart.className='ghost';removePart.dataset.hsnRemovePart='';removePart.textContent='Garment हटाएँ';removePart.setAttribute('aria-label','Garment '+(partIndex+1)+' हटाएँ');row.append(removePart);box.append(row);
  });
  const add=document.createElement('button');add.type='button';add.className='ghost';add.dataset.hsnAddPart='';add.textContent='＋ Garment जोड़ें';box.append(add);host.append(box);
 });
 updateHsnControls();
}
function openHsnEditor(product){
 hsnStoredParts=product?.hsn_parts!=null;hsnMode=hsnStoredParts?'parts':'single';
 hsnLegacyUnclassified=Boolean(product?.id&&product.published===true&&product.hsn==null&&product.hsn_parts==null);
 hsnPartGroups=Array.isArray(product?.hsn_parts)?JSON.parse(JSON.stringify(product.hsn_parts)):[];
 hsnSavedSizes=Array.isArray(product?.size_options)?product.size_options.filter(size=>typeof size==='string'&&size):[];
 hsnCurrentSizes=[...hsnSavedSizes];renderHsnParts();
}
function readHsnParts(published){
 const groups=hsnPartGroups,seenSizes=new Set();
 if(!Array.isArray(groups)||groups.length<1||groups.length>25)throw Error('Set / Size-wise HSN में 1 से 25 Size समूह रखें।');
 const result=groups.map(group=>{
  if(!group||typeof group!=='object'||Array.isArray(group)||Object.keys(group).length!==2||!Object.hasOwn(group,'size')||!Object.hasOwn(group,'parts')||
   typeof group.size!=='string'||(group.size!=='*'&&!hsnCurrentSizes.includes(group.size))||seenSizes.has(group.size))throw Error('HSN समूह में चुना हुआ Size रखें; हर Size का केवल एक समूह हो सकता है।');
  seenSizes.add(group.size);
  if(!Array.isArray(group.parts)||group.parts.length<1||group.parts.length>8)throw Error('हर HSN समूह में 1 से 8 garments रखें।');
  const names=new Set();
  const parts=group.parts.map(part=>{
   if(!part||typeof part!=='object'||Array.isArray(part)||Object.keys(part).length!==3||Object.keys(part).some(key=>!['name','hsn','count'].includes(key)))throw Error('Garment की HSN जानकारी पूरी भरें।');
   const name=typeof part.name==='string'?part.name.trim():'',hsn=typeof part.hsn==='string'?part.hsn.trim():'',count=Number(part.count);
   if(Array.from(name).length<2||Array.from(name).length>80||/[\u0000-\u001f\u007f-\u009f]/.test(name)||names.has(name.toLowerCase()))throw Error('Garment का 2–80 अक्षर का साफ नाम दें; एक समूह में नाम दोहराएँ नहीं।');
   if(!/^[0-9]{4}(?:[0-9]{2}){0,2}$/.test(hsn))throw Error('हर garment का सही 4, 6 या 8-अंकीय HSN भरें।');
   if(!/^[1-9]$/.test(String(part.count))||!Number.isSafeInteger(count))throw Error('हर garment की प्रति यूनिट गिनती 1 से 9 का पूरा अंक रखें।');
   names.add(name.toLowerCase());return {name,hsn,count};
  });
  return {size:group.size,parts};
 });
 if(published&&(!hsnCurrentSizes.length||(!seenSizes.has('*')&&hsnCurrentSizes.some(size=>!seenSizes.has(size)))))throw Error('Publish करने से पहले हर चुने हुए Size का HSN पूरा करें, या सभी Sizes का समूह दें।');
 return result;
}
function applyHsnPayload(row){
 if(hsnMode==='parts'&&!hsnStoredParts&&(!hsnSupported||!hsnPartsSupported))throw Error('नई Set / Size-wise HSN जानकारी अभी सेव नहीं हो सकती। Refresh करके दोबारा जाँचें।');
 if(!hsnSupported||(hsnStoredParts&&!hsnPartsSupported))return;
 if(hsnMode==='parts'){
  if(!hsnPartsSupported)throw Error('Set / Size-wise HSN उपलब्ध नहीं है। Refresh करके दोबारा जाँचें।');
  row.hsn=null;row.hsn_parts=readHsnParts(row.published);return;
 }
 const hsn=$('hsn').value.trim();
 if(hsn&&!/^[0-9]{4}([0-9]{2}){0,2}$/.test(hsn))throw Error('HSN में 4, 6 या 8 अंक भरें, या draft में खाली छोड़ें।');
 if(row.published&&!hsn&&!hsnLegacyUnclassified)throw Error('Automatic bill के लिए Publish करने से पहले product का सही HSN भरें।');
 row.hsn=hsn||null;if(hsnPartsSupported)row.hsn_parts=null;
}
function setupHsnParts(){
 $('hsnMode').addEventListener('change',()=>{
  if(busy||!hsnSupported||!hsnPartsSupported){updateHsnControls();return}
  hsnMode=$('hsnMode').value==='parts'?'parts':'single';
  if(hsnMode==='parts'&&!hsnPartGroups.length)hsnPartGroups=[{size:'*',parts:[hsnPartBlank()]}];renderHsnParts();
 });
 $('addHsnGroup').addEventListener('click',()=>{
  if(busy||!hsnPartsSupported||hsnMode!=='parts'||hsnPartGroups.length>=25)return;
  const used=new Set(hsnPartGroups.map(group=>group.size));const size=!used.has('*')?'*':hsnCurrentSizes.find(size=>!used.has(size))||'';
  hsnPartGroups.push({size,parts:[hsnPartBlank()]});renderHsnParts();
 });
 const host=$('hsnPartGroups');
 host.addEventListener('input',event=>{
  if(busy||!hsnPartsSupported||hsnMode!=='parts')return;
  const input=event.target.closest('[data-hsn-part-field]');if(!input)return;
  const group=hsnPartGroups[Number(input.closest('[data-hsn-group]').dataset.hsnGroup)],index=Number(input.closest('[data-hsn-part]').dataset.hsnPart);
  if(group?.parts?.[index])group.parts[index][input.dataset.hsnPartField]=input.value;
 });
 host.addEventListener('change',event=>{
  if(busy||!hsnPartsSupported||hsnMode!=='parts')return;
  const select=event.target.closest('[data-hsn-size]');if(select)hsnPartGroups[Number(select.closest('[data-hsn-group]').dataset.hsnGroup)].size=select.value;
 });
 host.addEventListener('click',event=>{
  if(busy||!hsnPartsSupported||hsnMode!=='parts')return;
  const button=event.target.closest('button');if(!button||button.disabled)return;
  const index=Number(button.closest('[data-hsn-group]').dataset.hsnGroup),group=hsnPartGroups[index];
  if(button.hasAttribute('data-hsn-add-part')&&Array.isArray(group?.parts)&&group.parts.length<8)group.parts.push(hsnPartBlank());
  if(button.hasAttribute('data-hsn-remove-part')&&group?.parts?.length>1)group.parts.splice(Number(button.closest('[data-hsn-part]').dataset.hsnPart),1);
  if(button.hasAttribute('data-hsn-remove-group')&&hsnPartGroups.length>1)hsnPartGroups.splice(index,1);
  renderHsnParts();
 });
 updateHsnControls();
}
renderHsnPresets();setupHsnParts();
function status(message,type=''){const el=$('status');el.className='status '+type;el.textContent=message}
function showLogin(){ $('loginPanel').hidden=false; $('adminPanel').hidden=true; $('password').value=''; }
function showAdmin(){ $('loginPanel').hidden=true; $('adminPanel').hidden=false; $('signedInAs').textContent=sessionUser?.email||''; }
function setBusy(isBusy){busy=isBusy;$('saveBtn').disabled=isBusy;$('loginBtn').disabled=isBusy;$('saveSettings').disabled=isBusy;$('cancelBtn').disabled=isBusy;$('newBtn').disabled=isBusy;$('archiveBtn').disabled=isBusy;$('logoutBtn').disabled=isBusy;$('photo').disabled=isBusy||photoItems.length>=4;updateHsnControls();}
let signedPhotos={}, editorRevision=null, adminReadVersion=0, foregroundRead=null;
function adminRefreshBlocked(){return !sessionUser||busy||!$('productForm').hidden||window.KGNInventoryEditing?.()||window.KGNAdminOrdersEditing?.()}
async function refreshAdminForeground(){
 if(document.hidden||adminRefreshBlocked())return;
 if(foregroundRead)return foregroundRead;
 foregroundRead=window.loadAdmin({background:true}).catch(()=>status('Cloud refresh नहीं हुआ। Refresh करके नई जानकारी जाँचें।','error')).finally(()=>{foregroundRead=null});
 return foregroundRead;
}
window.addEventListener('focus',refreshAdminForeground);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshAdminForeground()});
window.setInterval(refreshAdminForeground,60000);
async function loadPrivatePhotos(items=products){const paths=[...new Set(items.flatMap(p=>p.image_paths?.length?p.image_paths:p.image_path?[p.image_path]:[]))],photos={};if(paths.length){const {data,error}=await db.storage.from('product-photos').createSignedUrls(paths,3600);if(error)throw error;for(const row of data||[])if(row.signedUrl)photos[row.path]=row.signedUrl;}return photos}
function validUrl(path){if(signedPhotos[path])return signedPhotos[path];return path&&/^products\/[0-9a-f-]{36}\.jpg$/.test(path)?db.storage.from('product-photos').getPublicUrl(path).data.publicUrl:'./logo.png'}
function clearPhotoPreviews(){for(const p of photoItems){if(p.preview)URL.revokeObjectURL(p.preview)}photoItems=[]}
function renderPhotoEditor(){
 const host=$('photoPreview');host.replaceChildren();$('photoCount').textContent=photoItems.length+' / 4 photos';$('photo').disabled=busy||photoItems.length>=4;
 photoItems.forEach((p,i)=>{const box=document.createElement('div');box.className='photo-tile';const img=document.createElement('img');img.src=p.preview||validUrl(p.path);img.alt='Catalogue photo '+(i+1);const label=document.createElement('small');label.textContent=i===0?'Cover photo':'Photo '+(i+1);const actions=document.createElement('div');
 if(i){const cover=document.createElement('button');cover.type='button';cover.textContent='Make cover';cover.disabled=busy;cover.onclick=()=>{if(busy)return;photoItems.unshift(photoItems.splice(i,1)[0]);renderPhotoEditor()};actions.append(cover)}
 const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';remove.setAttribute('aria-label','Remove photo '+(i+1));remove.disabled=busy;remove.onclick=()=>{if(busy)return;const removed=photoItems.splice(i,1)[0];if(removed.preview)URL.revokeObjectURL(removed.preview);renderPhotoEditor()};actions.append(remove);box.append(img,label,actions);host.append(box)});
}
function addPhotos(files){
 if(busy)return;const incoming=Array.from(files||[]);if(photoItems.length+incoming.length>4){status('एक product में अधिकतम 4 photos रख सकते हैं। पहले कोई फोटो हटाएँ।','error');return}
 if(!gallerySupported&&photoItems.length+incoming.length>1){status('4-photo storage के लिए database upgrade पहले लागू करें।','error');return}
 if(incoming.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>10*1024*1024||!f.size)){status('हर फोटो JPG/PNG/WebP और 10 MB तक होनी चाहिए।','error');return}
 photoItems.push(...incoming.map(file=>({file,preview:URL.createObjectURL(file)})));renderPhotoEditor();
}
function imageId(){if(crypto.randomUUID)return crypto.randomUUID();const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)}
async function checkOwner(user){if(!user)return false;const {data,error}=await db.from('admin_users').select('user_id').eq('user_id',user.id).maybeSingle();if(error)throw error;return !!data}
async function loadAdmin(options={}){
 const owner=sessionUser?.id, serial=++adminReadVersion;
 if(!owner||!db)return false;
 const [catalog,probe,hsnProbe,hsnPartsProbe,ss]=await Promise.all([
  db.from('products').select('*').order('updated_at',{ascending:false}).limit(250),
  db.from('products').select('image_paths,size_original_rates').limit(0),
  db.from('products').select('hsn').limit(0),
  db.from('products').select('hsn_parts').limit(0),
  db.from('store_settings').select('festive_enabled').eq('id',1).maybeSingle()
 ]);
 if(catalog.error)throw catalog.error;if(ss.error)throw ss.error;
 const photos=await loadPrivatePhotos(catalog.data||[]);
 if(serial!==adminReadVersion||owner!==sessionUser?.id||(options.background&&adminRefreshBlocked()))return false;
 products=catalog.data||[];signedPhotos=photos;gallerySupported=!probe.error;hsnSupported=!hsnProbe.error;hsnPartsSupported=!hsnPartsProbe.error;
 updateHsnControls();
 if(!options.background)$('festiveEnabled').checked=ss.data?.festive_enabled!==false;
 renderList();return true;
}
function garmentOptions(group) {
  return KGN_GARMENT_CATEGORIES.filter(item => !group || item.group === group);
}
function populateGarments(value = '') {
  const select = $('garmentCategory');
  select.replaceChildren(new Option('कपड़े की कैटेगरी चुनें', ''));
  for (const item of garmentOptions($('category').value)) select.add(new Option(item.hi, item.id));
  select.value = value;
}
function setupGarmentFilters() {
  const select = $('productCategoryFilter');
  select.replaceChildren(new Option('सभी कैटेगरी', ''), new Option('कैटेगरी तय करना बाकी', 'unassigned'));
  for (const [group, label] of [['kids','बच्चों के कपड़े'], ['ladies','लेडीज़'], ['gents','जेंट्स']]) {
    const section = document.createElement('optgroup');
    section.label = label;
    for (const item of garmentOptions(group)) section.append(new Option(item.hi, item.id));
    select.append(section);
  }
  select.onchange = renderList;
  $('category').addEventListener('change', () => populateGarments());
}
function renderList(){const total=products.length,live=products.filter(p=>p.published).length;$('totalCount').textContent=total;$('liveCount').textContent=live;$('draftCount').textContent=total-live;$('productList').replaceChildren();const selected=$('productCategoryFilter').value;const filtered=products.filter(item=>!selected||(selected==='unassigned'?!item.garment_category:item.garment_category===selected));if(!filtered.length){const p=document.createElement('p');p.textContent=total?'इस कैटेगरी में कोई प्रोडक्ट नहीं मिला।':'अभी Cloud में कोई प्रोडक्ट नहीं है। “नया प्रोडक्ट” चुनें।';$('productList').append(p);return}for(const item of filtered){const row=document.createElement('div');row.className='item';const photo=document.createElement('img');photo.src=validUrl(item.image_path);photo.alt='';const info=document.createElement('div');const title=document.createElement('strong');title.textContent=item.name_hi||item.name_en||item.name_ur;const sub=document.createElement('small');sub.textContent=[KGN_GARMENT_CATEGORIES.find(option=>option.id===item.garment_category)?.hi||item.category,item.sku,item.published?'Published':'Draft',item.rate===null?'Rate on enquiry':'₹'+item.rate].filter(Boolean).join(' · ');info.append(title,sub);const badge=document.createElement('span');badge.className='badge '+(item.published?'':'draft');badge.textContent=item.published?'LIVE':'DRAFT';const btn=document.createElement('button');btn.type='button';btn.textContent='Edit';btn.onclick=()=>openEditor(item.id);row.append(photo,info,badge,btn);$('productList').append(row)}}
function openEditor(id=null){if(busy)return;const p=products.find(x=>x.id===id);editId=p?.id||null;editorRevision=p?.updated_at||null;currentImagePath=p?.image_path||'';selectedFile=null;clearPhotoPreviews();photoItems=(Array.isArray(p?.image_paths)&&p.image_paths.length?p.image_paths:p?.image_path?[p.image_path]:[]).slice(0,4).map(path=>({path}));$('photo').value='';$('formTitle').textContent=p?'प्रोडक्ट अपडेट करें':'नया प्रोडक्ट जोड़ें';for(const l of ['hi','en','ur']){$('name_'+l).value=p?.['name_'+l]||'';$('desc_'+l).value=p?.['desc_'+l]||''}$('sku').value=p?.sku||'';$('hsn').value=p?.hsn??'';showHsnPresetHelp();openHsnEditor(p);$('category').value=p?.category||'ladies';populateGarments(p?.garment_category||'');$('rate').value=p?.rate??'';$('sale_rate').value=p?.sale_rate??'';$('moq').value=p?.moq??'';$('unit').value=p?.unit||'piece';$('stock_qty').value=p?.stock_qty??'';$('is_new').checked=!!p?.is_new;$('is_featured').checked=!!p?.is_featured;$('published').checked=!!p?.published;$('archiveBtn').hidden=!p;$('productForm').hidden=false;renderPhotoEditor();$('productForm').scrollIntoView({behavior:'smooth',block:'start'})}
function closeEditor(){if(busy)return;clearPhotoPreviews();$('productForm').hidden=true;editId=null;selectedFile=null;currentImagePath='';$('photo').value=''}
function readNum(id,{integer=false,min=0,max=100000000}={}){const v=$(id).value.trim();if(v==='')return null;const n=Number(v);if(!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n)))throw Error('रेट / MOQ / Stock के नंबर सही भरें।');return n}
function formPayload(){const row={sku:$('sku').value.trim(),category:$('category').value,garment_category:$('garmentCategory').value||null,unit:$('unit').value,is_new:$('is_new').checked,is_featured:$('is_featured').checked,published:$('published').checked,updated_at:new Date().toISOString(),image_path:currentImagePath};for(const l of ['hi','en','ur']){row['name_'+l]=$('name_'+l).value.trim();row['desc_'+l]=$('desc_'+l).value.trim()}if(['hi','en','ur'].some(l=>!row['name_'+l]))throw Error('हिन्दी, English और Urdu — तीनों नाम भरें।');row.rate=readNum('rate',{max:99999999});row.sale_rate=readNum('sale_rate',{max:99999999});row.moq=readNum('moq',{integer:true,min:1,max:100000});if(row.sale_rate!==null&&(row.rate===null||row.sale_rate>=row.rate))throw Error('Sale Rate को सामान्य रेट से कम रखें।');if(row.published&&!photoItems.length)throw Error('Publish करने से पहले असली product photo चुनें।');applyHsnPayload(row);return row}
async function imageBlob(file){if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw Error('केवल JPG/PNG/WebP, अधिकतम 10 MB input।');let bitmap;try{bitmap=typeof createImageBitmap==='function'?await createImageBitmap(file):await new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),img=new Image();img.onload=()=>{URL.revokeObjectURL(url);resolve(img)};img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('Invalid photo'))};img.src=url})}catch{throw Error('इस फोटो को पढ़ा नहीं जा सका। दूसरी फोटो चुनें।')}const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);if(bitmap.close)bitmap.close();const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.82));if(!blob||blob.size>2*1024*1024)throw Error('Compressed फोटो 2 MB से बड़ी है। छोटी फोटो चुनें।');return blob}
async function saveProduct(e){
 e.preventDefault();if(busy)return;setBusy(true);const uploaded=[];let saved=false;
 try{
  if(!sessionUser)throw Error('फिर से login करें।');
  if(photoItems.length>4)throw Error('Maximum 4 catalogue photos.');
  const row=formPayload();const paths=[];
  if(!gallerySupported&&photoItems.length>1)throw Error('पहले 4-photo database upgrade लागू करें।');
  // Prepare all images before uploading any of them.
  const ready=[];for(const p of photoItems)ready.push(p.file?await imageBlob(p.file):null);
  for(let i=0;i<photoItems.length;i++){const p=photoItems[i];if(p.file){const path='products/'+imageId()+'.jpg';const up=await db.storage.from('product-photos').upload(path,ready[i],{contentType:'image/jpeg',upsert:false,cacheControl:'3600'});if(up.error)throw up.error;uploaded.push(path);paths.push(path)}else paths.push(p.path)}
  row.image_path=paths[0]||'';if(gallerySupported)row.image_paths=paths;
  if(editId&&!editorRevision)throw Error('यह product बदल चुका है। आपके edits सुरक्षित हैं; Editor बंद करके Refresh करें और दोबारा खोलें।');
  const q=editId?db.from('products').update(row).eq('id',editId).eq('updated_at',editorRevision).select().maybeSingle():db.from('products').insert(row).select().single();
  const {data,error}=await q;if(error)throw error;if(editId&&!data)throw Error('यह product कहीं और बदल चुका है। आपके edits सुरक्षित हैं; Editor बंद करके Refresh करें और दोबारा खोलें।');saved=true;setBusy(false);closeEditor();
  status('✓ Product और '+paths.length+' photos Cloud में save हो गए।','ok');
  try{await loadAdmin()}catch(err){status('Product save हो गया; सूची refresh नहीं हुई। Refresh करें।','error')}
 }catch(err){status('Save failed: '+(err.message||'Unknown error'),'error');if(!saved&&uploaded.length)await db.storage.from('product-photos').remove(uploaded).catch(()=>{});
 }finally{setBusy(false);renderPhotoEditor()}
}
async function archiveProduct(){if(!editId||busy)return;if(!confirm('यह प्रोडक्ट ग्राहकों से हट जाएगा। जारी रखें?'))return;setBusy(true);try{if(!editorRevision)throw Error('Product दोबारा खोलकर नई जानकारी जाँचें।');const {data,error}=await db.from('products').update({published:false,updated_at:new Date().toISOString()}).eq('id',editId).eq('updated_at',editorRevision).select('id').maybeSingle();if(error)throw error;if(!data)throw Error('यह product कहीं और बदल चुका है। आपके edits सुरक्षित हैं; Editor बंद करके Refresh करें।');status('Product archived (unpublished).','ok');setBusy(false);closeEditor();await loadAdmin()}catch(err){status(err.message||'Archive failed','error')}finally{setBusy(false)}}
async function saveSettings(){if(busy)return;setBusy(true);try{const {error}=await db.from('store_settings').update({festive_enabled:$('festiveEnabled').checked,updated_at:new Date().toISOString()}).eq('id',1);if(error)throw error;status('✓ Seasonal banner setting updated for all customers.','ok')}catch(err){status(err.message||'Settings failed','error')}finally{setBusy(false)}}
async function doLogin(e){e.preventDefault();if(busy)return;setBusy(true);try{const email=$('email').value.trim();const password=$('password').value;const {data,error}=await db.auth.signInWithPassword({email,password});if(error)throw Error('Login failed. Check credentials.');const user=data.user;if(!(await checkOwner(user))){await db.auth.signOut();throw Error('यह account Admin allowlist में नहीं है।')}sessionUser=user;showAdmin();status('✓ Authorized cloud admin login.','ok');await loadAdmin()}catch(err){status(err.message||'Login failed','error');showLogin()}finally{setBusy(false)}}

function setupWhatsAppCatalogAccess() {
  const parent = $('saveSettings').parentElement;
  const sec = document.createElement('div');
  sec.className = 'panel';
  const title = document.createElement('h2');
  title.textContent = 'WhatsApp कैटलॉग';
  const info = document.createElement('p');
  info.textContent = 'इस एडमिन खाते से 7905275441 को 15 मिनट के लिए लिस्टिंग दिखाने या हटाने की अनुमति दें।';
  const enable = document.createElement('button');
  enable.type = 'button';
  enable.className = 'primary';
  enable.textContent = 'WhatsApp कैटलॉग चालू करें';
  const revoke = document.createElement('button');
  revoke.type = 'button';
  revoke.textContent = 'अनुमति बंद करें';

  async function setAccess(open) {
    enable.disabled = revoke.disabled = true;
    try {
      const { data, error } = await db.rpc(open ? 'kgn_open_whatsapp_catalog_access' : 'kgn_close_whatsapp_catalog_access');
      if (error) throw error;
      info.textContent = open
        ? 'अनुमति ' + new Date(data).toLocaleTimeString('hi-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) +
          ' तक चालू है। 7905275441 से दुकान के WhatsApp पर KGN LISTING भेजें।'
        : 'WhatsApp कैटलॉग की अनुमति बंद हो गई।';
    } catch {
      info.textContent = 'अनुमति बदलने में दिक्कत हुई। अपने एडमिन लॉगिन की जाँच करें।';
    } finally {
      enable.disabled = revoke.disabled = false;
    }
  }

  enable.onclick = () => setAccess(true);
  revoke.onclick = () => setAccess(false);
  sec.append(title, info, enable, revoke);
  parent.after(sec);
}

async function boot(){setupGarmentFilters();if(!configured){status('Setup required: cloud-config.js में Supabase URL और publishable key भरें।','error');showLogin();$('loginBtn').disabled=true;return}if(!window.supabase?.createClient){status('Supabase library नहीं मिली। Internet के साथ HTTPS पर पेज खोलें।','error');showLogin();$('loginBtn').disabled=true;return}db=window.supabase.createClient(config.url,config.publishableKey,{auth:{storage:window.sessionStorage,storageKey:'kgn-admin-session',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});$('loginForm').addEventListener('submit',doLogin);$('logoutBtn').onclick=async()=>{await db.auth.signOut();sessionUser=null;showLogin();status('Logged out.','ok')};$('newBtn').onclick=()=>openEditor();$('cancelBtn').onclick=closeEditor;$('productForm').addEventListener('submit',saveProduct);$('archiveBtn').onclick=archiveProduct;$('saveSettings').onclick=saveSettings;setupWhatsAppCatalogAccess();$('photo').onchange=e=>{addPhotos(e.target.files);e.target.value=''};try{const {data,error}=await db.auth.getUser();if(error||!data?.user){showLogin();status('Owner के email/password से login करें।');return}if(!(await checkOwner(data.user))){await db.auth.signOut();showLogin();status('यह account Admin allowlist में नहीं है।','error');return}sessionUser=data.user;showAdmin();status('✓ Authorized cloud admin login.','ok');await loadAdmin()}catch(err){showLogin();status('Connection failed: '+(err.message||'Check setup'),'error')}}
window.addEventListener('DOMContentLoaded',()=>boot().catch(e=>{console.error(e);status('Setup error.','error');showLogin()}));
