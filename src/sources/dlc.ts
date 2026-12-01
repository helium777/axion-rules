import { parse } from 'yaml';
import { DomainSet, normalizeDomain } from '../domain';
import { fetchText } from './http';

export const DOMAIN_LIST_COMMUNITY_URL =
  'https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat_plain.yml';

const UNSUPPORTED_PREFIX = /^(?:regexp|regex|keyword):/;
const FULL_PREFIX = 'full:';
const DOMAIN_PREFIX = 'domain:';

interface DlcYamlDoc {
  readonly lists: readonly {
    readonly name: string;
    readonly rules: readonly string[];
  }[];
}

export interface DlcDataset {
  getBlock(name: string): readonly string[];
}

/** Reports whether a raw DLC rule carries a given `@tag` attribute. */
export function hasDlcTag(raw: string, tag: string): boolean {
  const idx = raw.indexOf(':@');
  return (
    idx !== -1 &&
    raw
      .slice(idx + 1)
      .split(/[,:]/)
      .includes(`@${tag}`)
  );
}

/** Parses raw DLC rules into a `DomainSet`, stripping metadata tags and unsupported patterns. */
export function parseDlcRules(rawRules: readonly string[]): {
  readonly rules: DomainSet;
  readonly dropped: number;
} {
  const suffix = new Set<string>();
  const exact = new Set<string>();
  let dropped = 0;

  for (const line of rawRules) {
    const raw = line.replace(/:@.*$/, '').trim();
    if (UNSUPPORTED_PREFIX.test(raw)) {
      dropped++;
      continue;
    }

    const isExact = raw.startsWith(FULL_PREFIX);
    const body = isExact
      ? raw.slice(FULL_PREFIX.length)
      : raw.startsWith(DOMAIN_PREFIX)
        ? raw.slice(DOMAIN_PREFIX.length)
        : raw;

    const domain = normalizeDomain(body);
    if (domain.length === 0) continue;
    (isExact ? exact : suffix).add(domain);
  }

  return { rules: new DomainSet({ suffix, exact }), dropped };
}

/** Fetches and indexes the `v2fly/domain-list-community` plain YAML dataset. */
export async function fetchDomainListCommunity(): Promise<DlcDataset> {
  const doc = parse(await fetchText(DOMAIN_LIST_COMMUNITY_URL)) as DlcYamlDoc;
  if (!Array.isArray(doc?.lists)) {
    throw new Error(
      'Malformed domain-list-community dataset: missing "lists" array.',
    );
  }

  const byName = new Map(doc.lists.map((list) => [list.name, list.rules]));
  return {
    getBlock(name: string): readonly string[] {
      const rules = byName.get(name);
      if (!rules) {
        throw new Error(
          `List block "${name}" not found in domain-list-community dataset.`,
        );
      }
      return rules;
    },
  };
}
