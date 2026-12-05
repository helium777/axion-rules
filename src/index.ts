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
import { renderIndexHtml } from './site';
import { fetchCacheDomains } from './sources/cache-domains';
import { fetchDomainListCommunity } from './sources/dlc';
import { fetchLines } from './sources/http';
import { CHINA_OPERATOR_IP_URL, TELEGRAM_IP_URL } from './sources/ip';

const EXPORTERS: readonly Exporter[] = [renderAxion];

async function emitArtifacts(
  ruleSets: readonly RuleSet[],
  exporters: readonly Exporter[],
  outDir: string,
  generatedAt: Date,
): Promise<void> {
  const rendered = ruleSets.map((ruleSet) => ({
    ruleSet,
    artifacts: exporters
      .map((exporter) => exporter(ruleSet))
      .filter((artifact): artifact is RenderedArtifact => artifact !== null),
  }));

  const seenPaths = new Set<string>(['manifest.json', 'index.html']);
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
    rendered.map(async ({ ruleSet, artifacts }) => {
      const formatEntries = await Promise.all(
        artifacts.map(async (artifact) => {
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
          ] as const;
        }),
      );

      return [
        ruleSet.name,
        {
          kind: ruleSet.kind,
          description: ruleSet.description,
          entries: ruleSet.rules.size,
          sources: ruleSet.sources,
          formats: Object.fromEntries(formatEntries),
        },
      ] as const;
    }),
  );

  const manifest = {
    generated_at: generatedAt.toISOString(),
    rulesets: Object.fromEntries(entries),
  };
  const indexItems = entries.flatMap(([name, entry]) => {
    const primary = entry.formats.axion;
    return primary
      ? [
          {
            name,
            description: entry.description,
            entries: entry.entries,
            path: primary.path,
            size: primary.size,
          },
        ]
      : [];
  });
  await Promise.all([
    writeFile(
      join(outDir, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    ),
    writeFile(
      join(outDir, 'index.html'),
      renderIndexHtml(generatedAt, indexItems),
      'utf8',
    ),
  ]);
}

async function main(): Promise<void> {
  const startTime = performance.now();
  consola.start('Axion Rules');

  try {
    consola.info('Fetching upstream sources...');
    const [cnIp, telegramIp, dlc, cacheDomains] = await Promise.all([
      fetchLines(CHINA_OPERATOR_IP_URL),
      fetchLines(TELEGRAM_IP_URL),
      fetchDomainListCommunity(),
      fetchCacheDomains(EXCLUDED_CACHE_SERVICES),
    ]);

    consola.info('Compiling rulesets...');
    const ip = compileIpRuleSets({ cnIp, telegramIp });
    const domain = compileDomainRuleSets({ dlc, cacheDomains });
    const ruleSets: readonly RuleSet[] = [
      ip.private,
      domain.private,
      ip.lan,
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
    await emitArtifacts(ruleSets, EXPORTERS, 'dist', new Date());

    const duration = (performance.now() - startTime).toFixed(1);
    consola.success(`Build completed successfully in ${duration}ms.`);
  } catch (error) {
    consola.error('Build failed with error:', error);
    process.exit(1);
  }
}

main();
