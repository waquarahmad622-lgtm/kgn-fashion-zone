/* Automatic bills: one-time retailer billing setup and read-only issued register. */
(() => {
  'use strict';
  const host = document.getElementById('kgnAdminOrders');
  const admin = document.getElementById('adminPanel');
  if (!host || !admin) return;
  const panel = document.createElement('details');
  panel.className = 'panel';
  panel.innerHTML = `<summary>Automatic Bill of Supply — ग्राहक की billing जानकारी और register</summary>
    <p>HSN product listing में सेव करें। तैयार billing जानकारी से नए ऑर्डर का बिल अपने-आप बनेगा; हर ऑर्डर पर अलग Issue करने की जरूरत नहीं है।</p>
    <button type="button" id="kgnBillSetupCheck">Automatic billing की स्थिति देखें</button>
    <p id="kgnBillSetupStatus" role="status"></p>
    <h3>ग्राहक की billing जानकारी — एक बार सेव करें</h3>
    <button type="button" id="kgnBillProfileLoad">मंज़ूर ग्राहकों की सूची खोलें</button>
    <label>ग्राहक<select id="kgnBillProfileRetailer"><option value="">ग्राहक चुनें</option></select></label>
    <form id="kgnBillProfileForm" hidden autocomplete="off">
      <label>बिल पर नाम<input id="kgnBillProfileName" required minlength="2" maxlength="100"></label>
      <label>Billing address<textarea id="kgnBillProfileAddress" required minlength="10" maxlength="1000"></textarea></label>
      <label>GST registration<select id="kgnBillProfileReg" required><option value="">पुष्टि करके चुनें</option><option value="gstin">Registered GSTIN</option><option value="uin">UIN</option><option value="unregistered">Unregistered</option></select></label>
      <label>GSTIN / UIN (registered होने पर)<input id="kgnBillProfileTax" maxlength="15"></label>
      <label>Billing address का state code<input id="kgnBillProfileState" inputmode="numeric" maxlength="2" pattern="[0-9]{2}" placeholder="जैसे उत्तर प्रदेश: 09" required></label>
      <p>Billing और delivery का पता अलग हो सकता है। खाली GSTIN से ग्राहक को अपने-आप unregistered नहीं माना जाएगा।</p>
      <label><input type="checkbox" id="kgnBillProfileReviewed" required> ग्राहक के billing नाम, पते और registration की जानकारी सही है।</label>
      <button type="submit" id="kgnBillProfileSave">ग्राहक की billing जानकारी सेव करें</button>
    </form><p id="kgnBillProfileStatus" role="status"></p>
    <hr><h3>अपने-आप जारी हुए Bill of Supply का register</h3>
    <label>Financial year का शुरुआती वर्ष<input id="kgnBillRegisterYear" inputmode="numeric" type="number" min="2017" max="9999"></label>
    <button type="button" id="kgnBillRegisterLoad">Register खोलें</button>
    <button type="button" id="kgnBillRegisterNext" disabled>अगले बिल</button>
    <button type="button" id="kgnBillRegisterExport" disabled>इस पेज का JSON export</button>
    <p id="kgnBillRegisterStatus" role="status"></p><pre id="kgnBillRegisterRows" style="white-space:pre-wrap"></pre>`;
  host.prepend(panel);
  const profile = id => document.getElementById('kgnBillProfile' + id);
  const setupStatus = document.getElementById('kgnBillSetupStatus');
  let profileEpoch = 0, profileContext = null, profiles = [], saving = false, setupEpoch = 0;
  const activeProfile = (epoch, uid) => profileEpoch === epoch && !admin.hidden && sessionUser?.id === uid;
  function clearProfile() {
    ++profileEpoch; profileContext = null;
    profile('Form').reset(); profile('Form').hidden = true; profile('Status').textContent = '';
  }
  document.getElementById('kgnBillSetupCheck').onclick = async () => {
    const epoch = ++setupEpoch, uid = sessionUser?.id;
    if (!uid || admin.hidden) return;
    setupStatus.textContent = 'Automatic billing की स्थिति जाँची जा रही है…';
    try {
      const {data,error} = await db.rpc('kgn_bill_automation_status');
      if (epoch !== setupEpoch || admin.hidden || sessionUser?.id !== uid) return;
      if (error || typeof data?.enabled !== 'boolean' || typeof data?.signer_ready !== 'boolean') throw new Error('Setup unavailable');
      setupStatus.textContent = !data.enabled ? 'Automatic billing अभी सक्रिय नहीं है।' :
        !data.signer_ready ? 'Automatic billing setup में signature और मुहर की पुष्टि बाकी है।' :
        'Automatic billing सक्रिय है। पूरी product और ग्राहक billing जानकारी वाले नए ऑर्डर का बिल अपने-आप बनेगा।';
    } catch { if (epoch === setupEpoch && !admin.hidden && sessionUser?.id === uid) setupStatus.textContent = 'Automatic billing की स्थिति उपलब्ध नहीं है।'; }
  };
  profile('Load').onclick = async () => {
    clearProfile(); profiles = [];
    profile('Retailer').innerHTML = '<option value="">ग्राहक चुनें</option>';
    const epoch = profileEpoch, uid = sessionUser?.id;
    if (!uid || admin.hidden) return;
    profile('Status').textContent = 'ग्राहकों की सूची खोली जा रही है…';
    try {
      const {data,error} = await db.from('kgn_retailers').select('user_id,shop_name,contact_name,address,city,gst').eq('status','approved').order('shop_name').limit(250);
      if (!activeProfile(epoch,uid)) return;
      if (error || !Array.isArray(data)) throw new Error('Retailers unavailable');
      profiles = data;
      for (const retailer of profiles) {
        const option = document.createElement('option'); option.value = retailer.user_id;
        option.textContent = [retailer.shop_name, retailer.city].filter(Boolean).join(' · ');
        profile('Retailer').append(option);
      }
      profile('Status').textContent = profiles.length ? 'ग्राहक चुनें। यह जानकारी हर ऑर्डर पर दोबारा नहीं भरनी होगी।' : 'कोई मंज़ूर ग्राहक उपलब्ध नहीं है।';
    } catch { if (activeProfile(epoch,uid)) profile('Status').textContent = 'ग्राहकों की सूची नहीं खुल सकी।'; }
  };
  profile('Retailer').addEventListener('change',async () => {
    clearProfile(); const epoch = profileEpoch, uid = sessionUser?.id;
    const retailer = profiles.find(row => row.user_id === profile('Retailer').value);
    if (!retailer || !uid || admin.hidden) return;
    try {
      const {data,error} = await db.rpc('kgn_get_retailer_bill_profile',{p_retailer:retailer.user_id});
      if (!activeProfile(epoch,uid)) return;
      if (error || (data && data.retailer_user_id !== retailer.user_id)) throw new Error('Profile unavailable');
      profileContext = {retailer:retailer.user_id,uid,epoch};
      profile('Name').value = data?.name || retailer.shop_name || retailer.contact_name || '';
      profile('Address').value = data?.address || [retailer.address,retailer.city].filter(Boolean).join(', ');
      profile('Reg').value = data?.registration || '';
      profile('Tax').value = data?.tax_id ?? retailer.gst ?? '';
      profile('State').value = data?.billing_state_code || '';
      profile('Form').hidden = false;
      profile('Status').textContent = data ? 'सेव की गई billing जानकारी। बदलाव भविष्य के बिलों पर लागू होगा।' : 'Registration और billing state की पुष्टि करें; मौजूदा पते को जाँचकर सेव करें।';
    } catch { if (activeProfile(epoch,uid)) profile('Status').textContent = 'ग्राहक की billing जानकारी उपलब्ध नहीं है।'; }
  });
  profile('Form').onsubmit = async event => {
    event.preventDefault(); const context = profileContext;
    if (saving || !context || !activeProfile(context.epoch,context.uid) || !profile('Reviewed').checked) return;
    const args = {p_retailer:context.retailer,p_name:profile('Name').value.trim(),p_address:profile('Address').value.trim(),
      p_registration:profile('Reg').value,p_tax_id:profile('Tax').value.trim().toUpperCase(),p_state_code:profile('State').value.trim()};
    if (args.p_name.length < 2 || args.p_address.length < 10 || !['gstin','uin','unregistered'].includes(args.p_registration) || !/^[0-9]{2}$/.test(args.p_state_code) ||
      (args.p_registration === 'unregistered' ? args.p_tax_id !== '' : !/^[0-9A-Z]{15}$/.test(args.p_tax_id))) {
      profile('Status').textContent = 'Billing नाम, पता, registration, tax ID और state code जाँचें।'; return;
    }
    saving = true; profile('Save').disabled = true;
    try {
      const {data,error} = await db.rpc('kgn_save_retailer_bill_profile',args);
      if (!activeProfile(context.epoch,context.uid)) return;
      if (error || data?.retailer_user_id !== context.retailer) throw new Error('Profile save failed');
      profile('Reviewed').checked = false;
      profile('Status').textContent = 'Billing जानकारी सेव हो गई। इसे हर ऑर्डर पर दोबारा भरने की जरूरत नहीं है।';
    } catch { if (activeProfile(context.epoch,context.uid)) profile('Status').textContent = 'Billing जानकारी सेव नहीं हुई। विवरण जाँचें और फिर कोशिश करें।'; }
    finally { saving = false; profile('Save').disabled = false; }
  };
  // Read-only admin register. Export contains the original issued snapshots for one page.
  // No automatic download, no client-side storage and no public/share URL.
  const reg = id => document.getElementById('kgnBillRegister' + id);
  const indiaDay = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date());
  const part = k => Number(indiaDay.find(x=>x.type===k)?.value);
  reg('Year').value = String(part('year')-(part('month')<4?1:0));
  let registerEpoch=0, registerPage=null;
  function resetRegister() {
    ++registerEpoch; registerPage=null; reg('Rows').textContent=''; reg('Status').textContent='';
    reg('Next').disabled=true; reg('Export').disabled=true;
  }
  const registerActive=(epoch,uid)=>epoch===registerEpoch && !admin.hidden && sessionUser?.id===uid;
  async function loadRegister(after=0) {
    resetRegister(); const epoch=registerEpoch, uid=sessionUser?.id, year=Number(reg('Year').value);
    if (!uid || admin.hidden || !Number.isInteger(year) || year<2017 || year>9999) {reg('Status').textContent='सही वित्तीय वर्ष और admin login चाहिए।';return;}
    reg('Status').textContent='Register खोला जा रहा है…';
    try {
      const {data,error}=await db.rpc('kgn_list_issued_composition_bills',{p_fy:year,p_after:after,p_limit:100});
      if (!registerActive(epoch,uid)) return;
      if(error||!Array.isArray(data)||data.length>100||data.some((b,i)=>b.bill_issued!==true||b.financial_year_start!==year||!Number.isSafeInteger(b.order_number)||b.order_number<=(i?data[i-1].order_number:after))) throw new Error('Invalid register response');
      registerPage={year,uid,epoch,after,records:data};
      reg('Rows').textContent=data.map(b=>String(b.order_number)+' · '+String(b.issue_date)+' · ₹'+(b.subtotal_paise/100).toFixed(2)).join('\n');
      reg('Status').textContent=data.length?String(data.length)+' जारी बिल इस पेज पर।':'इस पेज पर कोई जारी बिल नहीं है।';
      reg('Next').disabled=data.length!==100; reg('Export').disabled=data.length===0;
    } catch {if(registerActive(epoch,uid))reg('Status').textContent='Register उपलब्ध नहीं है।';}
  }
  reg('Year').addEventListener('input',resetRegister);
  reg('Load').onclick=()=>loadRegister();
  reg('Next').onclick=()=>{const r=registerPage;if(r&&registerActive(r.epoch,r.uid)&&r.records.length===100)loadRegister(r.records.at(-1).order_number);};
  reg('Export').onclick=()=>{
    const r=registerPage;if(!r||!r.records.length||!registerActive(r.epoch,r.uid))return;
    if(!confirm('इस पेज के '+r.records.length+' जारी बिलों की निजी accounting copy सहेजें?'))return;
    if(!registerActive(r.epoch,r.uid))return;
    const blob=new Blob([JSON.stringify({format:'kgn-issued-bill-register-v1',financial_year_start:r.year,after:r.after,records:r.records},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='KGN-bill-register-'+r.year+'-after-'+r.after+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  new MutationObserver(() => {
    if (admin.hidden) {
      clearProfile(); resetRegister(); ++setupEpoch; profiles = [];
      profile('Retailer').innerHTML = '<option value="">ग्राहक चुनें</option>';
      setupStatus.textContent = '';
    }
  }).observe(admin, {attributes:true,attributeFilter:['hidden']});
})();
