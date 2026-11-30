import { consola } from 'consola';
import { IpSet, isValidCidr } from '../ip';
import type { IpRuleSet } from '../ruleset';

export const CHINA_OPERATOR_IP_URL =
  'https://raw.githubusercontent.com/gaoyifan/china-operator-ip/ip-lists/china46.txt';

function checkCidrs(rules: IpSet): void {
  if (rules.size === 0) {
    throw new Error('Quality check failed: received empty cn-ip dataset.');
  }
  for (const cidr of rules) {
    if (!isValidCidr(cidr)) {
      throw new Error(`Invalid CIDR entry: "${cidr}". Aborting build.`);
    }
  }
}

/**
 * Compiles all rule-sets derived from the gaoyifan/china-operator-ip upstream source.
 * Produces: [cn-ip]
 */
export async function compileChinaOperatorIp(): Promise<readonly IpRuleSet[]> {
  consola.info(
    'Fetching Mainland China dual-stack operator IP ranges from upstream...',
  );
  const response = await fetch(CHINA_OPERATOR_IP_URL, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch from ${CHINA_OPERATOR_IP_URL}: ${response.status} ${response.statusText}`,
    );
  }

  const text = await response.text();
  const rules = new IpSet(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#')),
  );

  checkCidrs(rules);

  let ipv4Count = 0;
  let ipv6Count = 0;
  for (const cidr of rules) {
    if (cidr.includes(':')) {
      ipv6Count++;
    } else {
      ipv4Count++;
    }
  }
  consola.success(
    `Verified ${rules.size} dual-stack CIDR entries (${ipv4Count} IPv4, ${ipv6Count} IPv6).`,
  );

  const cnIp: IpRuleSet = {
    name: 'cn-ip',
    kind: 'ip',
    description:
      'Mainland China IPv4/IPv6 CIDRs from Chinese ISP BGP routing tables',
    sources: [CHINA_OPERATOR_IP_URL],
    rules,
  };

  return [cnIp];
}
