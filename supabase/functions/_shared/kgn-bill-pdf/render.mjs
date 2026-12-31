// Presentation of the immutable issued snapshot, shared by app downloads and WhatsApp.
// Match the existing composition-bill print sheet; never issue/reprice a bill here.
import {PDFDocument, PageSizes, StandardFonts, rgb} from 'npm:pdf-lib@1.17.1';

const hsnCode = /^[0-9]{4}(?:[0-9]{2}){0,2}$/;
const lineAmount = new Intl.NumberFormat('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const paidDate = new Intl.DateTimeFormat('hi-IN', {timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'});
const graphemes = new Intl.Segmenter('hi', {granularity: 'grapheme'});
const ink = rgb(0.09, 0.17, 0.23), blue = rgb(0.094, 0.23, 0.36);
const rule = rgb(0.60, 0.67, 0.73), pale = rgb(0.929, 0.953, 0.969);
const green = rgb(0.14, 0.36, 0.26), amber = rgb(0.38, 0.26, 0.075);
const [width, height] = PageSizes.A4;
const margin = 28.35, sheetWidth = width - 2 * margin;
const columns = [18, 146, 32, 26, 105, 45, 45, 45, sheetWidth - 462];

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
  // A WOFF web container is not a PDF FontFile2. Subsetting emits a real TrueType
  // font program. Disable optional Latin ligatures to preserve PDF text extraction.
  const latin = await pdf.embedFont(assets.latinFont, {subset: true, features: {liga: false}});
  const latinBold = await pdf.embedFont(assets.latinBoldFont || assets.latinFont, {subset: true, features: {liga: false}});
  const hindi = assets.fontkit.create(assets.hindiFont);
  const hindiBold = assets.fontkit.create(assets.hindiBoldFont || assets.hindiFont);
  const titleFont = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const stamp = await pdf.embedPng(stampBytes), signature = await pdf.embedPng(signatureBytes);
  const coverage = new Map([[latin, new Set(latin.getCharacterSet())], [latinBold, new Set(latinBold.getCharacterSet())],
    [hindi, new Set(hindi.characterSet)], [hindiBold, new Set(hindiBold.characterSet)]]);
  let page, top;
  const runCache = new Map(), layoutCache = new Map(), pathCache = new Map();
  function shaped(font, text) {
    if (!layoutCache.has(font)) layoutCache.set(font, new Map());
    const cache = layoutCache.get(font);
    if (!cache.has(text)) cache.set(text, font.layout(text));
    return cache.get(text);
  }

  function runs(value, bold = false) {
    const cacheKey = String(bold) + ':' + String(value);
    if (runCache.has(cacheKey)) return runCache.get(cacheKey);
    const result = [];
    for (const {segment} of graphemes.segment(String(value))) {
      const latinFace = bold ? latinBold : latin;
      const preferHindi = /[\p{Script=Devanagari}\u20B9]/u.test(segment) ||
        Array.from(segment).some(c => !coverage.get(latinFace).has(c.codePointAt(0)));
      const font = preferHindi ? (bold ? hindiBold : hindi) : latinFace;
      for (const c of segment) {
        if (!coverage.get(font).has(c.codePointAt(0)) && !/[\u200C\u200D]/u.test(c)) throw new Error('Unsupported bill text');
      }
      const last = result.at(-1);
      if (last?.font === font) last.text += segment;
      else result.push({font, text: segment});
    }
    runCache.set(cacheKey, result);
    return result;
  }
  const isLatin = font => font === latin || font === latinBold;
  const runWidth = (part, size) => isLatin(part.font) ? part.font.widthOfTextAtSize(part.text, size)
    : shaped(part.font, part.text).advanceWidth * size / part.font.unitsPerEm;
  const measure = (text, size, bold = false) => runs(text, bold).reduce((sum, part) => sum + runWidth(part, size), 0);
  function write(value, x, baseline, size = 9, bold = false, color = ink) {
    for (const part of runs(value, bold)) {
      if (isLatin(part.font)) {
        page.drawText(part.text, {x, y: height - baseline, size, font: part.font, color});
        x += runWidth(part, size);
      } else {
        // Retain Fontkit's shaped conjunct and mark offsets for Hindi and rupees.
        const layout = shaped(part.font, part.text), scale = size / part.font.unitsPerEm;
        for (const [i, glyph] of layout.glyphs.entries()) {
          const position = layout.positions[i];
          if (!pathCache.has(part.font)) pathCache.set(part.font, new Map());
          const outlines = pathCache.get(part.font);
          if (!outlines.has(glyph.id)) outlines.set(glyph.id, glyph.path.scale(1, -1).toSVG());
          const path = outlines.get(glyph.id);
          if (path) page.drawSvgPath(path, {x: x + position.xOffset * scale,
            y: height - baseline + position.yOffset * scale, scale, color});
          x += position.xAdvance * scale;
        }
      }
    }
  }
  function wrap(value, limit, size = 9, bold = false) {
    const lines = [];
    for (const paragraph of String(value).split('\n')) {
      let row = '';
      for (const word of paragraph.trim().split(/\s+/u)) {
        const combined = row ? row + ' ' + word : word;
        if (measure(combined, size, bold) <= limit) {row = combined; continue;}
        if (row) lines.push(row);
        row = '';
        for (const {segment} of graphemes.segment(word)) {
          if (row && measure(row + segment, size, bold) > limit) {lines.push(row); row = '';}
          row += segment;
        }
      }
      lines.push(row);
    }
    return lines;
  }
  function rect(x, y, w, h, color) {
    page.drawRectangle({x, y: height - y - h, width: w, height: h,
      ...(color ? {color} : {}), borderColor: rule, borderWidth: 0.5});
  }
  function line(x1, y1, x2, y2, color = rule) {
    page.drawLine({start: {x: x1, y: height - y1}, end: {x: x2, y: height - y2}, color, thickness: 0.5});
  }
  function centered(text, x, y, w, size, bold = false, color = ink) {
    write(text, x + (w - measure(text, size, bold)) / 2, y, size, bold, color);
  }
  function textLines(lines, x, y, size = 9, bold = false, leading = 13, color = ink) {
    lines.forEach((value, i) => write(value, x, y + i * leading, size, bold, color));
  }
  function newPage(continued = false) {
    page = pdf.addPage(PageSizes.A4); top = margin;
    rect(margin, top, sheetWidth, 22);
    centered('composition taxable person, not eligible to collect tax on supplies', margin, top + 14, sheetWidth, 7.5, true, blue);
    top += 22;
    const address = wrap(bill.supplier.address.replace('Khalilabad, Sant Kabir', 'Khalilabad,\nSant Kabir'), sheetWidth - 100, 7.5);
    const supplierHeight = 65 + Math.max(0, address.length - 2) * 11;
    rect(margin, top, sheetWidth, supplierHeight);
    if (bill.supplier.name === 'K.G.N. FASHION ZONE') {
      const titleSize = 23;
      page.drawText(bill.supplier.name, {x: (width - titleFont.widthOfTextAtSize(bill.supplier.name, titleSize)) / 2,
        y: height - top - 29, size: titleSize, font: titleFont, color: blue});
    } else centered(bill.supplier.name, margin, top + 27, sheetWidth, 17, true, blue);
    address.forEach((s, i) => centered(s, margin, top + 43 + i * 11, sheetWidth, 7.5));
    top += supplierHeight;
    rect(margin, top, sheetWidth, 22);
    write('GSTIN: ' + bill.supplier.gstin, margin + 8, top + 14, 8.5);
    centered('State: Uttar Pradesh · Code: 09', margin, top + 14, sheetWidth, 8.5);
    write('Mob.: 7905275441', width - margin - 100, top + 14, 8.5);
    top += 22;
    rect(margin, top, sheetWidth, 32, pale);
    write('BILL OF SUPPLY', margin + 8, top + 21, 15, true);
    const copy = continued ? 'Recipient copy / Continued' : 'प्राप्तकर्ता प्रति / Recipient copy';
    write(copy, width - margin - measure(copy, 9) - 8, top + 20, 9);
    top += 32;
    if (continued) {write('Bill No.: ' + data.number + ' | Order date: ' + bill.order_date, margin + 8, top + 17); top += 28;}
  }
  newPage();
  const half = sheetWidth / 2;
  rect(margin, top, half, 104); rect(margin + half, top, half, 104);
  write('Bill No.: ' + data.number, margin + 8, top + 19, 9, true);
  write('जारी करने की तारीख: ' + bill.issue_date, margin + 8, top + 36, 9);
  const right = margin + half + 8;
  write('Order No.: ' + data.number, right, top + 19, 9, true);
  write('ऑर्डर की तारीख: ' + bill.order_date, right, top + 36, 9);
  write('भुगतान: भुगतान सत्यापित', right, top + 53, 9);
  write('भुगतान की पुष्टि: ' + paidDate.format(data.paidAt), right, top + 70, 8.7);
  const paidText = 'PAID / भुगतान सत्यापित';
  rect(right, top + 79, measure(paidText, 9, true) + 12, 18);
  write(paidText, right + 6, top + 92, 9, true, green);
  top += 104;
  rect(margin, top, sheetWidth, 37, rgb(1, 0.976, 0.922));
  write('जारी किया गया Bill of Supply', margin + 8, top + 14, 9, true, amber);
  write('मूल जारी रिकॉर्ड की प्रति · भुगतान की स्थिति अलग दिखाई गई है।', margin + 8, top + 28, 7.5, false, amber);
  top += 37;
  const recipientAddress = [bill.recipient.address, bill.recipient.city, bill.recipient.pincode].filter(Boolean).join(', ');
  const deliveryAddress = bill.delivery_recipient.pending ? 'डिलीवरी पता अभी देना बाकी है।' :
    [bill.delivery_recipient.address, bill.delivery_recipient.city, bill.delivery_recipient.pincode].filter(Boolean).join(', ');
  const buyerLines = [...wrap(bill.recipient.name, half - 16), ...wrap(recipientAddress, half - 16),
    ...wrap('GSTIN / UIN: ' + bill.recipient.gstin, half - 16, 8.5)];
  const deliveryLines = [...wrap(deliveryAddress, half - 16), 'Transport / Vehicle: __________________', 'Date / Place of supply: ________________'];
  const partiesHeight = Math.max(96, 29 + Math.max(buyerLines.length, deliveryLines.length) * 13);
  rect(margin, top, half, partiesHeight); rect(margin + half, top, half, partiesHeight);
  write('ग्राहक / Billed to', margin + 8, top + 17, 10, true, blue);
  write('Delivery address / सामान पहुँचाने का पता', right, top + 17, 9.5, true, blue);
  textLines(buyerLines, margin + 8, top + 37); textLines(deliveryLines, right, top + 37);
  top += partiesHeight;

  function tableRow(cells, rowTop, rowHeight, head = false) {
    let x = margin;
    for (let i = 0; i < columns.length; i++) {
      const w = columns[i]; rect(x, rowTop, w, rowHeight, head ? pale : undefined);
      const rows = cells[i];
      rows.forEach((text, n) => {
        const size = head ? 7.1 : 8;
        const atX = i < 4 ? x + 3 : x + w - 3 - measure(text, size, head);
        write(text, atX, rowTop + 12 + n * 12, size, head);
      }); x += w;
    }
  }
  const headings = [['Sr.'], ['Product / Size', 'विवरण'], ['HSN'], ['UQC'], ['Qty', 'पीस'], ['Rate', 'दर'], ['Amount', 'रकम'], ['Discount', 'छूट'], ['Value', 'मूल्य']];
  function tableHeader() {tableRow(headings, top, 32, true); top += 32;}
  if (top + 65 > height - margin) newPage(true);
  tableHeader();
  for (const [index, item] of data.lines.entries()) {
    const original = bill.items[index];
    const hsn = original.hsn || original.hsn_parts.map(p => p.name + ': ' + p.hsn + ' · ' + p.count + ' प्रति यूनिट').join('\n');
    const contents = [String(index + 1), item.description, hsn, 'PCS', String(item.quantity), money(item.rate), money(item.amount), '—', money(item.amount)];
    const cells = contents.map((value, i) => wrap(value, columns[i] - 6, 8));
    let remaining = Math.max(...cells.map(rows => rows.length)), offset = 0;
    while (remaining > 0) {
      if (top + 32 > height - margin) {newPage(true); tableHeader();}
      const capacity = Math.max(1, Math.floor((height - margin - top - 12) / 12));
      const count = Math.min(remaining, capacity);
      tableRow(cells.map(rows => rows.slice(offset, offset + count)), top, Math.max(32, count * 12 + 12));
      top += Math.max(32, count * 12 + 12); offset += count; remaining -= count;
      if (remaining) {newPage(true); tableHeader();}
    }
  }
  if (top + 23 > height - margin) newPage(true);
  rect(margin, top, sheetWidth, 23, rgb(0.98, 0.99, 0.995));
  write('Total quantity / कुल पीस', margin + 4, top + 15, 8, true);
  write(String(data.lines.reduce((n, item) => n + item.quantity, 0)), margin + 226, top + 15, 9, true);
  top += 23;
  const wordsWidth = sheetWidth * 0.60;
  const amountWords = wrap(amountInWords(bill.subtotal_paise), wordsWidth - 16, 8);
  const totalsHeight = Math.max(88, 47 + amountWords.length * 12);
  const footerHeight = 194, captionHeight = 20;
  if (top + totalsHeight + footerHeight + captionHeight > height - margin) newPage(true);
  rect(margin, top, wordsWidth, totalsHeight); rect(margin + wordsWidth, top, sheetWidth - wordsWidth, totalsHeight);
  write('कुल राशि शब्दों में / Amount in words', margin + 8, top + 18, 9, true);
  textLines(amountWords, margin + 8, top + 35, 8, false, 12);
  textLines(wrap('ग्राहक से GST अलग से नहीं लिया जाता। अलग छूट दर्ज न होने पर “—” दिखता है।', wordsWidth - 16, 7.5),
    margin + 8, top + 49 + (amountWords.length - 1) * 12, 7.5, false, 11);
  const sx = margin + wordsWidth + 8, end = width - margin - 8;
  for (const [label, value, offset, bold] of [['माल की रकम', money(bill.subtotal_paise), 17, false],
    ['डिलीवरी', 'कूरियर को अलग से दें', 35, false], ['कुल राशि', money(bill.subtotal_paise), 59, true], ['शेष देय राशि', money(0), 77, false]]) {
    write(label, sx, top + offset, 8.5, bold);
    write(value, end - measure(value, 8.5, true), top + offset, 8.5, true);
  }
  line(sx, top + 46, end, top + 46); top += totalsHeight;
  const footerColumns = [sheetWidth * 0.375, sheetWidth * 0.278, sheetWidth * 0.347];
  let fx = margin;
  for (const w of footerColumns) {rect(fx, top, w, footerHeight); fx += w;}
  write('Bank details', margin + 8, top + 16, 8, true);
  write('A/c No.: 694910110001185', margin + 8, top + 32, 7.5);
  write('IFSC: BKID0006949', margin + 8, top + 46, 7.5);
  write('दर और राशि मूल ऑर्डर के अनुसार हैं।', margin + 8, top + footerHeight - 15, 8);
  const receiverX = margin + footerColumns[0], signerX = receiverX + footerColumns[1];
  centered('प्राप्तकर्ता / Receiver', receiverX, top + 16, footerColumns[1], 7.5);
  line(receiverX + 8, top + 113, signerX - 8, top + 113);
  centered('Signature / हस्ताक्षर', receiverX, top + footerHeight - 13, footerColumns[1], 7.5);
  centered('For ' + bill.supplier.name, signerX, top + 16, footerColumns[2], 7.5, true);
  const stampSize = stamp.scaleToFit(91, 91), signatureSize = signature.scaleToFit(112, 38);
  page.drawImage(stamp, {x: signerX + (footerColumns[2] - stampSize.width) / 2,
    y: height - top - 30 - stampSize.height, ...stampSize});
  page.drawImage(signature, {x: signerX + (footerColumns[2] - signatureSize.width) / 2,
    y: height - top - 122 - signatureSize.height, ...signatureSize});
  centered('Authorised Signatory', signerX, top + footerHeight - 25, footerColumns[2], 7.5);
  centered('मुहर एवं हस्ताक्षर', signerX, top + footerHeight - 12, footerColumns[2], 7.5);
  top += footerHeight;
  rect(margin, top, sheetWidth, captionHeight);
  write('मूल बिल नंबर और जारी करने की तारीख पुनर्मुद्रण में नहीं बदलते।', margin + 8, top + 13, 7, false, blue);
  return pdf.save();
}

const money = paise => '₹' + lineAmount.format(paise / 100);
function amountInWords(paise) {
  const ones = ['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const tens = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  function words(n) {
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
    for (const [scale, label] of [[10000000,'Crore'],[100000,'Lakh'],[1000,'Thousand'],[100,'Hundred']]) {
      if (n >= scale) return words(Math.floor(n / scale)) + ' ' + label + (n % scale ? ' ' + words(n % scale) : '');
    }
  }
  return words(Math.floor(paise / 100)) + ' Rupees' + (paise % 100 ? ' and ' + words(paise % 100) + ' Paise' : '') + ' Only';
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
    const description = [item.name_hi || item.name, item.sku, item.size].filter(Boolean).join(' · ').trim();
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

