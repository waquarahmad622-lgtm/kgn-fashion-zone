import 'npm:regenerator-runtime@0.14.1/runtime.js';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';

const registry = 'https://cdn.jsdelivr.net/npm/@fontsource/';
const fontAssets = {
  latinFont: {
    path: 'noto-sans@5.2.5/files/noto-sans-latin-400-normal.woff',
    sha256: 'eb7d7834e6e267a7d499f1820e8debfc727d4d17ee38509921bc7fde6696c051',
  },
  latinBoldFont: {
    path: 'noto-sans@5.2.5/files/noto-sans-latin-700-normal.woff',
    sha256: '3ad9cdaabaf9d9f9adb0d4a8692f1925fa56f727d897c0310e7601da0f7e709a',
  },
  hindiBoldFont: {
    path: 'noto-sans-devanagari@5.2.5/files/noto-sans-devanagari-devanagari-700-normal.woff',
    sha256: '4acae964815e10d981e60d6e98afeb9b8d001ef6b04c8a9cd93a425a6f0bec74',
  },
  hindiFont: {
    path: 'noto-sans-devanagari@5.2.5/files/noto-sans-devanagari-devanagari-400-normal.woff',
    sha256: 'f7842dec643ebc9421f9fe25ca932608ffec7fff116b00b303b5c1cb7dda3f8e',
  },
};

async function loadFont(asset: {path: string; sha256: string}) {
  const response = await fetch(registry + asset.path, {redirect: 'error', signal: AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error('Bill font download failed');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 256 * 1024) throw new Error('Bill font exceeds size limit');
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== asset.sha256) throw new Error('Bill font integrity check failed');
  return bytes;
}

type BillFonts = {fontkit: typeof fontkit; latinFont: Uint8Array; hindiFont: Uint8Array; latinBoldFont: Uint8Array; hindiBoldFont: Uint8Array};
let cached: Promise<BillFonts> | undefined;

export function billFonts() {
  if (!cached) {
    cached = Promise.all([loadFont(fontAssets.latinFont), loadFont(fontAssets.hindiFont),
      loadFont(fontAssets.latinBoldFont), loadFont(fontAssets.hindiBoldFont)])
      .then(([latinFont, hindiFont, latinBoldFont, hindiBoldFont]) =>
        ({fontkit, latinFont, hindiFont, latinBoldFont, hindiBoldFont}))
      .catch(error => {
        cached = undefined;
        throw error;
      });
  }
  return cached;
}

