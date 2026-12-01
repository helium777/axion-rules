import { isIP } from 'node:net';

const PREFIX_PATTERN = /^(0|[1-9]\d*)$/;

function parseIpv4(ip: string): bigint {
  let acc = 0n;
  for (const part of ip.split('.')) {
    acc = (acc << 8n) | BigInt(Number(part));
  }
  return acc;
}

function parseIpv6(ip: string): bigint {
  let normalized = ip;
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.indexOf('.', lastColon) !== -1) {
    const v4 = parseIpv4(ip.slice(lastColon + 1));
    const hi = ((v4 >> 16n) & 0xffffn).toString(16);
    const lo = (v4 & 0xffffn).toString(16);
    normalized = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const [leftStr, rightStr] = normalized.split('::');
  const left = leftStr ? leftStr.split(':') : [];
  const right = rightStr ? rightStr.split(':') : [];
  const missing = rightStr === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right];

  let acc = 0n;
  for (const group of groups) {
    acc = (acc << 16n) | BigInt(Number.parseInt(group, 16));
  }
  return acc;
}

/** Compares two valid CIDRs: IPv4 before IPv6, then by numeric address and prefix length. */
export function compareCidr(a: string, b: string): number {
  const aSlash = a.indexOf('/');
  const bSlash = b.indexOf('/');
  const aIp = a.slice(0, aSlash);
  const bIp = b.slice(0, bSlash);
  const aV6 = aIp.includes(':');
  const bV6 = bIp.includes(':');
  if (aV6 !== bV6) {
    return aV6 ? 1 : -1;
  }

  const aAddr = aV6 ? parseIpv6(aIp) : parseIpv4(aIp);
  const bAddr = bV6 ? parseIpv6(bIp) : parseIpv4(bIp);
  if (aAddr !== bAddr) {
    return aAddr < bAddr ? -1 : 1;
  }

  return Number(a.slice(aSlash + 1)) - Number(b.slice(bSlash + 1));
}

/**
 * Validates whether a string is a syntactically correct IPv4 or IPv6 CIDR.
 */
export function isValidCidr(cidr: string): boolean {
  const slashIndex = cidr.indexOf('/');
  if (slashIndex === -1) {
    return false;
  }

  const ipStr = cidr.slice(0, slashIndex);
  const prefixStr = cidr.slice(slashIndex + 1);
  if (!PREFIX_PATTERN.test(prefixStr)) {
    return false;
  }

  const prefix = Number(prefixStr);
  const ipVersion = isIP(ipStr);

  if (ipVersion === 4) {
    return prefix <= 32;
  }
  if (ipVersion === 6) {
    return prefix <= 128;
  }
  return false;
}

/**
 * Immutable set of IPv4/IPv6 CIDR entries preserving insertion order.
 */
export class IpSet implements Iterable<string> {
  readonly entries: ReadonlySet<string>;

  constructor(cidrs?: Iterable<string>) {
    this.entries = new Set(cidrs);
  }

  get size(): number {
    return this.entries.size;
  }

  *[Symbol.iterator](): IterableIterator<string> {
    yield* this.entries;
  }
}
