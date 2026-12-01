import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { consola } from 'consola';
import {
  compileDomainRuleSets,
  EXCLUDED_CACHE_SERVICES,
} from './compile/domain';
import { compileIpRuleSets } from './compile/ip';
import { renderAxion } from './exporters/axion';
import type { Exporter, RenderedArtifact, RuleSet } from './ruleset';
import { fetchCacheDomains } from './sources/cache-domains';
import { fetchDomainListCommunity } from './sources/dlc';
import { fetchLines } from './sources/http';
import { CHINA_OPERATOR_IP_URL, TELEGRAM_IP_URL } from './sources/ip';

const EXPORTERS: readonly Exporter[] = [renderAxion];

interface ManifestFormatEntry {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
}

interface ManifestRuleSetEntry {
  readonly kind: RuleSet['kind'];
  readonly entries: number;
  readonly sources: readonly string[];
  readonly formats: Record<string, ManifestFormatEntry>;
}

async function emitArtifacts(
  ruleSets: readonly RuleSet[],
  exporters: readonly Exporter[],
  outDir: string,
  timestamp: string,
): Promise<void> {
  const rendered = ruleSets.map((ruleSet) => ({
    ruleSet,
    artifacts: exporters
      .map((exporter) => exporter(ruleSet))
      .filter((artifact): artifact is RenderedArtifact => artifact !== null),
  }));

  const seenPaths = new Set<string>();
  const dirs = new Set<string>([outDir]);
  for (const { artifacts } of rendered) {
    for (const artifact of artifacts) {
      if (seenPaths.has(artifact.path)) {
        throw new Error(`Duplicate artifact output path: "${artifact.path}".`);
      }
      seenPaths.add(artifact.path);
      dirs.add(dirname(join(outDir, artifact.path)));
    }
  }

  await rm(outDir, { recursive: true, force: true });
  await Promise.all([...dirs].map((dir) => mkdir(dir, { recursive: true })));

  const entries = await Promise.all(
    rendered.map(
      async ({
        ruleSet,
        artifacts,
      }): Promise<readonly [string, ManifestRuleSetEntry]> => {
        const formatEntries = await Promise.all(
          artifacts.map(
            async (
              artifact,
            ): Promise<readonly [string, ManifestFormatEntry]> => {
              const bytes =
                typeof artifact.content === 'string'
                  ? Buffer.from(artifact.content, 'utf8')
                  : artifact.content;
              await writeFile(join(outDir, artifact.path), bytes);

              return [
                artifact.format,
                {
                  path: artifact.path,
                  sha256: createHash('sha256').update(bytes).digest('hex'),
                  size: bytes.byteLength,
                },
              ];
            },
          ),
        );

        return [
          ruleSet.name,
          {
            kind: ruleSet.kind,
            entries: ruleSet.rules.size,
            sources: ruleSet.sources,
            formats: Object.fromEntries(formatEntries),
          },
        ];
      },
    ),
  );

  const manifest = {
    generated_at: timestamp,
    rulesets: Object.fromEntries(entries),
  };
  await writeFile(
    join(outDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
}

async function main(): Promise<void> {
  const startTime = performance.now();
  consola.start('Axion Rules Compiler');

  try {
    consola.info('Fetching upstream sources...');
    const [cnIp, telegramIp, dlc, cacheDomains] = await Promise.all([
      fetchLines(CHINA_OPERATOR_IP_URL),
      fetchLines(TELEGRAM_IP_URL),
      fetchDomainListCommunity(),
      fetchCacheDomains(EXCLUDED_CACHE_SERVICES),
    ]);

    consola.info('Compiling rule-sets...');
    const ip = compileIpRuleSets({ cnIp, telegramIp });
    const domain = compileDomainRuleSets({ dlc, cacheDomains });
    const ruleSets: readonly RuleSet[] = [
      ip.private,
      ip.cn,
      domain.cn,
      domain.global,
      domain.httpdns,
      domain.ai,
      domain.telegram,
      ip.telegram,
      domain.gameDownload,
    ];

    consola.info('Exporting artifacts to disk...');
    await emitArtifacts(ruleSets, EXPORTERS, 'dist', new Date().toISOString());

    const duration = (performance.now() - startTime).toFixed(1);
    consola.success(`Build completed successfully in ${duration}ms.`);
  } catch (error) {
    consola.error('Build failed with error:', error);
    process.exit(1);
  }
}

main();
