/**
 * Compiles IP rulesets:
 * - `private-ip`: Curated non-public, local-use NAT64 (`64:ff9b:1::/48`), and
 *   multicast ranges for direct proxy bypass, omitting benchmarking/Fake-IP
 *   (`198.18.0.0/15`), IPv4-mapped (`::ffff:0:0/96`), and documentation/niche blocks.
 * - `lan-ip`: RFC 1918 + RFC 4193 private LAN unicast ranges.
 * - `cn-ip`: Mainland China dual-stack CIDRs from `gaoyifan/china-operator-ip`.
 * - `telegram-ip`: Official Telegram IPv4/IPv6 ranges from `core.telegram.org`.
 */

import { consola } from 'consola';
import { IpSet, isValidCidr } from '../ip';
import type { IpRuleSet } from '../ruleset';
import { CHINA_OPERATOR_IP_URL, TELEGRAM_IP_URL } from '../sources/ip';

const PRIVATE_IP_SOURCES = [
  'https://www.rfc-editor.org/rfc/rfc6890',
  'https://www.rfc-editor.org/rfc/rfc8190',
  'https://www.rfc-editor.org/rfc/rfc8215',
  'https://www.rfc-editor.org/rfc/rfc5771',
  'https://www.rfc-editor.org/rfc/rfc4291',
] as const;

const LAN_IP_SOURCES = [
  'https://www.rfc-editor.org/rfc/rfc1918',
  'https://www.rfc-editor.org/rfc/rfc4193',
] as const;

/**
 * Curated non-public and multicast CIDRs for direct/local proxy bypass.
 *
 * Includes common non-global ranges from the IANA Special-Purpose Registries
 * (RFC 6890 / 8190; `240.0.0.0/4` also covers `255.255.255.255/32`), local-use
 * NAT64 (`64:ff9b:1::/48`, RFC 8215), and full IPv4/IPv6 multicast blocks
 * (`224.0.0.0/4` RFC 5771, `ff00::/8` RFC 4291 §2.7, including globally scoped
 * multicast since proxies do not tunnel multicast).
 *
 * Intentionally omits `198.18.0.0/15` (benchmarking / common Fake-IP pool),
 * `::ffff:0:0/96` (IPv4-mapped IPv6, which would misclassify public IPv4 peers
 * in consumers that do not unmap dual-stack addresses), and documentation/niche
 * special-purpose allocations. `64:ff9b::/96` (RFC 6052 Well-Known NAT64) is
 * globally reachable and therefore not included.
 */
export const PRIVATE_IP_CIDRS = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '::/128',
  '::1/128',
  '64:ff9b:1::/48',
  'fc00::/7',
  'fe80::/10',
  'ff00::/8',
] as const;

/** Pure RFC 1918 and RFC 4193 private LAN unicast IP ranges. */
export const LAN_IP_CIDRS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  'fc00::/7',
] as const;

export interface IpCompileInputs {
  readonly cnIp: readonly string[];
  readonly telegramIp: readonly string[];
}

function finalizeIpSet(label: string, entries: readonly string[]): IpSet {
  const rules = new IpSet(entries);
  if (rules.size === 0) {
    throw new Error(`Quality check failed: received empty ${label} dataset.`);
  }
  let ipv4 = 0;
  let ipv6 = 0;
  for (const cidr of rules) {
    if (!isValidCidr(cidr)) {
      throw new Error(`Invalid CIDR entry in ${label}: "${cidr}".`);
    }
    if (cidr.includes(':')) {
      ipv6++;
    } else {
      ipv4++;
    }
  }
  consola.success(
    `[${label}] Verified ${rules.size} CIDRs (${ipv4} IPv4, ${ipv6} IPv6).`,
  );
  return rules;
}

export interface CompiledIpRuleSets {
  readonly private: IpRuleSet;
  readonly lan: IpRuleSet;
  readonly cn: IpRuleSet;
  readonly telegram: IpRuleSet;
}

/** Compiles `private-ip`, `lan-ip`, `cn-ip`, and `telegram-ip` from static RFC and upstream CIDR lists. */
export function compileIpRuleSets(inputs: IpCompileInputs): CompiledIpRuleSets {
  return {
    private: {
      name: 'private-ip',
      kind: 'ip',
      description: 'Non-public and multicast IP ranges',
      sources: PRIVATE_IP_SOURCES,
      rules: finalizeIpSet('private-ip', PRIVATE_IP_CIDRS),
    },
    lan: {
      name: 'lan-ip',
      kind: 'ip',
      description: 'Private LAN unicast IP ranges',
      sources: LAN_IP_SOURCES,
      rules: finalizeIpSet('lan-ip', LAN_IP_CIDRS),
    },
    cn: {
      name: 'cn-ip',
      kind: 'ip',
      description: 'Mainland China IP ranges',
      sources: [CHINA_OPERATOR_IP_URL],
      rules: finalizeIpSet('cn-ip', inputs.cnIp),
    },
    telegram: {
      name: 'telegram-ip',
      kind: 'ip',
      description: 'Telegram IP ranges',
      sources: [TELEGRAM_IP_URL],
      rules: finalizeIpSet('telegram-ip', inputs.telegramIp),
    },
  };
}
