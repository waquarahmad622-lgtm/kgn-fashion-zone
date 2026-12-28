/* Private admin order management; sensitive order data never enters public catalogue rows. */
(()=>{'use strict';const $=id=>document.getElementById(id),stages=['requested','confirmed','packed','shipped','out_for_delivery','delivered'];
const historyPageSize=20,summaryPageSize=200;
let rows=[],groups=[],working=false,activeKey='',activePage=0,historyRequest=0,groupRequest=0;
let orderSettingsAvailable=false,settingsDirty=false;
window.KGNAdminOrdersEditing=()=>working||settingsDirty||Boolean(ui.querySelector('form[data-order][data-sync-dirty]'));
const ui=document.createElement('section');ui.id='kgnOrdersPanel';ui.className='panel';ui.innerHTML='<div class="bar"><h2>ग्राहक के ऑर्डर</h2><button type="button" class="ghost" id="kgnReloadOrders">Refresh</button></div><p id="kgnOrderAdminMessage" role="status"></p><button type="button" class="ghost" id="kgnEnableOrderAlerts">मोबाइल ऑर्डर अलर्ट चालू करें</button><p id="kgnOrderAlertsMessage" class="foot" role="status">इस डिवाइस पर एडमिन पेज खुला रहने पर नए ऑर्डर का अलर्ट मिलेगा।</p><details><summary>भुगतान और ऑर्डर सेटिंग</summary><button type="button" class="ghost" id="kgnCheckPaymentSetup">Razorpay setup जाँचें</button><p id="kgnPaymentSetupMessage" role="status" aria-live="polite" class="foot">Keys और payment mode जाँचें। इससे कोई payment या order नहीं बनता।</p><p>Online payment के लिए merchant account और webhook setup पहले पूरा करें। COD केवल तभी चालू करें जब आपकी delivery service इसे स्वीकार करती हो।</p><label><input id="kgnOrdersEnabled" type="checkbox"> Customer checkout चालू करें</label><label><input id="kgnOnlineEnabled" type="checkbox"> Online payment (verified merchant account)</label><label><input id="kgnCodEnabled" type="checkbox"> Cash on delivery</label><label><input id="kgnRetentionEnabled" type="checkbox"> Delivered / cancelled orders को एक साल बाद अपने-आप हटाएँ</label><p>Delivery के दिन से एक साल बाद अगली daily सफाई में order और उसकी timeline हटेंगे। Cancelled order के लिए cancellation की तारीख लागू होगी। Open orders और refund/dispute के लिए रोके गए orders नहीं हटेंगे। सीमित payment reference व inventory हिसाब अलग बने रहेंगे।</p><p>Checkout में customer name, phone और address private database में सेव होते हैं। <a href="./order-privacy.html" target="_blank" rel="noopener">Order privacy notice पढ़ें</a>। इसे स्वीकार करके ही orders चालू करें।</p><button type="button" id="kgnSaveOrderSettings" class="primary">Save order settings</button></details><label for="kgnOrderSearch">ग्राहक या ऑर्डर खोजें</label><input id="kgnOrderSearch" type="search" autocomplete="off" placeholder="नाम, मोबाइल या ऑर्डर नंबर" maxlength="100"><p id="kgnOrderSearchResult" class="foot" role="status"></p><div id="kgnOrdersList"></div>';
function note(s,error=false){$('kgnOrderAdminMessage').textContent=s;$('kgnOrderAdminMessage').className=error?'status error':'foot'}
function onlinePaymentPending(order) {
  return order.payment_method === 'online' && order.payment_status !== 'paid';
}

function orderSummaryStatus(order) {
  if (order.status !== 'confirmed' || !onlinePaymentPending(order)) return order.status;
  if (order.checkout_mode === 'direct' && order.checkout_expires_at &&
      Date.parse(order.checkout_expires_at) <= Date.now()) {
    return 'भुगतान की अवधि समाप्त · जाँच बाकी';
  }
  return 'भुगतान बाकी';
}

function deliveryDetails(order) {
  if (order.whatsapp_delivery_pending) {
    return '<div class="kgn-delivery-contact"><strong>Delivery address</strong><p>ग्राहक का डिलीवरी पता और मोबाइल नंबर अभी बाकी है।</p></div>';
  }
  const phone = order.delivery_phone || order.phone;
  const verified = phone === order.phone && order.phone_verified_at;
  return `<div class="kgn-delivery-contact">
    <strong>Delivery address</strong>
    <p>${esc(order.buyer_name)}<br>${esc(order.address)}, ${esc(order.city)} ${esc(order.pincode)}
    <br>Mobile: <a href="tel:+91${esc(phone)}">+91 ${esc(phone)}</a>${verified ? ' · ✓ OTP verified' : ' · OTP verification नहीं हुई'}</p>
    <button type="button" class="ghost" data-delivery="${esc(order.id)}">डिलीवरी विवरण कॉपी करें</button>
  </div>`;
}

function orderActions(order) {
  const next = stages[stages.indexOf(order.status) + 1];
  const needsPayment = onlinePaymentPending(order);
  const canAdvance = next && stages.includes(order.status) &&
    (next === 'confirmed' || (!needsPayment && !order.whatsapp_delivery_pending));
  const canCancel = order.payment_status !== 'paid' && !order.payment_link_id &&
    order.payment_link_state === 'none' && ['requested','confirmed','packed'].includes(order.status);
  if (!canAdvance && !canCancel) {
    if (['delivered', 'cancelled', 'expired'].includes(order.status)) {
      return '<p class="foot">यह ऑर्डर बंद है। इसका रिकॉर्ड नीचे देख सकते हैं।</p>';
    }
    if (order.whatsapp_delivery_pending) {
      return '<p class="hint">डिलीवरी पता और मोबाइल नंबर बाकी हैं। ग्राहक WhatsApp पर «डिलीवरी पता» भेजकर विवरण भरे। फिर Refresh दबाएँ।</p>';
    }
    if (needsPayment) return '<p class="hint">ऑनलाइन भुगतान की पुष्टि के बाद अगला स्टेटस उपलब्ध होगा।</p>';
    return '<p class="foot">इस ऑर्डर की मौजूदा स्थिति में कोई स्टेटस बदलाव उपलब्ध नहीं है।</p>';
  }
  return `<form data-order="${esc(order.id)}">
    <label>Next status<select name="status">${canAdvance ? `<option value="${next}">${next}</option>` : ''}${canCancel ? '<option value="cancelled">cancelled</option>' : ''}</select></label>
    <label>${order.delivery_payment==='courier_collect'?'ऑनलाइन delivery charge ₹ (courier को अलग भुगतान)':'Delivery charge ₹ (confirm होने पर lock होगा)'}
      <input type="number" name="shipping" min="0" max="100000" step="0.01" value="${order.shipping_paise===null?'':order.shipping_paise/100}" ${order.status==='requested'?'':'readonly'}>
    </label>
    <div class="grid2">
      <label>Courier<input name="courier" maxlength="80" value="${esc(order.courier)}"></label>
      <label>Tracking / AWB number<input name="awb" maxlength="100" value="${esc(order.awb)}"></label>
    </div>
    <label>Courier tracking page (HTTPS, optional)<input name="tracking" type="url" maxlength="500" value="${esc(order.tracking_url)}" placeholder="https://..."></label>
    <p class="foot">Confirm करने से stock reserve होगा। Shipped करने पर inventory में Sale/Dispatch अपने आप होगा; उसी order की manual sale दोबारा न डालें।</p>
    <button type="submit" class="primary">Update order</button>
  </form>`;
}

function renderOrders(host, entries, matchedId) {
  for (const {order, phoneMatch} of entries) {
    const card = document.createElement('details');
    card.className = 'order-card';
    card.open = order.id === matchedId;
    const total = ((order.subtotal_paise + (order.shipping_paise || 0)) / 100).toLocaleString('en-IN');
    const items = order.items.map(x => `${esc(x.name_hi||x.name)} · ${esc(x.size)} · ${x.quantity} pcs × ₹${x.rate_paise/100}`).join('<br>');
    const shipping = order.delivery_payment === 'courier_collect' ? 'ग्राहक courier को अलग देगा'
      : order.shipping_paise === null ? 'तय होना बाकी' : '₹' + order.shipping_paise / 100;
    const closed = ['delivered','cancelled'].includes(order.status);
    const gatewayPending = ['creating','uncertain'].includes(order.payment_link_state);
    const manualPayment = order.checkout_mode !== 'direct' && order.status === 'confirmed' &&
      onlinePaymentPending(order) && !gatewayPending;

    card.innerHTML = `<summary>${order.order_number == null ? '': '#' + esc(order.order_number) + ' · '}${esc(order.buyer_name)} · ₹${total} · ${esc(orderSummaryStatus(order))}<br><small>मैनेज करें</small></summary>
      <p>Order: ${esc(order.order_number ?? order.id)}<br>${esc(new Date(order.created_at).toLocaleString())}</p>
      <p>Payment: <strong>${esc(order.payment_method)} · ${esc(order.payment_status)}</strong><br>
      Items subtotal: ₹${order.subtotal_paise/100} · Delivery charge: ${shipping}</p>
      ${phoneMatch ? '<p class="foot">पुराना ऑर्डर · इसी मोबाइल नंबर से मिला</p>' : ''}
      <h3>ऑर्डर मैनेज करें</h3>
      ${orderActions(order)}
      ${deliveryDetails(order)}
      <p>${items}</p>
      ${closed ? `<p class="foot">${order.closed_at?'बंद होने की तारीख: '+esc(new Date(order.closed_at).toLocaleDateString()):'बंद order'} · सफाई: एक साल बाद।</p>
        <label><input type="checkbox" data-retention-hold ${order.retention_hold?'checked':''}> Refund / dispute बाकी है — इस order की सफाई रोकें</label>` : ''}
      ${manualPayment ? `<button type="button" class="primary full" data-payment="${esc(order.id)}">${order.payment_link_state==='ready'?'Payment link ready · Refresh':'Create secure payment link'}</button>` : ''}
      ${gatewayPending ? '<p class="hint">Gateway reconciliation required: पहले merchant dashboard में इसी order का link जाँचें। Duplicate link बनाने का प्रयास न करें।</p>' : ''}`;
    host.append(card);

    const hold = card.querySelector('[data-retention-hold]');
    if (hold) hold.onchange = async () => {
      const next = hold.checked;
      hold.disabled = true;
      try {
        const {error} = await db.from('kgn_orders').update({retention_hold:next}).eq('id',order.id);
        if (error) throw error;
        order.retention_hold = next;
        note(next?'इस order की automatic सफाई रोकी गई।':'इस order के लिए एक साल वाला सफाई नियम लागू होगा।');
      } catch {
        hold.checked = !next;
        note('सफाई की setting save नहीं हुई।',true);
      } finally {
        hold.disabled = false;
      }
    };

    const copyDelivery = card.querySelector('[data-delivery]');
    if (copyDelivery) copyDelivery.onclick = async () => {
      const phone = order.delivery_phone || order.phone;
      const detail = [order.buyer_name,order.address,order.city+' '+order.pincode,'Mobile: +91 '+phone,'Order: '+(order.order_number ?? order.id)].join('\n');
      try {
        await navigator.clipboard.writeText(detail);
        note('Delivery address और mobile number कॉपी हो गए।');
      } catch {
        note('कॉपी नहीं हुआ। ऊपर दिए address और mobile को चुनकर कॉपी करें।',true);
      }
    };
  }
}
const orderSummaryColumns = 'id,order_number,retailer_user_id,phone_user_id,buyer_name,phone,delivery_phone,created_at';
const orderDetailColumns = 'id,order_number,buyer_name,address,city,pincode,phone,delivery_phone,phone_verified_at,items,subtotal_paise,shipping_paise,status,checkout_mode,checkout_expires_at,payment_method,payment_status,payment_link_id,payment_link_state,delivery_payment,courier,awb,tracking_url,created_at,closed_at,retention_hold,whatsapp_delivery_pending';
let activeSlot = null;

function searchText(value) {
  return String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function phoneKey(value) {
  const digits = String(value ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  return digits.length === 10 ? digits : '';
}

function groupCustomerOrders(orders, retailers) {
  const profiles = new Map(retailers.map(retailer => [retailer.user_id, retailer]));
  const phoneAccounts = new Map();
  function addPhoneAccount(phone, id) {
    const key = phoneKey(phone);
    if (!key || !id) return;
    if (!phoneAccounts.has(key)) phoneAccounts.set(key, new Set());
    phoneAccounts.get(key).add(id);
  }
  for (const retailer of retailers) addPhoneAccount(retailer.phone, retailer.user_id);
  for (const order of orders) addPhoneAccount(order.phone, order.retailer_user_id || order.phone_user_id);

  const sorted = [...orders].sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id));
  const customers = new Map();
  for (const order of sorted) {
    const phone = phoneKey(order.phone);
    const matches = phoneAccounts.get(phone);
    const linkedId = order.retailer_user_id || order.phone_user_id;
    const phoneMatch = !linkedId && matches?.size === 1;
    const accountId = linkedId || (phoneMatch ? matches.values().next().value : '');
    const key = accountId ? 'customer:' + accountId : phone ? 'phone:' + phone : 'order:' + order.id;
    const profile = profiles.get(accountId);
    if (!customers.has(key)) {
      customers.set(key, {
        key,
        name: profile?.shop_name || order.buyer_name,
        phone: phoneKey(profile?.phone) || phone,
        orders: [],
        searchTerms: [profile?.shop_name, profile?.contact_name, profile?.phone],
      });
    }
    const group = customers.get(key);
    group.orders.push({id: order.id, orderNumber: order.order_number, phoneMatch: Boolean(phoneMatch)});
    group.searchTerms.push(order.buyer_name, order.phone, phoneKey(order.delivery_phone), order.order_number, order.id);
  }
  for (const group of customers.values()) group.searchTerms = group.searchTerms.map(searchText);
  return Array.from(customers.values());
}

function customerMatches(group, query) {
  const text = searchText(query);
  if (!text) return true;
  if (group.searchTerms.some(term => term.includes(text))) return true;
  if (/^[+\d\s().-]+$/.test(text) && /\d/.test(text)) {
    const digits = text.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    return group.searchTerms.some(term => term.includes(digits));
  }
  return text.split(' ').every(word => group.searchTerms.some(term => term.includes(word)));
}

async function loadSummaries(table, columns, keyColumn) {
  const records = [];
  let cursor;
  while (true) {
    let query = db.from(table).select(columns).order(keyColumn).limit(summaryPageSize);
    if (cursor) query = query.gt(keyColumn, cursor);
    const {data, error} = await query;
    if (error) throw error;
    if (!data?.length) return records;
    records.push(...data);
    if (data.length < summaryPageSize) return records;
    cursor = data[data.length - 1][keyColumn];
  }
}

function closeHistory() {
  historyRequest++;
  activeKey = '';
  activePage = 0;
  activeSlot = null;
  rows = [];
}

function historyButton(text, disabled, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost';
  button.textContent = text;
  button.disabled = disabled;
  button.onclick = onClick;
  return button;
}

async function openHistory(group, card, slot, page = 0) {
  const owner = sessionUser?.id;
  if (!owner) return;
  const request = ++historyRequest;
  activeKey = group.key;
  activeSlot = slot;
  activePage = Math.max(0, Math.min(page, Math.ceil(group.orders.length / historyPageSize) - 1));
  rows = [];
  for (const other of $('kgnOrdersList').querySelectorAll('details[data-customer][open]')) {
    if (other !== card) other.open = false;
  }

  slot.textContent = 'ऑर्डर लोड हो रहे हैं…';
  const first = activePage * historyPageSize;
  const requested = group.orders.slice(first, first + historyPageSize);
  try {
    const {data, error} = await db.from('kgn_orders').select(orderDetailColumns).in('id', requested.map(order => order.id));
    if (request !== historyRequest || owner !== sessionUser?.id || !card.open) return;
    if (error) throw error;
    const details = new Map((data || []).map(order => [order.id, order]));
    const entries = requested.filter(order => details.has(order.id))
      .map(order => ({order: details.get(order.id), phoneMatch: order.phoneMatch}));
    rows = entries.map(entry => entry.order);
    slot.replaceChildren();
    if (!rows.length) slot.textContent = 'इस पेज के ऑर्डर बदल गए हैं। Refresh करें।';
    renderOrders(slot, entries, matchingOrder(group)?.id);
    if (group.orders.length > historyPageSize) {
      const paging = document.createElement('div');
      paging.className = 'bar';
      const range = document.createElement('p');
      range.className = 'foot';
      range.textContent = `${first + 1}–${first + requested.length} / ${group.orders.length} ऑर्डर`;
      paging.append(
        historyButton('पिछला पेज', activePage === 0, () => openHistory(group, card, slot, activePage - 1)),
        range,
        historyButton('अगला पेज', first + historyPageSize >= group.orders.length, () => openHistory(group, card, slot, activePage + 1)),
      );
      slot.append(paging);
    }
  } catch {
    if (request !== historyRequest || owner !== sessionUser?.id || !card.open) return;
    slot.replaceChildren(historyButton('ऑर्डर फिर लोड करें', false, () => openHistory(group, card, slot, page)));
  }
}

function matchingOrder(group) {
  const query = searchText($('kgnOrderSearch').value);
  const numberedOrder = group.orders.find(order => order.orderNumber != null && String(order.orderNumber) === query);
  if (numberedOrder) return numberedOrder;
  if (/^[0-9a-f-]{6,36}$/.test(query)) return group.orders.find(order => order.id.includes(query));
}

function renderCustomers() {
  const host = $('kgnOrdersList');
  const query = $('kgnOrderSearch').value;
  const matching = groups.filter(group => customerMatches(group, query));
  $('kgnOrderSearchResult').textContent = matching.length ? `${matching.length} ग्राहक` : groups.length ? 'कोई ग्राहक या ऑर्डर नहीं मिला।' : '';
  const previousKey = activeKey;
  const previousPage = activePage;
  closeHistory();
  host.replaceChildren();
  if (!groups.length) {
    host.textContent = 'अभी कोई ऑर्डर नहीं आया।';
    return;
  }
  let restored;
  for (const group of matching) {
    const card = document.createElement('details');
    card.className = 'order-card';
    card.dataset.customer = '';
    const summary = document.createElement('summary');
    summary.textContent = [group.name || 'ग्राहक', group.phone ? '+91 ' + group.phone : '', group.orders.length + ' ऑर्डर'].filter(Boolean).join(' · ');
    const slot = document.createElement('div');
    card.append(summary, slot);
    card.ontoggle = () => {
      if (card.open && activeSlot !== slot) {
        const matched = matchingOrder(group);
        const page = matched ? Math.floor(group.orders.indexOf(matched) / historyPageSize) : 0;
        openHistory(group, card, slot, page);
      }
      else if (!card.open && activeSlot === slot) closeHistory();
    };
    host.append(card);
    if (group.key === previousKey) {
      card.open = true;
      restored = openHistory(group, card, slot, previousPage);
    }
  }
  return restored;
}

async function load(options = {}) {
  if (!db || !sessionUser || (options.background && window.KGNAdminOrdersEditing())) return;
  const owner = sessionUser.id;
  const request = ++groupRequest;
  note('ग्राहक और ऑर्डर लोड हो रहे हैं…');
  try {
    const [settings, orders, retailers] = await Promise.all([
      db.from('kgn_commerce_settings').select('*').eq('id', 1).maybeSingle(),
      loadSummaries('kgn_orders', orderSummaryColumns, 'id'),
      loadSummaries('kgn_retailers', 'user_id,shop_name,contact_name,phone', 'user_id'),
    ]);
    if (request !== groupRequest || owner !== sessionUser?.id || (options.background && window.KGNAdminOrdersEditing())) return;
    settingsDirty = false;
    const cfg = settings.data;
    orderSettingsAvailable = Boolean(cfg && !settings.error);
    $('kgnSaveOrderSettings').disabled = working || !orderSettingsAvailable;
    if (orderSettingsAvailable) {
      $('kgnOrdersEnabled').checked = cfg.orders_enabled;
      $('kgnOnlineEnabled').checked = cfg.online_enabled;
      $('kgnCodEnabled').checked = cfg.cod_enabled;
      $('kgnRetentionEnabled').checked = cfg.order_retention_enabled !== false;
    }
    groups = groupCustomerOrders(orders, retailers);
    await renderCustomers();
    if (request !== groupRequest || owner !== sessionUser?.id) return;
    if (settings.error || !cfg) note('ऑर्डर सेटिंग्स उपलब्ध नहीं हैं।', true);
    else note(`${groups.length} ग्राहक · ${orders.length} ऑर्डर`);
  } catch {
    if (request === groupRequest && owner === sessionUser?.id) note('ग्राहक रिकॉर्ड नहीं लोड हुए। Refresh दबाएँ।', true);
  }
}

let orderAlertsRegistration;
let orderAlertsChecking = false;
let orderAlertsOwner;
let latestOrderNumber;
const orderAlertsInterval = 30000;

async function checkNewOrderAlert() {
  if (!orderAlertsRegistration || !sessionUser || orderAlertsChecking) return;
  const owner = sessionUser.id;
  if (owner !== orderAlertsOwner) {
    orderAlertsOwner = owner;
    latestOrderNumber = undefined;
  }
  orderAlertsChecking = true;
  try {
    const { data, error } = await db.from('kgn_orders').select('order_number')
      .not('order_number', 'is', null).order('order_number', { ascending: false }).limit(1);
    if (error || sessionUser?.id !== owner || Notification.permission !== 'granted') return;
    const number = Number(data[0]?.order_number ?? 0);
    if (!Number.isSafeInteger(number) || number < 0) return;
    const priorNumber = latestOrderNumber;
    latestOrderNumber = Math.max(priorNumber ?? 0, number);
    if (priorNumber === undefined || number <= priorNumber) return;
    await orderAlertsRegistration.showNotification('K.G.N. FASHION ZONE', {
      body: 'नया ग्राहक ऑर्डर आया है।',
      tag: 'kgn-admin-order-' + number,
      data: { kgnAdminOrders: true },
    });
  } catch {
    $('kgnOrderAlertsMessage').textContent = 'ऑर्डर अलर्ट की जाँच रुकी है। कनेक्शन और नोटिफ़िकेशन अनुमति जाँचें।';
  } finally {
    orderAlertsChecking = false;
  }
}

async function enableOrderAlerts(restore = false) {
  const message = $('kgnOrderAlertsMessage');
  if (!sessionUser || !('Notification' in window) || !navigator.serviceWorker) {
    message.textContent = 'इस ब्राउज़र में मोबाइल नोटिफ़िकेशन उपलब्ध नहीं हैं।';
    return;
  }
  try {
    const permission = restore ? Notification.permission : await Notification.requestPermission();
    if (permission !== 'granted') {
      message.textContent = 'फ़ोन की ब्राउज़र सेटिंग से नोटिफ़िकेशन की अनुमति दें।';
      return;
    }
    localStorage.setItem('kgn-order-alerts-' + sessionUser.id, 'on');
    await navigator.serviceWorker.register('./sw.js');
    orderAlertsRegistration = await navigator.serviceWorker.ready;
    await checkNewOrderAlert();
    $('kgnEnableOrderAlerts').hidden = true;
    message.textContent = 'मोबाइल अलर्ट चालू हैं। नए ऑर्डर के लिए यह एडमिन पेज खुला रखें।';
  } catch {
    message.textContent = 'मोबाइल ऑर्डर अलर्ट चालू नहीं हो सके। दोबारा कोशिश करें।';
  }
}

function installNavigation() {
  const nav = $('kgnAdminSections');
  if (!nav) return;
  const buttons = Array.from(nav.querySelectorAll('button[aria-controls]'));
  function select(button) {
    for (const option of buttons) {
      const selected = option === button;
      option.setAttribute('aria-pressed', String(selected));
      option.classList.toggle('primary', selected);
      option.classList.toggle('ghost', !selected);
      $(option.getAttribute('aria-controls')).hidden = !selected;
    }
  }
  for (const button of buttons) button.onclick = () => {
    const openOrders = button.getAttribute('aria-controls') === 'kgnAdminOrders' && $('kgnAdminOrders').hidden;
    select(button);
    if (openOrders) load();
  };
  if (location.hash === '#orders') select(buttons.find(button => button.getAttribute('aria-controls') === 'kgnAdminOrders'));
  window.addEventListener('hashchange', () => {
    if (location.hash === '#orders') buttons.find(button => button.getAttribute('aria-controls') === 'kgnAdminOrders').click();
  });
  $('logoutBtn').addEventListener('click', () => {
    orderAlertsOwner = undefined;
    latestOrderNumber = undefined;
    groupRequest++;
    closeHistory();
    groups = [];
    orderSettingsAvailable = false;
    $('kgnSaveOrderSettings').disabled = true;
    $('kgnOrderSearch').value = '';
    renderCustomers();
    note('');
    select(buttons[0]);
  });
}

function busyOrder(value) {
  working = value;
  for (const button of ui.querySelectorAll('button[data-payment], form[data-order] button[type=submit]')) {
    button.disabled = value;
  }
  $('kgnSaveOrderSettings').disabled = value || !orderSettingsAvailable;
}
async function update(e){const form=e.target.closest('form[data-order]');if(!form)return;e.preventDefault();if(working)return;const o=rows.find(x=>x.id===form.dataset.order),next=form.elements.status.value;if(!o)return;let shipping=null;const raw=form.elements.shipping.value.trim();if(raw){if(!/^\d+(?:\.\d{1,2})?$/.test(raw)){note('Delivery charge सही भरें।',true);return}shipping=Math.round(Number(raw)*100)}if(!confirm('Order '+o.id+' → '+next+'?'+(next==='shipped'?' Stock ledger में dispatch भी save होगा।':'')))return;busyOrder(true);try{const {error}=await db.rpc('kgn_manage_order',{p_id:o.id,p_status:next,p_shipping_paise:shipping,p_courier:form.elements.courier.value.trim(),p_awb:form.elements.awb.value.trim(),p_tracking_url:form.elements.tracking.value.trim()});if(error)throw error;delete form.dataset.syncDirty;await loadAdmin();status('✓ Order status updated.','ok')}catch(err){note(err.message||'Order update failed',true)}finally{busyOrder(false)}}
async function checkPaymentSetup(){
 if(working)return;const button=$('kgnCheckPaymentSetup'),message=$('kgnPaymentSetupMessage');
 const show=(text,error=false)=>{message.textContent=text;message.className=error?'status error':'foot'};
 if(!db||!sessionUser){show('पहले Admin Login करें।',true);return}
 working=true;button.disabled=true;show('Razorpay connection जाँचा जा रहा है…');
 try{
  const {data,error}=await db.functions.invoke('kgn-payment',{body:{action:'check_setup'}});
  if(error||data?.error){show('Setup जाँच पूरी नहीं हुई। Admin में दोबारा login करके कोशिश करें।',true);return}
  const mode=data?.mode==='test'?'Test Mode':data?.mode==='live'?'Live Mode':'Mode पहचान नहीं हुई';
  const errors={missing_keys:'Supabase में RAZORPAY_KEY_ID और RAZORPAY_KEY_SECRET दोनों save करें।',invalid_key_format:'Key ID का format सही नहीं है। Razorpay से पूरा Key ID copy करें।',rejected:'Razorpay ने API access स्वीकार नहीं किया। उसी mode की Key ID और Key Secret की जोड़ी जाँचें।',rate_limited:'बहुत अधिक requests हुई हैं। थोड़ी देर बाद जाँचें।',unavailable:'Razorpay तक connection नहीं हुआ। थोड़ी देर बाद जाँचें।'};
  if(data?.api_access!=='ok'){show(mode+' · '+(errors[data?.api_access]||'जाँच पूरी नहीं हुई। दोबारा कोशिश करें।'),true);return}
  if(!data.webhook_secret_configured){show(mode+' · Razorpay keys स्वीकार हुईं। Supabase में RAZORPAY_WEBHOOK_SECRET save करना बाकी है।',true);return}
  show(mode+' · Razorpay keys स्वीकार हुईं। Webhook secret सेव है। Razorpay से payment confirmation का पूरा test अभी बाकी है।'+(data.mode==='test'?' अभी केवल test payments हैं।':' Live keys लगी हैं; इस जाँच से कोई भुगतान नहीं हुआ।'));
 }catch{show('Network या login की समस्या से जाँच पूरी नहीं हुई। दोबारा कोशिश करें।',true)}finally{working=false;button.disabled=false}
}
function install(){const host=$('kgnAdminOrders');if(host)host.append(ui);else $('inventoryPanel').before(ui);installNavigation();$('kgnEnableOrderAlerts').onclick=enableOrderAlerts;setInterval(checkNewOrderAlert,orderAlertsInterval);$('kgnOrderSearch').oninput=()=>{activeKey='';renderCustomers()};$('kgnReloadOrders').onclick=load;$('kgnCheckPaymentSetup').onclick=checkPaymentSetup;for(const event of ['input','change'])ui.addEventListener(event,e=>{const form=e.target.closest('form[data-order]');if(form)form.dataset.syncDirty='true';if(['kgnOrdersEnabled','kgnOnlineEnabled','kgnCodEnabled','kgnRetentionEnabled'].includes(e.target.id))settingsDirty=true});ui.addEventListener('submit',update);$('kgnSaveOrderSettings').onclick=async()=>{if(working)return;if($('kgnOrdersEnabled').checked&&!$('kgnOnlineEnabled').checked&&!$('kgnCodEnabled').checked){note('कम से कम एक supported payment method चुनें।',true);return}busyOrder(true);try{const {error}=await db.from('kgn_commerce_settings').update({orders_enabled:$('kgnOrdersEnabled').checked,online_enabled:$('kgnOnlineEnabled').checked,cod_enabled:$('kgnCodEnabled').checked,order_retention_enabled:$('kgnRetentionEnabled').checked}).eq('id',1);if(error)throw error;settingsDirty=false;note('✓ Order settings saved.')}catch(err){note(err.message,true)}finally{busyOrder(false)}};ui.addEventListener('click',async e=>{const btn=e.target.closest('[data-payment]');if(!btn||working)return;busyOrder(true);try{const {data,error}=await db.functions.invoke('kgn-payment',{body:{id:btn.dataset.payment}});if(error||data?.error)throw Error(data?.error||'Payment gateway setup or request failed. Check merchant setup.');await load();note('✓ Payment link customer tracking में उपलब्ध है।')}catch(err){note(err.message,true)}finally{busyOrder(false)}});const old=window.loadAdmin;window.loadAdmin=async function(...args){const result=await old(...args);if(result!==false&&sessionUser&&!orderAlertsRegistration&&window.Notification?.permission==='granted'&&localStorage.getItem('kgn-order-alerts-'+sessionUser.id)==='on')void enableOrderAlerts(true);if(result!==false&&!host?.hidden)await load(...args);return result};}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();
