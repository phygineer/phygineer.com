/*
 * Which addresses may be loaded. Pages in the Browser app run their own scripts and can ask for any
 * address, so nothing on this computer or its network may be reachable through the extension.
 */
const V4_PRIVATE = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const v4 = (ip) => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

/** True for an IP address on the public internet. Takes the forms Chrome writes. */
export function isPublicAddress(address) {
  const ip = String(address).replace(/^\[|\]$/g, '').toLowerCase();
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return !V4_PRIVATE.some(([start, bits]) => Math.floor(v4(ip) / 2 ** (32 - bits)) === Math.floor(v4(start) / 2 ** (32 - bits)));
  if (!/^[\da-f:.]+$/.test(ip) || !ip.includes(':')) return false;
  const [first, second = '0'] = ip.split(':');
  const a = parseInt(first || '0', 16), b = parseInt(second || '0', 16);
  if (a < 0x2000 || a > 0x3fff) return false; // Only 2000::/3 is public.
  // Teredo and its neighbours, documentation, and 6to4, which can carry a private IPv4 address.
  return !((a === 0x2001 && (b < 0x200 || b === 0xdb8)) || a === 0x2002 || (a === 0x3fff && b < 0x1000));
}

/** The address as a URL, or an error that says why it is refused. */
export function checkTarget(raw) {
  let url;
  try { url = new URL(String(raw)); } catch { throw new Error('That is not a web address.'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https addresses can be opened.');
  if (url.username || url.password) throw new Error('Addresses with a name and password in them are not supported.');
  if (url.port) throw new Error('Only the usual web ports can be opened.');
  const host = url.hostname.replace(/\.$/, '');
  const isIp = host.startsWith('[') || /^[\d.]+$/.test(host);
  if (isIp ? !isPublicAddress(host) : !host.includes('.') || /\.(?:localhost|local|internal|lan|home|corp|home\.arpa|test)$/.test(host)) throw new Error('That address is on a private network.');
  return url;
}
