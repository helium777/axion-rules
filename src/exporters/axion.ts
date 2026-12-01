import { compareCidr } from '../ip';
import type { RenderedArtifact, RuleSet } from '../ruleset';

function formatLines(ruleSet: RuleSet): readonly string[] {
  if (ruleSet.kind === 'ip') {
    return [...ruleSet.rules].sort(compareCidr);
  }

  return [
    ...[...ruleSet.rules.suffix].sort(),
    ...[...ruleSet.rules.exact].sort().map((domain) => `exact:${domain}`),
    ...[...ruleSet.rules.sub].sort().map((domain) => `sub:${domain}`),
  ];
}

/** Renders a rule-set into Axion native `.txt` format. */
export function renderAxion(ruleSet: RuleSet): RenderedArtifact {
  const lines = formatLines(ruleSet);
  const header = [
    `# RuleSet: ${ruleSet.name}`,
    `# Description: ${ruleSet.description}`,
    ...ruleSet.sources.map((source) => `# Source: ${source}`),
    `# Entries: ${lines.length}`,
    '',
  ];

  return {
    format: 'axion',
    path: `${ruleSet.name}.txt`,
    content: [...header, ...lines, ''].join('\n'),
  };
}
