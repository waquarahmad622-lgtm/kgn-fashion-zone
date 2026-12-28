(() => {
  'use strict';

  const tab = document.querySelector('[aria-controls="kgnAdminPromotions"]');
  if (!tab) return;

  const offers = $('kgnOfferForm');
  const notice = $('kgnNoticeForm');
  const picker = offers.elements.product;
  const add = $('kgnAddOffer');
  let selected = new Set();
  let offerRates = {};
  let sections = {};
  let generation = 0;
  let pendingSaves = 0;
  const reload = $('kgnReloadPromotions');

  function productLabel(id) {
    const product = products.find(item => item.id === id);
    if (!product) return 'प्रोडक्ट उपलब्ध नहीं है';
    return [product.sku, product.name_hi || product.name_en,
      product.published ? '' : 'अप्रकाशित'].filter(Boolean).join(' · ');
  }

  function catalogueRates(product) {
    if (!product || !product.published || product.unit !== 'piece' || !product.size_options?.length) return [];
    const values = product.size_options.map(size => Number(product.size_rates?.[size]));
    return values.every(value => Number.isFinite(value) && value > 0) ? values : [];
  }

  function toPaise(value) {
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return 0;
    return Math.round(Number(value) * 100);
  }

  function paintOffers() {
    const list = $('kgnOfferList');
    picker.replaceChildren(new Option('प्रोडक्ट चुनें', ''));
    for (const product of products) {
      if (catalogueRates(product).length && !selected.has(product.id)) {
        picker.add(new Option(productLabel(product.id), product.id));
      }
    }
    add.disabled = !picker.value;
    list.replaceChildren();
    for (const id of selected) {
      const row = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = productLabel(id);
      const price = document.createElement('input');
      price.type = 'number';
      price.min = '0.01';
      price.step = '0.01';
      price.inputMode = 'decimal';
      price.value = offerRates[id] || '';
      price.placeholder = '₹ प्रति पीस';
      price.oninput = () => { offerRates[id] = price.value; };
      const rate = document.createElement('label');
      rate.append('ऑफ़र रेट (₹/पीस)', price);
      const rates = catalogueRates(products.find(item => item.id === id));
      if (rates.length) {
        const bounds = document.createElement('small');
        const lower = Math.min(...rates), upper = Math.max(...rates);
        bounds.textContent = 'मौजूदा रेट ₹' + lower + (upper === lower ? '' : '–₹' + upper);
        rate.append(bounds);
      }
      price.setAttribute('aria-label', productLabel(id) + ' का ऑफ़र रेट');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ghost';
      remove.textContent = 'ऑफ़र से हटाएँ';
      remove.setAttribute('aria-label', label.textContent + ' को ऑफ़र से हटाएँ');
      remove.onclick = () => {
        selected.delete(id);
        delete offerRates[id];
        if (!selected.size) offers.elements.visible.checked = false;
        paintOffers();
      };
      row.append(label, rate, remove);
      list.append(row);
    }
  }

  function setEnabled(form, enabled) {
    form.querySelector('fieldset').disabled = !enabled;
  }

  async function load() {
    const userId = sessionUser?.id;
    if (!userId || !db) return;
    const request = ++generation;
    const feedback = $('kgnPromotionLoadState');
    feedback.textContent = 'जानकारी लोड हो रही है…';
    setEnabled(offers, false);
    setEnabled(notice, false);
    try {
      const [{ data, error }, prices] = await Promise.all([
        db.from('kgn_storefront_promotions').select('section,visible,product_ids,title,body,revision'),
        db.from('kgn_storefront_offer_rates').select('rates').eq('singleton', true).single()
      ]);
      if (request !== generation || sessionUser?.id !== userId) return;
      if (error || prices.error) throw error || prices.error;
      const next = Object.fromEntries((data || []).map(row => [row.section, row]));
      if (!next.offers || !next.notice) throw new Error('Missing promotion settings');
      sections = next;
      selected = new Set(sections.offers.product_ids);
      offerRates = Object.fromEntries(Object.entries(prices.data.rates)
        .map(([id, amount]) => [id, String(Number(amount) / 100)]));
      offers.elements.visible.checked = sections.offers.visible;
      notice.elements.visible.checked = sections.notice.visible;
      notice.elements.noticeTitle.value = sections.notice.title;
      notice.elements.noticeBody.value = sections.notice.body;
      paintOffers();
      setEnabled(offers, true);
      setEnabled(notice, true);
      feedback.textContent = '';
    } catch {
      if (request === generation) feedback.textContent = 'सेटिंग लोड नहीं हुई। फिर से लोड करें।';
    }
  }

  async function save(section, form, values) {
    const state = sections[section];
    const feedback = form.querySelector('[role="status"]');
    const userId = sessionUser?.id;
    if (!state || !userId) return;
    const request = generation;
    setEnabled(form, false);
    feedback.textContent = 'सेव हो रहा है…';
    pendingSaves++;
    reload.disabled = true;
    try {
      const { data, error } = await (section === 'offers'
        ? db.rpc('kgn_save_storefront_offer', {
          p_product_ids: values.product_ids, p_visible: values.visible,
          p_rates: values.rates, p_revision: state.revision
        }).maybeSingle()
        : db.from('kgn_storefront_promotions').update({ ...values, revision: state.revision + 1 })
          .eq('section', section).eq('revision', state.revision)
          .select('section,visible,product_ids,title,body,revision').maybeSingle());
      if (request !== generation || sessionUser?.id !== userId) return;
      if (error) throw error;
      if (!data) {
        feedback.textContent = 'सेटिंग बदल चुकी है। फिर से लोड करें और बदलाव दोबारा करें।';
        return;
      }
      sections[section] = data;
      feedback.textContent = data.visible ? 'सेव हुआ · ग्राहक ऐप में दिखेगा।' : 'सेव हुआ · ग्राहक ऐप से छिपा है।';
    } catch {
      if (request === generation) feedback.textContent = 'सेव नहीं हुआ। कनेक्शन जाँचें और फिर कोशिश करें।';
    } finally {
      pendingSaves--;
      reload.disabled = pendingSaves > 0;
      if (request === generation && sessionUser?.id === userId) setEnabled(form, true);
    }
  }

  tab.addEventListener('click', () => {
    if (!Object.keys(sections).length) load();
    else paintOffers();
  });
  reload.onclick = () => {
    for (const form of [offers, notice]) form.querySelector('[role="status"]').textContent = '';
    load();
  };
  $('logoutBtn').addEventListener('click', () => {
    generation++;
    sections = {};
    selected.clear();
    offerRates = {};
    for (const form of [offers, notice]) {
      form.reset();
      form.querySelector('[role="status"]').textContent = '';
      setEnabled(form, false);
    }
    paintOffers();
  });
  picker.onchange = () => { add.disabled = !picker.value; };
  add.onclick = () => {
    const product = products.find(item => item.id === picker.value && catalogueRates(item).length);
    if (!product) return;
    selected.add(product.id);
    paintOffers();
  };
  offers.onsubmit = event => {
    event.preventDefault();
    const visible = offers.elements.visible.checked;
    const feedback = offers.querySelector('[role="status"]');
    const rates = {};
    if (visible && !selected.size) {
      feedback.textContent = 'दिखाने के लिए कम से कम एक प्रकाशित प्रोडक्ट जोड़ें।';
      return;
    }
    for (const id of selected) {
      const amount = toPaise(offerRates[id] || '');
      const normal = catalogueRates(products.find(item => item.id === id));
      if (visible && (!amount || !normal.length || amount >= Math.round(Math.min(...normal) * 100))) {
        feedback.textContent = productLabel(id) + ' · ऑफ़र रेट हर साइज़ के मौजूदा रेट से कम रखें।';
        return;
      }
      if (amount) rates[id] = amount;
    }
    save('offers', offers, { visible, product_ids: [...selected], rates });
  };
  notice.onsubmit = event => {
    event.preventDefault();
    const visible = notice.elements.visible.checked;
    const title = notice.elements.noticeTitle.value.trim();
    const body = notice.elements.noticeBody.value.trim();
    if (visible && (!title || !body)) {
      notice.querySelector('[role="status"]').textContent = 'सूचना दिखाने के लिए शीर्षक और संदेश भरें।';
      return;
    }
    save('notice', notice, { visible, title, body });
  };
})();
