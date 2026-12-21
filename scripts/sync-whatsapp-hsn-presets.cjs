// The browser module is authoritative; the Deno bundle consumes this generated copy.
const fs = require('node:fs');
const path = require('node:path');
const presets = require('../hsn-presets.js');
const target = path.join(__dirname, '../supabase/functions/kgn-chat-checkout/hsn-presets.json');
const expected = JSON.stringify(presets, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(target, 'utf8') !== expected) {
    console.error('WhatsApp HSN presets differ from hsn-presets.js; run this script without --check.');
    process.exitCode = 1;
  }
} else {
  fs.writeFileSync(target, expected);
}
