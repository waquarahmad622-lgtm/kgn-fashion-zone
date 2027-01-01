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
  const savedDelivery = document.getElementById('savedDelivery');
  const savedDeliveryAddress = document.getElementById('savedDeliveryAddress');
  document.getElementById('editDelivery').addEventListener('click', () => {
    savedDelivery.hidden = true;
    delivery.hidden = false;
    button.textContent = 'जानकारी सेव करें';
    form.elements.address.focus();
  });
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
      const saved = result.saved_delivery;
      if (response.status === 200 && !delivery.disabled && saved &&
          typeof saved.address === 'string' && saved.address.trim().length >= 10 && saved.address.length <= 450 &&
          typeof saved.city === 'string' && saved.city.trim().length >= 2 && saved.city.length <= 100 &&
          /^([+]91)?[6-9][0-9]{9}$/.test(saved.phone) && /^[1-9][0-9]{5}$/.test(saved.pin)) {
        for (const [field, value] of Object.entries({mobile: saved.phone, address: saved.address, city: saved.city, pin: saved.pin})) {
          form.elements[field].value = value;
        }
        savedDeliveryAddress.textContent = saved.address + '\n' + saved.city + ' · ' + saved.pin + '\nमोबाइल: ' + saved.phone;
        savedDelivery.hidden = false;
        delivery.hidden = true;
        button.textContent = billing.disabled ? 'इसी पते पर भेजें' : 'पता और बिलिंग जानकारी सेव करें';
      }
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
