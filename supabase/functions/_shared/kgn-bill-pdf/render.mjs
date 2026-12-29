// Render only immutable issued bills with verified payment. The caller supplies assets
// from the same signer version as the issued snapshot.
import {PDFDocument, PageSizes, rgb} from 'npm:pdf-lib@1.17.1';

const hsnCode = /^[0-9]{4}(?:[0-9]{2}){0,2}$/;
const lineAmount = new Intl.NumberFormat('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const paidDate = new Intl.DateTimeFormat('en-IN', {timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'});
const graphemes = new Intl.Segmenter('hi', {granularity: 'grapheme'});
const devanagari = /\p{Script=Devanagari}/u;
const tint = rgb(0.10, 0.24, 0.20);
const pale = rgb(0.92, 0.95, 0.93);
const margin = 42;
const [width, height] = PageSizes.A4;

export async function renderBillPdf(bill, assets) {
  const data = validateBill(bill);
  const [stampBytes, signatureBytes] = await Promise.all([
    verifiedMark(assets.stamp, bill.supplier.stamp_sha256),
    verifiedMark(assets.signature, bill.supplier.signature_sha256)
  ]);

  const pdf = await PDFDocument.create({updateMetadata: false});
  pdf.setTitle('Bill of Supply ' + data.number);
  pdf.setAuthor(bill.supplier.name);
  pdf.setCreationDate(new Date(bill.paid_at));
  pdf.setModificationDate(new Date(bill.paid_at));
  pdf.registerFontkit(assets.fontkit);
  const latin = await pdf.embedFont(assets.latinFont);
  const hindi = assets.fontkit.create(assets.hindiFont);
  const stamp = await pdf.embedPng(stampBytes);
  const signature = await pdf.embedPng(signatureBytes);
  const coverage = new Map([[latin, new Set(latin.getCharacterSet())], [hindi, new Set(hindi.characterSet)]]);

  function runs(text) {
    const segments = [];
    for (const {segment} of graphemes.segment(text)) {
      const font = devanagari.test(segment) ? hindi : latin;
      for (const letter of segment) {
        if (!coverage.get(font).has(letter.codePointAt(0)) && !/[\u200C\u200D]/u.test(letter)) {
          throw new Error('Unsupported bill text');
        }
      }
      const last = segments.at(-1);
      if (last?.font === font) last.text += segment;
      else segments.push({font, text: segment});
    }
    return segments;
  }

  const runWidth = (part, size) => part.font === latin
    ? latin.widthOfTextAtSize(part.text, size)
    : hindi.layout(part.text).advanceWidth * size / hindi.unitsPerEm;
  const measure = (text, size) => runs(text).reduce((sum, part) => sum + runWidth(part, size), 0);
  let page, y;
  function write(text, x, at, size = 10) {
    for (const part of runs(text)) {
      if (part.font === latin) {
        page.drawText(part.text, {x, y: at, size, font: latin, color: tint});
        x += runWidth(part, size);
        continue;
      }
      // Fontkit positions conjuncts and combining marks. Draw the shaped glyph outlines
      // because PDF-lib's text operator omits per-glyph mark offsets.
      const layout = hindi.layout(part.text);
      const scale = size / hindi.unitsPerEm;
      let pen = x;
      for (const [i, glyph] of layout.glyphs.entries()) {
        const position = layout.positions[i];
        const path = glyph.path.scale(1, -1).toSVG();
        if (path) page.drawSvgPath(path, {
          x: pen + position.xOffset * scale, y: at + position.yOffset * scale, scale, color: tint
        });
        pen += position.xAdvance * scale;
      }
      x = pen;
    }
  }

  function wrap(value, limit, size) {
    const lines = [];
    for (const paragraph of value.split('\n')) {
      let row = '';
      for (const word of paragraph.trim().split(/\s+/u)) {
        const combined = row ? row + ' ' + word : word;
        if (measure(combined, size) <= limit) {
          row = combined;
          continue;
        }
        if (row) lines.push(row);
        row = '';
        for (const {segment} of graphemes.segment(word)) {
          if (row && measure(row + segment, size) > limit) {
            lines.push(row);
            row = '';
          }
          row += segment;
        }
      }
      lines.push(row);
    }
    return lines;
  }

  function newPage() {
    page = pdf.addPage(PageSizes.A4);
    y = height - margin;
    write(bill.supplier.name, margin, y, 16);
    y -= 21;
    write('BILL OF SUPPLY  |  ' + data.number, margin, y, 12);
    y -= 23;
  }

  function paragraph(text, size = 10) {
    for (const line of wrap(text, width - margin * 2, size)) {
      if (y < margin + 15) newPage();
      write(line, margin, y, size);
      y -= 15;
    }
  }

  function tableHeader() {
    page.drawRectangle({x: margin, y: y - 6, width: width - margin * 2, height: 19, color: pale});
    for (const [label, x] of [['Product / HSN', margin + 4], ['Qty', 325], ['Rate (INR)', 375], ['Amount (INR)', 465]]) {
      write(label, x, y, 9);
    }
    y -= 23;
  }

  newPage();
  paragraph(bill.supplier.address);
  paragraph('Supplier GSTIN: ' + bill.supplier.gstin);
  paragraph('Order date: ' + bill.order_date + '    |    Bill issue date: ' + bill.issue_date);
  paragraph('Payment verified: ' + paidDate.format(data.paidAt));
  y -= 7;
  paragraph('Bill to: ' + bill.recipient.name);
  paragraph(bill.recipient.address);
  paragraph('Recipient registration: ' + bill.recipient.gstin + '    |    Billing state code: ' + bill.billing_state_code);
  paragraph('Ship to: ' + (bill.delivery_recipient.pending ? 'Address pending' :
    [bill.delivery_recipient.address, bill.delivery_recipient.city, bill.delivery_recipient.pincode].filter(Boolean).join(', ')));
  y -= 10;
  tableHeader();

  for (const item of data.lines) {
    const description = wrap(item.description, 265, 9);
    const hsnLines = item.hsn.flatMap(code => wrap(code, 265, 9));
    const rows = [...description, ...hsnLines];
    const cost = rows.length * 13 + 8;
    if (y - cost < margin) {
      newPage();
      tableHeader();
    }
    write(String(item.quantity), 325, y, 9);
    write(lineAmount.format(item.rate / 100), 375, y, 9);
    write(lineAmount.format(item.amount / 100), 465, y, 9);
    for (const line of rows) {
      if (y < margin + 13) {
        newPage();
        tableHeader();
      }
      write(line, margin + 4, y, 9);
      y -= 13;
    }
    y -= 8;
  }

  if (y < margin + 170) newPage();
  paragraph('Merchandise subtotal: INR ' + lineAmount.format(bill.subtotal_paise / 100), 11);
  paragraph('Courier charges payable separately to the courier.');
  paragraph('Total paid: INR ' + lineAmount.format(bill.subtotal_paise / 100), 12);
  paragraph('Balance due for merchandise: INR 0.00');
  paragraph('Composition taxable person, not eligible to collect tax on supplies.');
  y -= 10;
  const stampSize = stamp.scaleToFit(58, 60);
  const signatureSize = signature.scaleToFit(117, 60);
  page.drawImage(stamp, {x: margin, y: y - 60, ...stampSize});
  page.drawImage(signature, {x: margin + 83, y: y - 60, ...signatureSize});
  write('Authorised stamp and signature', margin, y - 75);
  return pdf.save();
}

function validateBill(bill) {
  const number = String(bill?.order_number ?? '');
  const paidAt = new Date(bill?.paid_at ?? NaN);
  const validDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
  };
  if (bill?.bill_issued !== true || bill?.payment_verified !== true || bill.payment_status !== 'paid' ||
    !/^[1-9]\d{4,14}$/.test(number) || !validDate(bill.order_date) || !validDate(bill.issue_date) ||
    !Number.isFinite(+paidAt) || bill.payment_method !== 'online' ||
    bill.delivery_payment !== 'courier_collect' || bill.shipping_paise !== 0 ||
    !bill.supplier?.name || !bill.supplier.address || !bill.supplier.gstin ||
    !bill.recipient?.name || !bill.recipient.address || !bill.recipient.gstin ||
    !/^\d{2}$/.test(bill.billing_state_code ?? '') || bill.billing_state_code !== bill.recipient.state_code ||
    !(bill.delivery_recipient?.pending === true || bill.delivery_recipient?.address) ||
    !Array.isArray(bill.items) || !bill.items.length || bill.items.length > 30) {
    throw new Error('Incomplete verified bill');
  }
  let subtotal = 0;
  let hasParts = false;
  const lines = bill.items.map(item => {
    const {quantity, rate_paise: rate} = item;
    const amount = quantity * rate;
    const description = [item.name_hi || item.name, item.sku, item.size].filter(Boolean).join(' / ').trim();
    if (!description || ![quantity, rate, amount].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error('Invalid bill item');
    }
    let hsn;
    if (Array.isArray(item.hsn_parts) && item.hsn_parts.length && !item.hsn) {
      hasParts = true;
      hsn = item.hsn_parts.map(part => {
        if (!part.name || !hsnCode.test(part.hsn) || !Number.isSafeInteger(part.count) || part.count < 1) {
          throw new Error('Invalid component HSN');
        }
        return part.name + ': HSN ' + part.hsn + ' x ' + part.count + ' per unit';
      });
    } else {
      if (!hsnCode.test(item.hsn) || item.hsn_parts != null) throw new Error('Missing item HSN');
      hsn = ['HSN ' + item.hsn];
    }
    subtotal += amount;
    return {description, quantity, rate, amount, hsn};
  });
  if (!Number.isSafeInteger(subtotal) || subtotal !== bill.subtotal_paise ||
    bill.template_version !== (hasParts ? 'composition-v2' : 'composition-v1')) {
    throw new Error('Bill totals or version do not match the issued snapshot');
  }
  return {number, paidAt, lines};
}

async function verifiedMark(bytes, expectedHash) {
  if (!(bytes instanceof Uint8Array) || bytes.length > 1048576 ||
    ![137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value) ||
    !/^[a-f0-9]{64}$/.test(expectedHash ?? '')) {
    throw new Error('Invalid bill mark');
  }
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== expectedHash) throw new Error('Bill mark differs from issued snapshot');
  return bytes;
}
