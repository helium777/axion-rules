/**
 * Compiles domain rulesets from static local/private suffixes, `v2fly/domain-list-community`,
 * and `uklans/cache-domains`:
 *
 * - `private-domain`:
 *   Reserved and common de facto local/private suffixes (`PRIVATE_DOMAIN_SUFFIXES`).
 * - `cn-domain`:
 *   Union `geolocation-cn`, `tld-cn`, and `@cn`-tagged endpoints from `CN_CDN_BLOCKS`.
 * - `global-domain`:
 *   Start from `geolocation-!cn` minus `@cn` tags, subtract `EXCLUDED_GLOBAL_BLOCKS`,
 *   then subtract `cn-domain`.
 * - `httpdns-domain`:
 *   `category-httpdns-cn` endpoints verbatim.
 * - `ai-domain`:
 *   `category-ai-!cn` minus `@ads` telemetry endpoints.
 * - `telegram-domain`:
 *   `telegram` domains verbatim.
 * - `game-download-domain`:
 *   Union `uklans/cache-domains` game platforms with `category-game-platforms-download`
 *   minus `@cn` tags, then subtract `cn-domain`.
 *
 * Consumers should evaluate `cn-domain` before `global-domain` and `game-download-domain`
 * because specific China CDN subdomains can fall under broader parent suffixes.
 */

import { consola } from 'consola';
import { DomainSet, isValidDomain } from '../domain';
import type { DomainRuleSet } from '../ruleset';
import { CACHE_DOMAINS_MANIFEST_URL } from '../sources/cache-domains';
import {
  type DlcDataset,
  DOMAIN_LIST_COMMUNITY_URL,
  hasDlcTag,
  parseDlcRules,
} from '../sources/dlc';

const PRIVATE_DOMAIN_SOURCES = [
  'https://www.rfc-editor.org/rfc/rfc6761',
  'https://www.rfc-editor.org/rfc/rfc6762',
  'https://www.rfc-editor.org/rfc/rfc8375',
  'https://www.icann.org/en/board-activities-and-meetings/materials/approved-resolutions-special-meeting-of-the-icann-board-29-07-2024-en',
] as const;

/**
 * Reserved and common de facto local and private network domain suffixes:
 * - Standardized/reserved: `localhost` (RFC 6761 §6.3), `local` (RFC 6762 §3),
 *   `home.arpa` (RFC 8375), `internal` (ICANN Board Resolution 2024.07.29.06).
 * - De facto conventions: `lan` (OpenWrt/dnsmasq; noted in RFC 6762 Appendix G),
 *   `localdomain` (Unix/Linux `/etc/hosts`).
 */
export const PRIVATE_DOMAIN_SUFFIXES = [
  'home.arpa',
  'internal',
  'lan',
  'local',
  'localdomain',
  'localhost',
] as const;

/** Vendors whose `@cn` endpoints represent stable Mainland China CDNs. */
export const CN_CDN_BLOCKS = ['apple', 'steam', 'microsoft'] as const;

/** Blocks excluded from `geolocation-!cn`. */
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

export interface CompiledDomainRuleSets {
  readonly private: DomainRuleSet;
  readonly cn: DomainRuleSet;
  readonly global: DomainRuleSet;
  readonly httpdns: DomainRuleSet;
  readonly ai: DomainRuleSet;
  readonly telegram: DomainRuleSet;
  readonly gameDownload: DomainRuleSet;
}

/** Compiles all domain rulesets purely in memory from static local constants and fetched upstream datasets. */
export function compileDomainRuleSets(
  inputs: DomainCompileInputs,
): CompiledDomainRuleSets {
  const { dlc, cacheDomains } = inputs;
  const privateRules = finalizeDomainSet(
    'private-domain',
    new DomainSet({ suffix: PRIVATE_DOMAIN_SUFFIXES }),
  );

  const cnRaw = [
    ...dlc.getBlock('geolocation-cn'),
    ...dlc.getBlock('tld-cn'),
    ...CN_CDN_BLOCKS.flatMap((name) =>
      dlc.getBlock(name).filter((r) => hasDlcTag(r, 'cn')),
    ),
  ];
  const cnRules = compileDlcRules('cn-domain', cnRaw);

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

  const httpdnsRules = compileDlcRules(
    'httpdns-domain',
    dlc.getBlock('category-httpdns-cn'),
  );
  const aiRules = compileDlcRules(
    'ai-domain',
    dlc.getBlock('category-ai-!cn'),
    (r) => !hasDlcTag(r, 'ads'),
  );
  const telegramRules = compileDlcRules(
    'telegram-domain',
    dlc.getBlock('telegram'),
  );

  const dlcGameAll = dlc.getBlock('category-game-platforms-download');
  const dlcGameNonCn = dlcGameAll.filter((r) => !hasDlcTag(r, 'cn'));
  const dlcGameParsed = parseDlcRules(dlcGameNonCn);
  const gameMerged = cacheDomains.union(dlcGameParsed.rules);
  const gameSubtracted = gameMerged.subtract(cnRules);
  consola.info(
    `[game-download-domain] ${cacheDomains.size} cache-domains + ${dlcGameParsed.rules.size} DLC (-${dlcGameAll.length - dlcGameNonCn.length} @cn, -${dlcGameParsed.dropped} unsupported, -${gameMerged.size - gameSubtracted.size} CN overlap) -> ${gameSubtracted.size} rules.`,
  );
  const gameDownloadRules = finalizeDomainSet(
    'game-download-domain',
    gameSubtracted,
  );

  return {
    private: {
      name: 'private-domain',
      kind: 'domain',
      description: 'Local and private network domain suffixes',
      sources: PRIVATE_DOMAIN_SOURCES,
      rules: privateRules,
    },
    cn: {
      name: 'cn-domain',
      kind: 'domain',
      description: 'Mainland China domains and China-hosted CDN endpoints',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: cnRules,
    },
    global: {
      name: 'global-domain',
      kind: 'domain',
      description: 'Global domains outside Mainland China',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: globalRules,
    },
    httpdns: {
      name: 'httpdns-domain',
      kind: 'domain',
      description: 'Mainland China application HTTPDNS endpoints',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: httpdnsRules,
    },
    ai: {
      name: 'ai-domain',
      kind: 'domain',
      description: 'Non-China generative AI and developer assistant domains',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: aiRules,
    },
    telegram: {
      name: 'telegram-domain',
      kind: 'domain',
      description: 'Telegram domains',
      sources: [DOMAIN_LIST_COMMUNITY_URL],
      rules: telegramRules,
    },
    gameDownload: {
      name: 'game-download-domain',
      kind: 'domain',
      description: 'Game platform download CDN domains',
      sources: [CACHE_DOMAINS_MANIFEST_URL, DOMAIN_LIST_COMMUNITY_URL],
      rules: gameDownloadRules,
    },
  };
}
