const FETCH_TIMEOUT_MS = 30_000;

/** Fetches a URL as UTF-8 text with a bounded timeout and status check. */
export async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
    );
  }
  return response.text();
}

/** Fetches and parses a JSON document from a URL. */
export async function fetchJson<T>(url: string): Promise<T> {
  return JSON.parse(await fetchText(url)) as T;
}

/** Splits a line-oriented text payload, stripping `#` comments and blank lines. */
export function parseLines(text: string): readonly string[] {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const commentIdx = line.indexOf('#');
      return (commentIdx === -1 ? line : line.slice(0, commentIdx)).trim();
    })
    .filter((line) => line.length > 0);
}

/** Fetches a line-oriented text file, stripping `#` comments and blank lines. */
export async function fetchLines(url: string): Promise<readonly string[]> {
  return parseLines(await fetchText(url));
}
