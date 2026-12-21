// Staff-selected billing suggestions, not automatic product classification or tax rates.
// Reference: DGFT ITC(HS), chapters 61/62 and their notes; checked 20 December 2026.
// https://content.dgft.gov.in/Website/Notification_ITCHS.pdf
// Six sourceLabel values verified against user workbook: Kar do bhai.xlsx,
// Kgn HSN list!A2:B7. Source age labels are aliases, not classification rules.
(function (root, factory) {
  'use strict';
  const presets = factory();
  if (typeof module === 'object' && module.exports) module.exports = presets;
  if (root) root.KGN_HSN_PRESETS = presets;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  return Object.freeze([
    {
      id: 'baby-knit', hsn: '6111', additional: false,
      sourceLabel: 'Baby Wear Hosiery (0-2 Yr)',
      label: 'Baby Knit / Hosiery · body height ≤86 cm',
      hint: 'Knitted/crochet baby garments: बच्चे की body height 86 cm तक। केवल उम्र या कपड़े की लंबाई से HSN तय नहीं होता।',
    },
    {
      id: 'baby-woven', hsn: '6209', additional: false,
      sourceLabel: 'Baby Wear Woven (0-2 Yr)',
      label: 'Baby Woven · body height ≤86 cm',
      hint: 'Non-knitted/woven baby garments: बच्चे की body height 86 cm तक। केवल cotton होने से woven नहीं मानें।',
    },
    {
      id: 'boys-woven-bottoms-sets', hsn: '6203', additional: false,
      sourceLabel: 'Boys Wear Set & Jeans (2+ Yr)',
      label: 'Boys Woven Jeans / Trousers / Qualifying Sets',
      hint: 'Baby heading से बाहर के woven jeans/trousers और नियम पूरे करने वाले suits/ensembles। अलग fabrics वाले shirt + denim pants को अपने-आप एक ensemble HSN न दें; sherwani भी जाँचें।',
    },
    {
      id: 'girls-woven-dresses-bottoms-sets', hsn: '6204', additional: false,
      sourceLabel: 'Girls Frock & Ethnic Set (2+ Yr)',
      label: 'Girls Woven Dresses / Skirts / Trousers / Qualifying Sets',
      hint: 'Baby heading से बाहर की woven dresses/skirts/trousers और qualifying suits/ensembles। अलग fabrics वाले top + denim pants को अपने-आप एक ensemble HSN न दें; lehenga/ethnic set के हर garment का classification जाँचें।',
    },
    {
      id: 'kids-knit-tshirts-vests', hsn: '6109', additional: false,
      sourceLabel: 'Kids T-Shirt / Hosiery (2+ Yr)',
      label: 'Kids Knitted T-Shirts / Vests',
      hint: 'Baby heading से बाहर की knitted T-shirts/vests। नीचे drawstring, ribbed waistband या tightening वाले garments इस heading में नहीं आते।',
    },
    {
      id: 'kids-knit-sweaters', hsn: '6110', additional: false,
      sourceLabel: 'Kids Winter / Sweater (2+ Yr)',
      label: 'Kids Knitted Sweaters / Pullovers / Cardigans',
      hint: 'Baby heading से बाहर के knitted sweaters/pullovers/cardigans। हर winterwear या hoodie को केवल नाम देखकर 6110 न दें।',
    },
    {
      id: 'boys-woven-shirts', hsn: '6205', additional: true,
      label: 'Boys Woven Shirts · additional',
      hint: 'Baby heading से बाहर की woven shirts, sleeves के साथ। कमर से नीचे pockets या bottom tightening नहीं; हर kurta/set इसमें नहीं आता।',
    },
    {
      id: 'girls-woven-shirts-blouses', hsn: '6206', additional: true,
      label: 'Girls Woven Shirts / Blouses · additional',
      hint: 'Baby heading से बाहर की woven shirts/blouses। कमर से नीचे pockets या bottom tightening नहीं। हर top/kurti अपने-आप 6206 नहीं है।',
    },
  ].map(preset => Object.freeze(preset)));
});
