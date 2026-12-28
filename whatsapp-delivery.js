(() => {
  'use strict';
  const endpoint = 'https://vmvyubzpuncasirgjptn.supabase.co/functions/v1/kgn-chat-checkout?form=delivery';
  const token = location.hash.slice(1) || new URLSearchParams(location.search).get('delivery_token') || '';
  const form = document.getElementById('deliveryForm');
  const status = document.getElementById('deliveryStatus');
  const button = form.querySelector('button[type=submit]');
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
    status.textContent = 'डिलीवरी पता सेव हो रहा है…';
    try {
      const address = Object.fromEntries(new FormData(form));
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, address }),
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
