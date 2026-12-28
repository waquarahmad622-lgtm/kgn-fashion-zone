(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const pageSize = 20;
  const orderFormat = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  const copy = {
    hi: {
      title: 'मेरे ऑर्डर', login: 'दुकानदार खाते में लॉगिन करें', signIn: 'ऐप से किए गए ऑर्डर देखने के लिए अपने खाते में लॉगिन करें।',
      loading: 'ऑर्डर खोले जा रहे हैं…', empty: 'इस खाते से ऐप में किए गए ऑर्डर यहाँ दिखेंगे।',
      error: 'ऑर्डर लोड नहीं हो सके। फिर कोशिश करें।', reload: 'ऑर्डर रीफ़्रेश करें', more: 'पुराने ऑर्डर देखें',
      receipt: 'भुगतान रसीद', bill: 'बिल देखें', track: 'पार्सल ट्रैक करें', help: 'WhatsApp पर पूछें', message: 'पिछला ऑर्डर',
      courier: 'कूरियर', paid: 'भुगतान प्राप्त', unpaid: 'भुगतान बाकी',
      status: {requested:'अनुरोध मिला', confirmed:'ऑर्डर दर्ज', packed:'पैक हो गया', shipped:'पार्सल भेज दिया', out_for_delivery:'डिलीवरी के लिए निकला', delivered:'डिलीवर हो गया', cancelled:'रद्द'}
    },
    en: {
      title: 'My orders', login: 'Sign in to your retailer account', signIn: 'Sign in to see orders placed in the app.',
      loading: 'Loading orders…', empty: 'Orders from this retailer account will appear here.',
      error: 'Orders could not load. Try again.', reload: 'Refresh orders', more: 'See older orders',
      receipt: 'Payment receipt', bill: 'View bill', track: 'Track parcel', help: 'Ask on WhatsApp', message: 'ORDER STATUS',
      courier: 'Courier', paid: 'Paid', unpaid: 'Payment pending',
      status: {requested:'Requested', confirmed:'Order received', packed:'Packed', shipped:'Shipped', out_for_delivery:'Out for delivery', delivered:'Delivered', cancelled:'Cancelled'}
    },
    ur: {
      title: 'میرے آرڈر', login: 'اپنے دکاندار اکاؤنٹ میں لاگ ان کریں', signIn: 'ایپ سے کیے گئے آرڈر دیکھنے کے لیے اپنے اکاؤنٹ میں لاگ ان کریں۔',
      loading: 'آرڈر کھل رہے ہیں…', empty: 'اس اکاؤنٹ سے کیے گئے آرڈر یہاں نظر آئیں گے۔',
      error: 'آرڈر نہیں کھل سکے۔ دوبارہ کوشش کریں۔', reload: 'آرڈر تازہ کریں', more: 'پرانے آرڈر دیکھیں',
      receipt: 'ادائیگی کی رسید', bill: 'بل دیکھیں', track: 'پارسل ٹریک کریں', help: 'واٹس ایپ پر پوچھیں', message: 'ORDER STATUS',
      courier: 'کوریئر', paid: 'ادائیگی وصول ہو گئی', unpaid: 'ادائیگی باقی',
      status: {requested:'درخواست موصول', confirmed:'آرڈر موصول', packed:'پیک ہو گیا', shipped:'پارسل بھیج دیا', out_for_delivery:'ڈیلیوری کے لیے روانہ', delivered:'ڈیلیور ہو گیا', cancelled:'منسوخ'}
    }
  };

  let owner = '';
  let openAfterLogin = false;
  let lookup = 0;
  let loading = false;
  let canLoadMore = false;
  let failure = false;
  let requested = false;
  let orders = [];

  function add(parent, tag, content, className) {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function link(parent, label, url, external) {
    const anchor = add(parent, 'a', label, 'btn btn-outline');
    anchor.href = url;
    if (external) {
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    }
  }

  function courierLink(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }

  function draw() {
    const language = document.documentElement.lang;
    const w = copy[language] || copy.hi;
    $('kgnMyOrdersTitle').textContent = w.title;
    $('kgnMyOrdersLogin').textContent = w.login;
    $('kgnMyOrdersLogin').hidden = Boolean(owner);
    $('kgnMyOrdersRefresh').textContent = w.reload;
    $('kgnMyOrdersRefresh').hidden = !owner;
    $('kgnMyOrdersRefresh').disabled = loading;
    $('kgnMyOrdersOlder').textContent = w.more;
    $('kgnMyOrdersOlder').hidden = !owner || !canLoadMore;
    $('kgnMyOrdersOlder').disabled = loading;
    $('kgnMyOrdersStatus').textContent = !owner ? w.signIn : loading ? w.loading :
      failure ? w.error : requested && !orders.length ? w.empty : '';

    const results = $('kgnMyOrdersList');
    results.replaceChildren();
    if (!owner || !orders.length) return;
    const format = new Intl.DateTimeFormat(language, {dateStyle:'medium', timeZone:'Asia/Kolkata'});
    const fragment = document.createDocumentFragment();
    for (const order of orders) {
      const card = add(fragment, 'article', '', 'information');
      const title = w.status[order.status] || w.title;
      add(card, 'h4', title);
      add(card, 'p', format.format(new Date(order.created_at)));
      const reference = order.order_number ?? order.id;
      const id = add(card, 'bdi', reference);
      id.style.overflowWrap = 'anywhere';
      if (order.status !== 'cancelled' || order.payment_status === 'paid') {
        add(card, 'p', order.payment_status === 'paid' ? w.paid : w.unpaid);
      }
      if (order.courier || order.awb) add(card, 'p', [w.courier, order.courier, order.awb].filter(Boolean).join(' · '));
      const actions = add(card, 'div', '', 'two');
      const tracking = courierLink(order.tracking_url);
      if (tracking) link(actions, w.track, tracking, true);
      if (order.bill_available || order.receipt_available) link(actions, order.bill_available ? w.bill : w.receipt, './receipt.html?order=' + encodeURIComponent(order.id));
      const help = new URL('https://wa.me/917388111630');
      help.searchParams.set('text', (order.order_number == null ? w.message : 'ORDER STATUS') + ' ' + reference);
      link(actions, w.help, help.href, true);
    }
    results.append(fragment);
  }

  function setOwner(next) {
    if (next === owner) {
      if (owner && !document.hidden) loadOrders();
      return;
    }
    owner = next;
    lookup++;
    loading = false;
    canLoadMore = false;
    requested = false;
    failure = false;
    orders = [];
    draw();
    if (owner) {
      loadOrders();
      if (openAfterLogin) {
        openAfterLogin = false;
        openOrders();
      }
    }
  }

  async function loadOrders(append = false) {
    if (!owner || !sb || loading) return;
    const active = ++lookup;
    const last = append ? orders[orders.length - 1] : null;
    loading = true;
    failure = false;
    draw();
    try {
      const target = append ? pageSize : Math.max(pageSize, orders.length);
      const refreshed = [];
      let cursor = last;
      do {
        const {data, error} = await sb.rpc('kgn_my_app_orders', {
          p_before_at: cursor?.created_at || null, p_before_id: cursor?.id || null
        });
        if (active !== lookup) return;
        if (error || !Array.isArray(data)) throw error || new Error('Order history failed');
        canLoadMore = data.length > pageSize;
        const page = data.slice(0, pageSize).filter(row => row && orderFormat.test(row.id));
        let billIds = new Set();
        if (page.length) {
          try {
            const available = await sb.rpc('kgn_my_bill_availability', {p_order_ids: page.map(row => row.id)});
            if (!available.error && Array.isArray(available.data) && available.data.every(value => typeof value === 'string' && orderFormat.test(value))) {
              billIds = new Set(available.data);
            }
          } catch { /* Older deployments still show existing payment receipts. */ }
          if (active !== lookup) return;
        }
        for (const row of page) refreshed.push({...row, bill_available: billIds.has(row.id)});
        const next = page[page.length - 1];
        if (!next || next.id === cursor?.id) break;
        cursor = next;
      } while (!append && canLoadMore && refreshed.length < target);
      orders = append ? orders.concat(refreshed) : refreshed;
    } catch {
      if (active === lookup) failure = true;
    } finally {
      if (active === lookup) {
        requested = true;
        loading = false;
        draw();
      }
    }
  }

  function openOrders() {
    requestAnimationFrame(() => {
      setPage('more');
      $('kgnMyOrders').scrollIntoView({block:'start'});
    });
  }

  function install() {
    if (!$('kgnMyOrders')) return;
    $('kgnMyOrdersLogin').onclick = () => {
      openAfterLogin = true;
      window.KGNRetailer?.open();
    };
    $('kgnMyOrdersRefresh').onclick = () => loadOrders();
    $('kgnMyOrdersOlder').onclick = () => loadOrders(true);
    document.addEventListener('kgn:retailer-profile', event => setOwner(event.detail?.user_id || ''));
    document.addEventListener('kgn:orders-changed', () => {if (!document.hidden) loadOrders();});

    const apply = window.applyLang;
    window.applyLang = function (...args) {
      apply(...args);
      draw();
    };
    draw();
    setOwner(window.KGNRetailer?.profile()?.user_id || '');
    if (new URLSearchParams(location.search).get('orders') === '1') openOrders();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, {once:true});
  else install();
})();
