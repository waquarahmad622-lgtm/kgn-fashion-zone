(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const status = byId('status');
  const receipt = byId('receipt');
  const signIn = byId('signIn');
  const params = new URLSearchParams(location.search);
  const orderId = params.get('order') || '';
  const openDelivery = params.get('delivery') === '1';
  const numberedOrder = /^[1-9][0-9]{4,14}$/.test(orderId);
  const config = window.KGN_CLOUD_CONFIG;
  if (!numberedOrder && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(orderId)) {
    status.textContent = 'इस रसीद का ऑर्डर नंबर सही नहीं है।';
    return;
  }
  if (!config || !window.supabase || !window.KGNCompositionBill) {
    status.textContent = 'रसीद लोड नहीं हो सकी। पेज दोबारा खोलें।';
    return;
  }

  const client = window.supabase.createClient(config.url, config.publishableKey, {
    auth: {storageKey: 'kgn-retailer-session-v41', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false}
  });
  let request = 0;
  let printing = false;
  let issuedReceipt = false;
  let ownerKnown = false;
  let loadingReceipt = false;
  let paymentVerified = false;
  const downloadButton = document.createElement('button');
  downloadButton.type = 'button';
  downloadButton.hidden = true;
  downloadButton.textContent = 'बिल PDF डाउनलोड करें';
  downloadButton.onclick = downloadIssuedPdf;
  byId('print').before(downloadButton);

  const deliveryBox = document.createElement('p');
  deliveryBox.hidden = true;
  const deliveryLink = document.createElement('a');
  deliveryLink.textContent = 'डिलीवरी पता दें';
  deliveryBox.append(deliveryLink);
  status.after(deliveryBox);

  async function showDeliveryLink(session, current) {
    try {
      const response = await fetch(config.url + '/functions/v1/kgn-chat-checkout?form=delivery-link', {
        method: 'POST', cache: 'no-store',
        headers: {Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json'},
        body: JSON.stringify({order: orderId}),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (current !== request || data.address_required !== true) return;
      const target = new URL(data.url, location.href);
      const expected = new URL('./whatsapp-delivery.html', location.href);
      if (target.origin !== expected.origin || target.pathname !== expected.pathname || !target.hash) return;
      deliveryLink.href = target.href;
      deliveryLink.textContent = data.billing_required && !data.delivery_required ? 'बिलिंग जानकारी दें' : 'डिलीवरी पता दें';
      deliveryBox.hidden = false;
      if (openDelivery) location.replace(target.href);
    } catch {
      // The receipt remains available if the address service is temporarily unreachable.
    }
  }

  function showSignIn(show) {
    signIn.hidden = !show;
  }

  async function verifiedPng(base64, expectedHash) {
    if (typeof base64 !== 'string' || base64.length > 1400000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || !/^[0-9a-f]{64}$/.test(expectedHash || '')) throw new Error('Invalid signer asset');
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const png = [137,80,78,71,13,10,26,10];
    if (bytes.length > 1048576 || bytes.length < 8 || !png.every((b,i) => bytes[i] === b)) throw new Error('Invalid PNG');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2,'0')).join('');
    if (hash !== expectedHash) throw new Error('Signer asset hash mismatch');
    return 'data:image/png;base64,' + base64;
  }

  function showReceipt(order) {
    window.KGNCompositionBill.render(order);
    byId('receiptOrderDate')?.remove();
    const orderDate = order.order_date;
    if (typeof orderDate === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(orderDate)) {
      const calendarDate = new Date(orderDate + 'T00:00:00Z');
      if (Number.isFinite(calendarDate.getTime()) && calendarDate.toISOString().slice(0, 10) === orderDate) {
        const date = document.createElement('time');
        date.dateTime = orderDate;
        date.textContent = orderDate;
        const row = document.createElement('p');
        row.id = 'receiptOrderDate';
        row.className = 'small';
        row.append('ऑर्डर की तारीख: ', date);
        byId('orderId').closest('p').after(row);
      }
    }
    paymentVerified = order.payment_verified === true;
    byId('paidMark').hidden = !paymentVerified;
    status.textContent = '';
    receipt.hidden = false;
  }

  async function loadReceipt() {
    const current = ++request;
    loadingReceipt = true;
    deliveryBox.hidden = true;
    deliveryLink.removeAttribute('href');
    paymentVerified = false;
    receipt.hidden = true;
    issuedReceipt = false;
    downloadButton.hidden = true;
    window.KGNCompositionBill.clear();
    status.textContent = 'रसीद खोली जा रही है…';
    try {
      const { data: { session }, error: authError } = await client.auth.getSession();
      if (current !== request) return;
      if (authError) throw authError;
      ownerKnown = Boolean(session);
      if (!session) {
        showSignIn(true);
        status.textContent = 'जिस दुकानदार खाते से ऑर्डर किया था, उससे लॉगिन करें। फिर इस पेज पर लौटें।';
        return;
      }
      const { data, error } = await client.rpc(
        numberedOrder ? 'kgn_app_payment_receipt_number' : 'kgn_app_payment_receipt',
        numberedOrder ? {p_order_number: orderId} : {p_id: orderId}
      );
      if (current !== request) return;
      if (error) throw error;
      showSignIn(!data);
      if (data?.payment_verified === true && session.access_token) void showDeliveryLink(session, current);
      if (data?.bill_pending === true) {
        const reasons = {
          billing_profile_required: 'ग्राहक की बिलिंग जानकारी पूरी होना बाकी है।',
          hsn_required: 'कुछ प्रोडक्ट की HSN जानकारी पूरी होना बाकी है।',
          setup_disabled: 'दुकान की automatic billing व्यवस्था तैयार होना बाकी है।',
          signer_not_ready: 'बिल की मुहर और हस्ताक्षर तैयार होना बाकी है।',
          earlier_order: 'इस पुराने ऑर्डर का जारी बिल अभी उपलब्ध नहीं है।',
          order_not_eligible: 'इस ऑर्डर का बिल अभी जारी नहीं हुआ है।',
          order_data_invalid: 'ऑर्डर के बिलिंग विवरण की जाँच बाकी है।',
        };
        const number = String(data.order_number ?? '');
        const reference = /^[1-9][0-9]{4,14}$/.test(number) ? 'ऑर्डर ' + number + ': ' : '';
        const reason = Object.hasOwn(reasons, data.reason) ? reasons[data.reason] : 'बिल अभी तैयार नहीं है। थोड़ी देर बाद फिर देखें।';
        status.textContent = reference + reason;
      } else if (data) {
        if (data.bill_issued === true) {
          const marks = await client.rpc('kgn_read_bill_signer_assets', {p_reference: orderId});
          if (current !== request) return;
          if (marks.error || !marks.data || marks.data.version !== data.supplier?.signer_version) throw new Error('Signer assets unavailable');
          const [signature, stamp] = await Promise.all([verifiedPng(marks.data.signature_png, data.supplier.signature_sha256), verifiedPng(marks.data.stamp_png, data.supplier.stamp_sha256)]);
          if (current !== request) return;
          showReceipt(data);
          byId('issuerSignature').setAttribute('src', signature);
          byId('issuerStamp').setAttribute('src', stamp);
          byId('issuerMarks').hidden = false;
          issuedReceipt = true;
          downloadButton.hidden = !paymentVerified;
          if (paymentVerified) byId('print').textContent = 'बिल प्रिंट करें';
        } else showReceipt(data);
      }
      else status.textContent = 'इस खाते के लिए बिल / भुगतान विवरण उपलब्ध नहीं है। अपने ऑर्डर वाले खाते से लॉगिन करें।';
    } catch {
      if (current !== request) return;
      issuedReceipt = false;
      receipt.hidden = true;
      window.KGNCompositionBill.clear();
      showSignIn(true);
      status.textContent = 'रसीद लोड नहीं हो सकी। फिर से कोशिश करें।';
    } finally {
      if (current === request) loadingReceipt = false;
    }
  }

  function waitForImage(img) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.removeEventListener('load', loaded);
        img.removeEventListener('error', failed);
        if (error) reject(error);
        else resolve();
      };
      const loaded = () => finish(img.naturalWidth > 0 ? null : new Error('Image is unavailable'));
      const failed = () => finish(new Error('Image could not load'));
      if (!img.getAttribute('src')) {
        failed();
        return;
      }
      timer = setTimeout(failed, 10000);
      if (typeof img.decode === 'function') {
        Promise.resolve().then(() => img.decode()).then(loaded, failed);
      } else if (img.complete) {
        loaded();
      } else {
        img.addEventListener('load', loaded, {once: true});
        img.addEventListener('error', failed, {once: true});
      }
    });
  }

  async function downloadIssuedPdf() {
    if (downloadButton.disabled || !issuedReceipt || !paymentVerified || receipt.hidden) return;
    const current = request;
    downloadButton.disabled = true;
    try {
      const {data: {session}} = await client.auth.getSession();
      if (!session?.access_token) throw new Error('Sign-in required');
      const response = await fetch(config.url + '/functions/v1/kgn-bill-pdf', {
        method: 'POST',
        headers: {Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json'},
        body: JSON.stringify({order: orderId}),
      });
      if (!response.ok || response.headers.get('Content-Type') !== 'application/pdf') {
        throw new Error('Issued PDF unavailable');
      }
      const pdf = await response.blob();
      if (current !== request || receipt.hidden) return;
      const url = URL.createObjectURL(pdf);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'KGN-Bill-' + byId('billNo').textContent.trim() + '.pdf';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      status.textContent = '';
    } catch {
      if (current === request) status.textContent = 'बिल PDF डाउनलोड नहीं हो सकी। फिर से कोशिश करें।';
    } finally {
      downloadButton.disabled = false;
    }
  }

  async function printReceipt() {
    if (printing || receipt.hidden) return;
    const current = request;
    const button = byId('print');
    printing = true;
    button.disabled = true;
    status.textContent = 'मुहर और हस्ताक्षर तैयार हो रहे हैं…';
    try {
      if (issuedReceipt) await Promise.all([waitForImage(byId('issuerStamp')), waitForImage(byId('issuerSignature'))]);
      if (current !== request || receipt.hidden) return;
      status.textContent = '';
      window.print();
    } catch {
      if (current !== request || receipt.hidden) return;
      status.textContent = 'मुहर या हस्ताक्षर लोड नहीं हुए। इंटरनेट जाँचें, पेज दोबारा खोलें और प्रिंट करें।';
    } finally {
      printing = false;
      button.disabled = false;
    }
  }

  function refreshUnpaidBill() {
    if (!document.hidden && ownerKnown && !loadingReceipt && !printing && !paymentVerified) return loadReceipt();
  }
  window.addEventListener('focus', refreshUnpaidBill);
  document.addEventListener('visibilitychange', refreshUnpaidBill);
  window.setInterval(refreshUnpaidBill, 60000);

  byId('retry').onclick = loadReceipt;
  byId('print').onclick = printReceipt;
  client.auth.onAuthStateChange(event => {
    if (['SIGNED_IN', 'SIGNED_OUT', 'INITIAL_SESSION'].includes(event)) {
      ++request;
      ownerKnown = false;
      deliveryBox.hidden = true;
      deliveryLink.removeAttribute('href');
      paymentVerified = false;
      issuedReceipt = false;
      receipt.hidden = true;
      window.KGNCompositionBill.clear();
      status.textContent = '';
      setTimeout(loadReceipt, 0);
    }
  });
})();
