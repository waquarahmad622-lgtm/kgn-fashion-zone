(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const status = byId('status');
  const receipt = byId('receipt');
  const signIn = byId('signIn');
  const orderId = new URLSearchParams(location.search).get('order') || '';
  const config = window.KGN_CLOUD_CONFIG;
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(orderId)) {
    status.textContent = 'इस रसीद का ऑर्डर नंबर सही नहीं है।';
    return;
  }
  if (!config || !window.supabase) {
    status.textContent = 'रसीद लोड नहीं हो सकी। पेज दोबारा खोलें।';
    return;
  }

  const client = window.supabase.createClient(config.url, config.publishableKey, {
    auth: {storageKey: 'kgn-retailer-session-v41', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false}
  });
  const rupees = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'});
  const paidDate = new Intl.DateTimeFormat('hi-IN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata'
  });
  const money = paise => rupees.format(paise / 100);
  let request = 0;

  function showSignIn(show) {
    signIn.hidden = !show;
  }

  function showReceipt(order) {
    byId('orderId').textContent = order.order_number ?? order.id;
    byId('paidAt').textContent = paidDate.format(new Date(order.paid_at));
    const lines = order.items.map(item => {
      const row = document.createElement('tr');
      const title = [item.name_hi || item.name, item.sku].filter(Boolean).join(' · ');
      for (const value of [title, item.size, item.quantity, money(item.rate_paise), money(item.rate_paise * item.quantity)]) {
        row.insertCell().textContent = value;
      }
      return row;
    });
    byId('items').replaceChildren(...lines);
    byId('subtotal').textContent = money(order.subtotal_paise);
    byId('shipping').textContent = order.delivery_payment === 'courier_collect'
      ? 'कूरियर को अलग से दें' : money(order.shipping_paise);
    byId('total').textContent = money(order.subtotal_paise + order.shipping_paise);
    status.textContent = '';
    receipt.hidden = false;
  }

  async function loadReceipt() {
    const current = ++request;
    receipt.hidden = true;
    byId('items').replaceChildren();
    status.textContent = 'रसीद खोली जा रही है…';
    try {
      const { data: { session }, error: authError } = await client.auth.getSession();
      if (current !== request) return;
      if (authError) throw authError;
      if (!session) {
        showSignIn(true);
        status.textContent = 'जिस दुकानदार खाते से ऑर्डर किया था, उससे लॉगिन करें। फिर इस पेज पर लौटें।';
        return;
      }
      const { data, error } = await client.rpc('kgn_app_payment_receipt', {p_id: orderId});
      if (current !== request) return;
      if (error) throw error;
      showSignIn(!data);
      if (data) showReceipt(data);
      else status.textContent = 'इस खाते के लिए भुगतान रसीद उपलब्ध नहीं है। अपने ऑर्डर वाले खाते से लॉगिन करें।';
    } catch {
      if (current !== request) return;
      showSignIn(true);
      status.textContent = 'रसीद लोड नहीं हो सकी। फिर से कोशिश करें।';
    }
  }

  byId('retry').onclick = loadReceipt;
  byId('print').onclick = () => window.print();
  client.auth.onAuthStateChange(event => {
    if (['SIGNED_IN', 'SIGNED_OUT', 'INITIAL_SESSION'].includes(event)) setTimeout(loadReceipt, 0);
  });
})();
