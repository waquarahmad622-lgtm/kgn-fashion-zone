const encoder = new TextEncoder();
const tokenPattern = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(\d{13})\.([0-9a-f]{64})$/i;
const message = (payload: string) => encoder.encode('kgn-wa-address-form\n' + payload);

export async function signOrderAddress(key: CryptoKey, orderId: string, expiresAt: number) {
  const payload = orderId + '.' + expiresAt;
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, message(payload)));
  return payload + '.' + Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyOrderAddress(key: CryptoKey, value: unknown) {
  const token = typeof value === 'string' && tokenPattern.exec(value);
  if (!token || Number(token[2]) <= Date.now()) return null;
  const bytes = Uint8Array.from(token[3].match(/../g)!, pair => parseInt(pair, 16));
  return await crypto.subtle.verify('HMAC', key, bytes, message(token[1] + '.' + token[2])) ? token[1] : null;
}
