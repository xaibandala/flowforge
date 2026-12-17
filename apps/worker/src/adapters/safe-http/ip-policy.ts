import { isIPv4, isIPv6 } from 'node:net';

/**
 * Decides whether an IP address is a public unicast address that workflows may call (risk R5).
 * Everything else is refused: loopback, private, link-local (cloud metadata), carrier-grade NAT,
 * multicast, reserved and documentation ranges, and IPv6 forms that embed one of those
 * IPv4 addresses (mapped, compatible, NAT64, 6to4).
 */

/** [first octets as a 32-bit number, prefix length] */
const BLOCKED_V4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
];

function v4ToNumber(address: string): number {
  return address.split('.').reduce((total, octet) => total * 256 + Number(octet), 0);
}

const V4_RANGES = BLOCKED_V4.map(([base, prefix]) => {
  const size = 2 ** (32 - prefix);
  const start = v4ToNumber(base);
  return [start, start + size - 1] as const;
});

function isPublicV4Number(value: number): boolean {
  return !V4_RANGES.some(([start, end]) => value >= start && value <= end);
}

/** Expands an IPv6 address (with optional embedded IPv4 tail) to eight 16-bit groups. */
export function ipv6Groups(address: string): number[] {
  let text = address.toLowerCase();
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const value = v4ToNumber(tail[1]!);
    text = `${text.slice(0, tail.index)}${(value >>> 16).toString(16)}:${(value & 0xffff).toString(16)}`;
  }
  const [head = '', rest] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = rest === undefined ? [] : rest ? rest.split(':') : [];
  const missing = 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(rest === undefined ? 0 : missing).fill('0'), ...right];
  return groups.map((group) => Number.parseInt(group, 16));
}

function isPublicV6(address: string): boolean {
  const g = ipv6Groups(address);
  if (g.length !== 8 || g.some((group) => Number.isNaN(group))) return false;
  const embeddedV4 = (high: number, low: number) => high * 0x10000 + low;
  const zeroPrefix = (count: number) => g.slice(0, count).every((group) => group === 0);

  if (zeroPrefix(8)) return false; // ::
  if (zeroPrefix(7) && g[7] === 1) return false; // ::1
  if (zeroPrefix(5) && g[5] === 0xffff) return isPublicV4Number(embeddedV4(g[6]!, g[7]!)); // ::ffff:a.b.c.d
  if (zeroPrefix(6)) return isPublicV4Number(embeddedV4(g[6]!, g[7]!)); // ::a.b.c.d (deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((group) => group === 0))
    return isPublicV4Number(embeddedV4(g[6]!, g[7]!)); // NAT64 64:ff9b::/96
  if (g[0] === 0x2002) return isPublicV4Number(embeddedV4(g[1]!, g[2]!)); // 6to4
  const first = g[0]!;
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return false; // fec0::/10 site-local (deprecated)
  if ((first & 0xff00) === 0xff00) return false; // multicast
  if (first === 0x2001 && g[1] === 0x0db8) return false; // documentation
  return (first & 0xe000) === 0x2000; // only global unicast 2000::/3
}

/** True only for a syntactically valid, public unicast IP address. */
export function isPublicAddress(address: string): boolean {
  const bare = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  if (isIPv4(bare)) return isPublicV4Number(v4ToNumber(bare));
  if (isIPv6(bare)) return isPublicV6(bare);
  return false;
}
