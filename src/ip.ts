import { isIP } from 'node:net';

const PREFIX_PATTERN = /^(0|[1-9]\d*)$/;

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
