(() => {
  'use strict';
  const endpoint = 'https://vmvyubzpuncasirgjptn.supabase.co/functions/v1/kgn-chat-checkout?form=delivery';
  const token = location.hash.slice(1) || new URLSearchParams(location.search).get('delivery_token') || '';
  const form = document.getElementById('deliveryForm');
  const status = document.getElementById('deliveryStatus');
  const button = form.querySelector('button[type=submit]');
  const delivery = document.getElementById('deliveryFields');
  const billing = document.getElementById('billingFields');
  const taxRow = document.getElementById('taxIdRow');
  form.elements.registration.addEventListener('change', () => {
    const registered = ['gstin', 'uin'].includes(form.elements.registration.value);
    taxRow.hidden = !registered;
    form.elements.taxId.disabled = !registered;
    form.elements.taxId.required = registered;
  });
  if (!/^[0-9a-f-]{36}\.\d{13}\.[0-9a-f]{64}$/i.test(token)) {
    status.textContent = 'इस ऑर्डर का फ़ॉर्म खोलने के लिए WhatsApp पर «डिलीवरी पता» भेजें।';
    return;
  }
  history.replaceState(null, '', location.pathname);
  async function checkPayment(attempts = 0) {
    status.textContent = 'भुगतान की पुष्टि जाँची जा रही है…';
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, check: true }),
      });
      if (response.status === 202 && attempts < 10) {
        setTimeout(() => checkPayment(attempts + 1), 3000);
        return;
      }
      const result = await response.json();
      status.textContent = response.status === 202
        ? 'भुगतान की पुष्टि अभी नहीं मिली। पुष्टि आने पर WhatsApp पर «डिलीवरी पता» भेजें।'
        : result.message;
      delivery.hidden = delivery.disabled = result.delivery_required === false;
      billing.hidden = billing.disabled = result.billing_required !== true;
      if (delivery.disabled && !billing.disabled) document.querySelector('h1').textContent = 'बिलिंग जानकारी';
      form.hidden = response.status !== 200;
    } catch {
      status.textContent = 'भुगतान की पुष्टि नहीं जाँच पाए। WhatsApp पर «डिलीवरी पता» फिर भेजें।';
    }
  }
  void checkPayment();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = 'जानकारी सेव हो रही है…';
    try {
      const values = new FormData(form);
      const address = delivery.disabled ? null : {
        mobile: values.get('mobile'), address: values.get('address'), city: values.get('city'), pin: values.get('pin'),
      };
      const billingDetails = billing.disabled ? null : {
        name: values.get('billingName'), address: values.get('billingAddress'), registration: values.get('registration'),
        tax_id: values.get('taxId'), state_code: values.get('stateCode'), confirmed: values.has('billingConfirmed'),
      };
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, address, billing: billingDetails }),
      });
      const result = await response.json();
      status.textContent = result.message;
      if (response.ok) {
        form.reset();
        form.hidden = true;
      }
    } catch {
      status.textContent = 'पता सेव नहीं हुआ। कनेक्शन जाँचकर फिर कोशिश करें।';
    } finally {
      button.disabled = false;
    }
  });
})();
