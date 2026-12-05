const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALL_DIGITS_PATTERN = /^\d+$/;

/** Trims, lowercases, and strips a single trailing FQDN root dot. */
export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.$/, '');
}

/**
 * Validates a pre-normalized (lowercase, trimmed, no trailing dot) ASCII LDH
 * hostname against RFC 1035 / 1123 / 3696 rules. Allows single-label names
 * (e.g. `localhost`) and rejects all-numeric TLDs (including IPv4 literals).
 */
export function isValidDomain(domain: string): boolean {
  if (domain.length === 0 || domain.length > 253) {
    return false;
  }
  const labels = domain.split('.');
  const tld = labels.at(-1);
  if (!tld || ALL_DIGITS_PATTERN.test(tld)) {
    return false;
  }
  return labels.every((label) => LABEL_PATTERN.test(label));
}

export interface DomainSetInput {
  readonly suffix?: Iterable<string>;
  readonly exact?: Iterable<string>;
  readonly sub?: Iterable<string>;
}

/** Immutable domain set grouped by match semantics (`suffix`, `exact`, `sub`). */
export class DomainSet implements Iterable<string> {
  /** `example.com`: the domain and all its subdomains. */
  readonly suffix: ReadonlySet<string>;
  /** `exact:example.com`: the domain only. */
  readonly exact: ReadonlySet<string>;
  /** `sub:example.com`: strict subdomains only. */
  readonly sub: ReadonlySet<string>;

  constructor(input: DomainSetInput = {}) {
    this.suffix = new Set(input.suffix);
    this.exact = new Set(input.exact);
    this.sub = new Set(input.sub);
  }

  #hasCoveringParent(domain: string): boolean {
    let dot = domain.indexOf('.');
    while (dot !== -1) {
      const parent = domain.slice(dot + 1);
      if (this.suffix.has(parent) || this.sub.has(parent)) {
        return true;
      }
      dot = domain.indexOf('.', dot + 1);
    }
    return false;
  }

  get size(): number {
    return this.suffix.size + this.exact.size + this.sub.size;
  }

  /** Reports whether `domain` matches any rule in this set. */
  matches(domain: string): boolean {
    return (
      this.exact.has(domain) ||
      this.suffix.has(domain) ||
      this.#hasCoveringParent(domain)
    );
  }

  /**
   * Returns a new `DomainSet` with patterns covered by `excluded` removed,
   * narrowing `suffix` to `sub` or `exact` when only part of its scope collides.
   */
  subtract(excluded: DomainSet): DomainSet {
    const suffix = new Set<string>();
    const exact = new Set<string>();
    const sub = new Set<string>();

    for (const d of this.suffix) {
      if (excluded.suffix.has(d) || excluded.#hasCoveringParent(d)) {
        continue;
      }
      const inExact = excluded.exact.has(d);
      const inSub = excluded.sub.has(d);
      if (inExact && inSub) {
        continue;
      }
      if (inExact) {
        sub.add(d);
      } else if (inSub) {
        exact.add(d);
      } else {
        suffix.add(d);
      }
    }

    for (const d of this.exact) {
      if (!excluded.matches(d)) {
        exact.add(d);
      }
    }

    for (const d of this.sub) {
      if (
        !excluded.suffix.has(d) &&
        !excluded.sub.has(d) &&
        !excluded.#hasCoveringParent(d)
      ) {
        sub.add(d);
      }
    }

    return new DomainSet({ suffix, exact, sub });
  }

  /** Returns a new `DomainSet` containing all rules from both sets. */
  union(other: DomainSet): DomainSet {
    return new DomainSet({
      suffix: this.suffix.union(other.suffix),
      exact: this.exact.union(other.exact),
      sub: this.sub.union(other.sub),
    });
  }

  /** Returns a new `DomainSet` with entries already covered by a broader rule pruned. */
  collapse(): DomainSet {
    // Promote any domain present in both `exact` and `sub` to `suffix` ({x} ∪ {*.x} = suffix x).
    const promoted = new Set<string>(this.suffix);
    for (const d of this.exact) {
      if (this.sub.has(d)) {
        promoted.add(d);
      }
    }
    const base =
      promoted.size === this.suffix.size
        ? this
        : new DomainSet({
            suffix: promoted,
            exact: this.exact.values().filter((d) => !promoted.has(d)),
            sub: this.sub.values().filter((d) => !promoted.has(d)),
          });

    return new DomainSet({
      suffix: base.suffix.values().filter((d) => !base.#hasCoveringParent(d)),
      exact: base.exact
        .values()
        .filter((d) => !base.suffix.has(d) && !base.#hasCoveringParent(d)),
      sub: base.sub
        .values()
        .filter((d) => !base.suffix.has(d) && !base.#hasCoveringParent(d)),
    });
  }

  *[Symbol.iterator](): IterableIterator<string> {
    yield* this.suffix;
    yield* this.exact;
    yield* this.sub;
  }
}
