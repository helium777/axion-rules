import type { DomainSet } from './domain';
import type { IpSet } from './ip';

interface RuleSetBase {
  readonly name: string;
  readonly description: string;
  readonly sources: readonly string[];
}

export interface DomainRuleSet extends RuleSetBase {
  readonly kind: 'domain';
  readonly rules: DomainSet;
}

export interface IpRuleSet extends RuleSetBase {
  readonly kind: 'ip';
  readonly rules: IpSet;
}

export type RuleSet = IpRuleSet | DomainRuleSet;

export interface RenderedArtifact {
  readonly format: string;
  readonly path: string;
  readonly content: string | Uint8Array;
}

export type Exporter = (ruleSet: RuleSet) => RenderedArtifact | null;
