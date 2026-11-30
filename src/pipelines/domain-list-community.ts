/**
 * Compiles `cn-domain` and `global-domain` from `v2fly/domain-list-community`:
 *
 * - `cn-domain`:
 *   1. Union `geolocation-cn`, `tld-cn`, and `@cn`-tagged endpoints from `CN_CDN_BLOCKS`.
 *   2. Strip metadata tags, drop `regexp:` / `keyword:` patterns, and normalize hostnames.
 *   3. Collapse redundant subdomains and validate RFC hostname syntax.
 *
 * - `global-domain`:
 *   1. Start from `geolocation-!cn` with all `@cn`-tagged entries removed.
 *   2. Subtract `EXCLUDED_GLOBAL_BLOCKS` (adult noise and direct-only infra).
 *   3. Subtract `cn-domain` (removes `.cn` TLDs and overlaps, narrowing partial collisions to `sub:`).
 *   4. Collapse redundant subdomains and validate RFC hostname syntax.
 *
 * Consumers should evaluate `cn-domain` before `global-domain` because specific China CDN
 * subdomains in `cn-domain` can fall under broader parent suffixes in `global-domain`.
 */

import { consola } from 'consola';
import { parse } from 'yaml';
import { DomainSet, isValidDomain, normalizeDomain } from '../domain';
import type { DomainRuleSet } from '../ruleset';

export const DOMAIN_LIST_COMMUNITY_URL =
  'https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat_plain.yml';

/** Vendors whose `@cn` endpoints represent stable Mainland China CDNs. */
export const CN_CDN_BLOCKS = ['apple', 'steam', 'microsoft'] as const;

/** Blocks excluded from `geolocation-!cn` (adult noise and direct-only infra). */
export const EXCLUDED_GLOBAL_BLOCKS = [
  'category-porn',
  'category-ntp',
  'category-cas',
] as const;

const UNSUPPORTED_PREFIX = /^(?:regexp|regex|keyword):/;

interface DlcYamlDoc {
  readonly lists: readonly {
    readonly name: string;
    readonly rules: readonly string[];
  }[];
}

function hasDlcTag(raw: string, tag: string): boolean {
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
function parseDlcRules(rawRules: readonly string[]): {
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

    const isExact = raw.startsWith('full:');
    const body = isExact
      ? raw.slice(5)
      : raw.startsWith('domain:')
        ? raw.slice(7)
        : raw;

    const domain = normalizeDomain(body);
    if (domain.length === 0) continue;
    (isExact ? exact : suffix).add(domain);
  }

  return { rules: new DomainSet({ suffix, exact }), dropped };
}

function formatCounts(rules: DomainSet): string {
  const parts = [`${rules.suffix.size} suffix`, `${rules.exact.size} exact`];
  if (rules.sub.size > 0) parts.push(`${rules.sub.size} sub`);
  return parts.join(' / ');
}

function finalizeDomainSet(label: string, rules: DomainSet): DomainSet {
  const collapsed = rules.collapse();
  if (collapsed.size === 0) {
    throw new Error(`Quality check failed: received empty ${label} dataset.`);
  }
  for (const domain of collapsed) {
    if (!isValidDomain(domain)) {
      throw new Error(`Invalid domain in ${label}: "${domain}".`);
    }
  }
  consola.success(
    `[${label}] Verified ${collapsed.size} rules (pruned ${rules.size - collapsed.size} redundant, ${formatCounts(collapsed)}).`,
  );
  return collapsed;
}

/**
 * Compiles `cn-domain` and `global-domain` from `v2fly/domain-list-community`.
 */
export async function compileDomainListCommunity(): Promise<
  readonly DomainRuleSet[]
> {
  consola.info('Fetching and parsing domain-list-community dataset...');
  const response = await fetch(DOMAIN_LIST_COMMUNITY_URL, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch from ${DOMAIN_LIST_COMMUNITY_URL}: ${response.status} ${response.statusText}`,
    );
  }

  const doc = parse(await response.text()) as DlcYamlDoc;
  if (!Array.isArray(doc?.lists)) {
    throw new Error(
      'Malformed domain-list-community dataset: missing "lists" array.',
    );
  }

  const dlcMap = new Map(doc.lists.map((list) => [list.name, list.rules]));
  const getBlock = (name: string): readonly string[] => {
    const rules = dlcMap.get(name);
    if (!rules) {
      throw new Error(
        `List block "${name}" not found in domain-list-community dataset.`,
      );
    }
    return rules;
  };

  // cn-domain
  const cnRaw = [
    ...getBlock('geolocation-cn'),
    ...getBlock('tld-cn'),
    ...CN_CDN_BLOCKS.flatMap((name) =>
      getBlock(name).filter((r) => hasDlcTag(r, 'cn')),
    ),
  ];
  const cnParsed = parseDlcRules(cnRaw);
  const cnDeduped = cnRaw.length - cnParsed.dropped - cnParsed.rules.size;
  consola.info(
    `[cn-domain] ${cnRaw.length} raw (-${cnParsed.dropped} unsupported, -${cnDeduped} duplicate) -> ${cnParsed.rules.size} rules.`,
  );
  const cnRules = finalizeDomainSet('cn-domain', cnParsed.rules);

  // global-domain (geolocation-!cn minus @cn tags, hygiene exclusions, and cn-domain)
  const globalRawAll = getBlock('geolocation-!cn');
  const globalRaw = globalRawAll.filter((r) => !hasDlcTag(r, 'cn'));
  const globalCnTagged = globalRawAll.length - globalRaw.length;
  const globalParsed = parseDlcRules(globalRaw);
  const excludedParsed = parseDlcRules(
    EXCLUDED_GLOBAL_BLOCKS.flatMap((name) =>
      getBlock(name).filter((r) => !hasDlcTag(r, 'cn')),
    ),
  );
  const globalCleaned = globalParsed.rules.subtract(excludedParsed.rules);
  const globalSubtracted = globalCleaned.subtract(cnRules);
  consola.info(
    `[global-domain] ${globalRawAll.length} raw (-${globalCnTagged} @cn, -${globalParsed.dropped} unsupported, -${globalParsed.rules.size - globalCleaned.size} excluded, -${globalCleaned.size - globalSubtracted.size} CN overlap) -> ${globalSubtracted.size} rules.`,
  );
  const globalRules = finalizeDomainSet('global-domain', globalSubtracted);

  return [
    {
      name: 'cn-domain',
      kind: 'domain',
      description:
        'Mainland China domains, .cn TLDs, and China-hosted CDN endpoints',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: cnRules,
    },
    {
      name: 'global-domain',
      kind: 'domain',
      description: 'Non-China global domains',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: globalRules,
    },
  ];
}
