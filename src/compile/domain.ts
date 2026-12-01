/**
 * Compiles domain rule-sets from `v2fly/domain-list-community` and `uklans/cache-domains`:
 *
 * - `cn-domain`:
 *   Union `geolocation-cn`, `tld-cn`, and `@cn`-tagged endpoints from `CN_CDN_BLOCKS`.
 * - `global-domain`:
 *   Start from `geolocation-!cn` minus `@cn` tags, subtract `EXCLUDED_GLOBAL_BLOCKS`,
 *   then subtract `cn-domain`.
 * - `httpdns-cn`:
 *   `category-httpdns-cn` endpoints verbatim.
 * - `ai`:
 *   `category-ai-!cn` minus `@ads` telemetry endpoints.
 * - `telegram`:
 *   `telegram` domains verbatim.
 * - `game-download`:
 *   Union `uklans/cache-domains` game platforms with `category-game-platforms-download`
 *   minus `@cn` tags, then subtract `cn-domain`.
 *
 * Consumers should evaluate `cn-domain` before `global-domain` and `game-download`
 * because specific China CDN subdomains can fall under broader parent suffixes.
 */

import { consola } from 'consola';
import { type DomainSet, isValidDomain } from '../domain';
import type { DomainRuleSet } from '../ruleset';
import { CACHE_DOMAINS_MANIFEST_URL } from '../sources/cache-domains';
import {
  type DlcDataset,
  DOMAIN_LIST_COMMUNITY_URL,
  hasDlcTag,
  parseDlcRules,
} from '../sources/dlc';

/** Vendors whose `@cn` endpoints represent stable Mainland China CDNs. */
export const CN_CDN_BLOCKS = ['apple', 'steam', 'microsoft'] as const;

/** Blocks excluded from `geolocation-!cn` (adult noise and local-only infra). */
export const EXCLUDED_GLOBAL_BLOCKS = [
  'category-porn',
  'category-ntp',
  'category-cas',
] as const;

/**
 * Non-game or probe-only entries excluded from `uklans/cache-domains`:
 * - `wsus`: Windows OS update endpoints rather than game downloads
 * - `test`: LANCache diagnostic canary domains
 * - `steam`: carries only the LANCache detection probe `lancache.steamcontent.com`
 */
export const EXCLUDED_CACHE_SERVICES: ReadonlySet<string> = new Set([
  'wsus',
  'test',
  'steam',
]);

export interface DomainCompileInputs {
  readonly dlc: DlcDataset;
  readonly cacheDomains: DomainSet;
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

function compileDlcRules(
  label: string,
  rawAll: readonly string[],
  filter?: (raw: string) => boolean,
): DomainSet {
  const filtered = filter ? rawAll.filter(filter) : rawAll;
  const parsed = parseDlcRules(filtered);
  const removed = rawAll.length - filtered.length;
  const deduped = filtered.length - parsed.dropped - parsed.rules.size;
  const removedPart = removed > 0 ? `-${removed} filtered, ` : '';
  consola.info(
    `[${label}] ${rawAll.length} raw (${removedPart}-${parsed.dropped} unsupported, -${deduped} duplicate) -> ${parsed.rules.size} rules.`,
  );
  return finalizeDomainSet(label, parsed.rules);
}

/** Compiles all domain rule-sets purely in memory from fetched upstream datasets. */
export function compileDomainRuleSets(
  inputs: DomainCompileInputs,
): readonly DomainRuleSet[] {
  const { dlc, cacheDomains } = inputs;

  // cn-domain
  const cnRaw = [
    ...dlc.getBlock('geolocation-cn'),
    ...dlc.getBlock('tld-cn'),
    ...CN_CDN_BLOCKS.flatMap((name) =>
      dlc.getBlock(name).filter((r) => hasDlcTag(r, 'cn')),
    ),
  ];
  const cnRules = compileDlcRules('cn-domain', cnRaw);

  // global-domain
  const globalRawAll = dlc.getBlock('geolocation-!cn');
  const globalRaw = globalRawAll.filter((r) => !hasDlcTag(r, 'cn'));
  const globalCnTagged = globalRawAll.length - globalRaw.length;
  const globalParsed = parseDlcRules(globalRaw);
  const excludedParsed = parseDlcRules(
    EXCLUDED_GLOBAL_BLOCKS.flatMap((name) =>
      dlc.getBlock(name).filter((r) => !hasDlcTag(r, 'cn')),
    ),
  );
  const globalCleaned = globalParsed.rules.subtract(excludedParsed.rules);
  const globalSubtracted = globalCleaned.subtract(cnRules);
  consola.info(
    `[global-domain] ${globalRawAll.length} raw (-${globalCnTagged} @cn, -${globalParsed.dropped} unsupported, -${globalParsed.rules.size - globalCleaned.size} excluded, -${globalCleaned.size - globalSubtracted.size} CN overlap) -> ${globalSubtracted.size} rules.`,
  );
  const globalRules = finalizeDomainSet('global-domain', globalSubtracted);

  // Focused DLC rule-sets
  const httpdnsRules = compileDlcRules(
    'httpdns-cn',
    dlc.getBlock('category-httpdns-cn'),
  );
  const aiRules = compileDlcRules(
    'ai',
    dlc.getBlock('category-ai-!cn'),
    (r) => !hasDlcTag(r, 'ads'),
  );
  const telegramRules = compileDlcRules('telegram', dlc.getBlock('telegram'));

  // game-download: uklans/cache-domains ∪ DLC game downloads (non-@cn) \ cn-domain
  const dlcGameAll = dlc.getBlock('category-game-platforms-download');
  const dlcGameNonCn = dlcGameAll.filter((r) => !hasDlcTag(r, 'cn'));
  const dlcGameParsed = parseDlcRules(dlcGameNonCn);
  const gameMerged = cacheDomains.union(dlcGameParsed.rules);
  const gameSubtracted = gameMerged.subtract(cnRules);
  consola.info(
    `[game-download] ${cacheDomains.size} cache-domains + ${dlcGameParsed.rules.size} DLC (-${dlcGameAll.length - dlcGameNonCn.length} @cn, -${dlcGameParsed.dropped} unsupported, -${gameMerged.size - gameSubtracted.size} CN overlap) -> ${gameSubtracted.size} rules.`,
  );
  const gameDownloadRules = finalizeDomainSet('game-download', gameSubtracted);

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
    {
      name: 'httpdns-cn',
      kind: 'domain',
      description: 'Mainland China application HTTPDNS service endpoints',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: httpdnsRules,
    },
    {
      name: 'ai',
      kind: 'domain',
      description: 'Non-China generative AI and developer assistant domains',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: aiRules,
    },
    {
      name: 'telegram',
      kind: 'domain',
      description: 'Telegram messaging and ecosystem domains',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: telegramRules,
    },
    {
      name: 'game-download',
      kind: 'domain',
      description: 'Game platform content delivery and download CDN domains',
      sources: [CACHE_DOMAINS_MANIFEST_URL, DOMAIN_LIST_COMMUNITY_URL],
      rules: gameDownloadRules,
    },
  ];
}
