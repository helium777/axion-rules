import { DomainSet, normalizeDomain } from '../domain';
import { fetchJson, fetchLines } from './http';

const CACHE_DOMAINS_BASE_URL =
  'https://raw.githubusercontent.com/uklans/cache-domains/master/';
const WILDCARD_PREFIX = '*.';

export const CACHE_DOMAINS_MANIFEST_URL = `${CACHE_DOMAINS_BASE_URL}cache_domains.json`;

interface CacheDomainsManifest {
  readonly cache_domains: readonly {
    readonly name: string;
    readonly domain_files: readonly string[];
  }[];
}

/** Fetches and parses domains from `uklans/cache-domains`, skipping any excluded service names. */
export async function fetchCacheDomains(
  exclude: ReadonlySet<string> = new Set(),
): Promise<DomainSet> {
  const manifest = await fetchJson<CacheDomainsManifest>(
    CACHE_DOMAINS_MANIFEST_URL,
  );
  if (!Array.isArray(manifest?.cache_domains)) {
    throw new Error(
      'Malformed uklans/cache-domains manifest: missing "cache_domains" array.',
    );
  }

  const files = new Set<string>();
  for (const service of manifest.cache_domains) {
    if (exclude.has(service.name)) continue;
    for (const file of service.domain_files) {
      files.add(file);
    }
  }

  const fileLines = await Promise.all(
    [...files].map((file) => fetchLines(`${CACHE_DOMAINS_BASE_URL}${file}`)),
  );

  const exact = new Set<string>();
  const sub = new Set<string>();
  for (const lines of fileLines) {
    for (const line of lines) {
      if (line.startsWith(WILDCARD_PREFIX)) {
        const domain = normalizeDomain(line.slice(WILDCARD_PREFIX.length));
        if (domain.length > 0) sub.add(domain);
      } else {
        const domain = normalizeDomain(line);
        if (domain.length > 0) exact.add(domain);
      }
    }
  }

  return new DomainSet({ exact, sub });
}
