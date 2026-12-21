(() => {
  'use strict';

  // Presentation only. Reading/printing a receipt does not issue a statutory bill.
  const missing = 'दर्ज नहीं है';
  const byId = id => document.getElementById(id);
  const money = paise => new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'}).format(paise / 100);
  const paidDate = new Intl.DateTimeFormat('hi-IN', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata'});
  const ones = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function integer(value, label, minimum = 0) {
    if (!Number.isSafeInteger(value) || value < minimum) throw new Error('Invalid ' + label);
    return value;
  }

  function words(value) {
    if (value < 20) return ones[value];
    if (value < 100) return tens[Math.floor(value / 10)] + (value % 10 ? ' ' + ones[value % 10] : '');
    for (const [scale, label] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']]) {
      if (value >= scale) return words(Math.floor(value / scale)) + ' ' + label + (value % scale ? ' ' + words(value % scale) : '');
    }
  }

  function amountInWords(paise) {
    integer(paise, 'amount');
    return words(Math.floor(paise / 100)) + ' Rupees' + (paise % 100 ? ' and ' + words(paise % 100) + ' Paise' : '') + ' Only';
  }

  function text(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : missing;
  }

  function componentHsn(item) {
    if (item.hsn_parts == null) return null;
    const parts = item.hsn_parts, names = new Set();
    if (item.hsn != null || !Array.isArray(parts) || parts.length < 1 || parts.length > 8) {
      throw new Error('Invalid component HSN');
    }
    for (const part of parts) {
      if (!part || typeof part !== 'object' || Array.isArray(part) ||
        Object.keys(part).length !== 3 || Object.keys(part).some(key => !['name', 'hsn', 'count'].includes(key)) ||
        typeof part.name !== 'string' || part.name !== part.name.trim() ||
        Array.from(part.name).length < 2 || Array.from(part.name).length > 80 ||
        /[\u0000-\u001f\u007f-\u009f]/.test(part.name) ||
        typeof part.hsn !== 'string' || !/^[0-9]{4}(?:[0-9]{2}){0,2}$/.test(part.hsn) ||
        !Number.isSafeInteger(part.count) || part.count < 1 || part.count > 9 || names.has(part.name.toLowerCase())) {
        throw new Error('Invalid component HSN');
      }
      names.add(part.name.toLowerCase());
    }
    return parts;
  }

  function clear() {
    byId('paidMark').hidden = true;
    byId('paidAtRow').hidden = true;
    byId('issuerMarks').hidden = true;
    byId('issuerStamp').removeAttribute('src');
    byId('issuerSignature').removeAttribute('src');
    for (const id of ['orderId', 'billNo', 'issueDate', 'paidAt', 'paymentStatus', 'amountDue', 'recipientName', 'recipientAddress',
      'recipientGstin', 'deliveryAddress', 'totalQuantity', 'subtotal', 'shipping', 'total', 'totalWords']) {
      byId(id).textContent = '';
    }
    byId('items').replaceChildren();
    byId('billState').textContent = 'प्रारूप — अंतिम बिल नहीं';
    byId('billNotice').textContent = '';
    byId('billCaption').textContent = '';
    byId('print').textContent = 'प्रारूप प्रिंट करें / PDF सहेजें';
  }

  function render(order) {
    // Only the receipt's successful owner-only RPC path may show payment verification.
    byId('paidMark').hidden = true;
    if (!order || !Array.isArray(order.items) || !order.items.length) throw new Error('Missing receipt items');
    const subtotal = integer(order.subtotal_paise, 'subtotal', 1);
    const shipping = integer(order.shipping_paise, 'shipping');
    const total = integer(subtotal + shipping, 'total', 1);
    if (!['included', 'courier_collect'].includes(order.delivery_payment)) throw new Error('Invalid delivery payment');
    if (order.delivery_payment === 'courier_collect' && shipping !== 0) throw new Error('Courier amount is inconsistent');
    // A bill records the supply; payment confirmation is a separate server overlay.
    const verified = order.payment_verified === true;
    const paidAt = verified ? new Date(order.paid_at) : null;
    if (verified && (!order.paid_at || !Number.isFinite(paidAt.getTime()) || order.payment_status !== 'paid')) {
      throw new Error('Missing or inconsistent payment verification');
    }
    const paymentState = verified ? 'paid' : order.payment_status === 'unpaid' ? 'unpaid' : 'unknown';
    let sum = 0, quantity = 0, hasParts = false;
    const completeHsn = [];
    const rows = order.items.map((item, index) => {
      const qty = integer(item.quantity, 'quantity', 1);
      const rate = integer(item.rate_paise, 'rate', 1);
      const amount = integer(qty * rate, 'line amount', 1);
      sum = integer(sum + amount, 'item total', 1);
      quantity = integer(quantity + qty, 'total quantity', 1);
      const description = [item.name_hi || item.name, item.sku, item.size].filter(Boolean).join(' · ');
      const parts = componentHsn(item);
      hasParts = hasParts || parts !== null;
      const scalarHsn = typeof item.hsn === 'string' && /^[0-9]{4}(?:[0-9]{2}){0,2}$/.test(item.hsn) ? item.hsn : missing;
      const hsn = parts ? parts.map(part => `${part.name}: ${part.hsn} · ${part.count} प्रति यूनिट`).join('\n') : scalarHsn;
      completeHsn.push(parts !== null || scalarHsn !== missing);
      const row = document.createElement('tr');
      // Components describe this commercial unit; they never multiply its quantity or price.
      // The saved rate is the price actually charged. No new discount or tax is inferred.
      for (const [column, value] of [index + 1, description || missing, hsn, 'PCS', qty, money(rate), money(amount), '—', money(amount)].entries()) {
        const cell = row.insertCell();
        cell.textContent = value;
        if (parts && column === 2) cell.className = 'component-hsn';
      }
      return row;
    });
    if (sum !== subtotal) throw new Error('Receipt total does not match saved items');

    const issued = order.bill_issued === true;
    const issueDay = issued ? new Date(order.issue_date + 'T00:00:00Z') : null;
    if (issued && (order.template_version !== (hasParts ? 'composition-v2' : 'composition-v1') || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(order.issue_date || '') ||
      !Number.isFinite(issueDay.getTime()) || issueDay.toISOString().slice(0,10) !== order.issue_date ||
      !completeHsn.every(Boolean) ||
      !/^[0-9]{2}$/.test(order.billing_state_code || '') || order.recipient?.state_code !== order.billing_state_code ||
      order.supplier?.gstin !== '09AXKPA0346E1ZV' ||
      !order.recipient?.name || !order.recipient?.address || !order.recipient?.gstin ||
      !(order.delivery_recipient?.pending === true || order.delivery_recipient?.address))) {
      throw new Error('Incomplete issued bill');
    }
    const recipient = order.recipient && typeof order.recipient === 'object' ? order.recipient : {};
    const address = [recipient.address, recipient.city, recipient.pincode]
      .filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()).join(', ');
    const orderNumber = String(order.order_number ?? '');
    const billNumber = /^[1-9][0-9]{4,14}$/.test(orderNumber) ? orderNumber : '';
    byId('orderId').textContent = order.order_number ?? order.id;
    // User-selected common order/bill series; never allocate a number during a read.
    byId('billNo').textContent = billNumber;
    byId('issueDate').textContent = issued ? order.issue_date : '';
    byId('paidAt').textContent = verified ? paidDate.format(paidAt) : '';
    byId('paidAtRow').hidden = !verified;
    byId('paymentStatus').textContent = verified ? 'भुगतान सत्यापित' : paymentState === 'unpaid'
      ? (order.payment_method === 'cod' ? 'डिलीवरी पर भुगतान बाकी' : 'भुगतान बाकी') : 'भुगतान की पुष्टि उपलब्ध नहीं';
    byId('amountDue').textContent = paymentState === 'paid' ? money(0) : paymentState === 'unpaid' ? money(total) : 'पुष्टि उपलब्ध नहीं';
    if (issued && !billNumber) throw new Error('Missing issued bill number');
    byId('billState').textContent = issued ? 'जारी किया गया Bill of Supply' : 'प्रारूप — अंतिम बिल नहीं';
    byId('billNotice').textContent = issued ? 'मूल जारी रिकॉर्ड की प्रति · भुगतान की स्थिति अलग दिखाई गई है।' : 'बिल जारी करने की तारीख, लागू HSN और ग्राहक के billing/GST विवरण की पुष्टि बाकी है। नीचे भुगतान का विवरण मूल ऑर्डर से है।';
    byId('recipientName').textContent = text(recipient.name);
    byId('recipientAddress').textContent = address || missing;
    byId('recipientGstin').textContent = text(recipient.gstin);
    const delivery = issued ? order.delivery_recipient.pending === true ? 'डिलीवरी पता अभी देना बाकी है।'
      : [order.delivery_recipient.address, order.delivery_recipient.city, order.delivery_recipient.pincode].filter(Boolean).join(', ') : address;
    byId('deliveryAddress').textContent = delivery || missing;
    byId('billCaption').textContent = issued ? 'मूल बिल नंबर और जारी करने की तारीख पुनर्मुद्रण में नहीं बदलते।' : 'Bill No. और Order No. एक ही series में हैं। यह अंतिम जारी किया गया बिल नहीं है।';
    byId('print').textContent = issued ? 'बिल प्रिंट करें / PDF सहेजें' : 'प्रारूप प्रिंट करें / PDF सहेजें';
    byId('items').replaceChildren(...rows);
    byId('totalQuantity').textContent = quantity;
    byId('subtotal').textContent = money(subtotal);
    byId('shipping').textContent = order.delivery_payment === 'courier_collect' ? 'कूरियर को अलग से दें' : money(shipping);
    byId('total').textContent = money(total);
    byId('totalWords').textContent = amountInWords(total);
    // Drafts never show the authorised signature. Issued assets are loaded by owner-only RPC.
    byId('issuerMarks').hidden = true;
    byId('issuerStamp').removeAttribute('src');
    byId('issuerSignature').removeAttribute('src');
  }

  window.KGNCompositionBill = Object.freeze({render, clear, amountInWords});
})();
