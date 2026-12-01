const REPOSITORY_URL = 'https://github.com/helium777/axion-rules';
const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

const STYLE = `
:root{--fg:#1c1c1c;--muted:#737373;--line:#e8e8e8;--accent:#1f5fd1;--bg:#fff;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--fg:#e4e4e4;--muted:#8a8a8a;--line:#262626;--accent:#8ab4f8;--bg:#111}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:720px;margin:0 auto;padding:80px 24px 56px}
h1,td a{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
h1{margin:0 0 40px;font-size:20px;font-weight:600;letter-spacing:-.01em}
table{width:100%;border-collapse:collapse}
th{padding:0 0 10px;border-bottom:1px solid var(--line);color:var(--muted);font-size:12px;font-weight:500;letter-spacing:.06em;text-align:left;text-transform:uppercase}
td{padding:14px 0;border-bottom:1px solid var(--line);vertical-align:baseline}
td a{font-size:14px;white-space:nowrap}
td p{margin:2px 0 0;color:var(--muted);font-size:13px}
.num{padding-left:24px;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
a{color:var(--accent);text-decoration:none;text-underline-offset:3px}
a:hover{text-decoration:underline}
footer{margin-top:32px;color:var(--muted);font-size:13px}
footer a{color:inherit;text-decoration:underline;text-decoration-color:var(--line)}
@media (max-width:560px){main{padding-top:48px}.num{padding-left:16px}}
`.trim();

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/** Formats a byte count with binary units, e.g. `150.8 KiB`. */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/** Formats a `Date` in UTC as `YYYY-MM-DD HH:MM UTC`. */
function formatUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mm = pad(date.getUTCMinutes());
  return `${y}-${m}-${d} ${hh}:${mm} UTC`;
}

/** Renders a static, dependency-free HTML index for the generated rule-sets. */
export function renderIndexHtml(
  generatedAt: Date,
  items: readonly {
    readonly name: string;
    readonly description: string;
    readonly entries: number;
    readonly path: string;
    readonly size: number;
  }[],
): string {
  const rows = items
    .map(
      (item) => `<tr>
<td><a href="${escapeHtml(item.path)}">${escapeHtml(item.name)}</a><p>${escapeHtml(item.description)}</p></td>
<td class="num">${NUMBER_FORMAT.format(item.entries)}</td>
<td class="num">${formatSize(item.size)}</td>
</tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Axion Rules</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Axion Rules</h1>
<table>
<thead><tr><th>Rule-set</th><th class="num">Entries</th><th class="num">Size</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<footer>Generated <time datetime="${generatedAt.toISOString()}">${formatUtc(generatedAt)}</time> · <a href="manifest.json">manifest</a> · <a href="${REPOSITORY_URL}">GitHub</a></footer>
</main>
</body>
</html>
`;
}
