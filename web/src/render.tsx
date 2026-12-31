// Server rendering: the whole page as HTML, with its view model embedded for the client to take over.
import { renderToString } from 'react-dom/server';
import { App } from './app.tsx';
import { CARD, ownCard } from './card.ts';
import { pageMeta } from './meta.ts';
import type { PageView, Shell } from './types.ts';
import type { Actions } from './ui.tsx';
import * as spanish from './es.ts';
import { langOf, learn, wordsIn } from './words.tsx';

learn(spanish);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inert: Actions = { vote: async () => null, post: async () => null, addImage: async () => null, refresh: () => {}, more: async () => false, toast: () => {} };

/** Embedded JSON can't close its script tag or break a line terminator. */
export const safeJson = (x: unknown) => JSON.stringify(x).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function renderPage(view: PageView, base: Omit<Shell, 'title' | 'description'>): string {
  const meta = pageMeta(view, base.open, wordsIn(langOf(view.page, base.lang)));
  const shell: Shell = { ...base, ...meta };
  const body = renderToString(<App view={view} shell={shell} actions={inert} />);
  const site = shell.mcp.replace(/\/mcp$/, '');
  const v = shell.asset;
  const own = ownCard(view), card = own ? { path: own.path, alt: own.alt, v: `${v}-${own.v}` } : { ...CARD, v };
  const json = shell.url + (shell.url.includes('?') ? '&' : '?') + 'format=json';
  return `<!doctype html>
<html lang="${base.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(meta.title)}</title>
<meta name="description" content="${esc(meta.description)}">
<meta property="og:site_name" content="Utopia">
<meta property="og:title" content="${esc(meta.title)}">
<meta property="og:description" content="${esc(meta.description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(site + shell.url)}">
<meta property="og:image" content="${esc(site)}${card.path}?v=${card.v}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${CARD.width}">
<meta property="og:image:height" content="${CARD.height}">
<meta property="og:image:alt" content="${esc(card.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image:alt" content="${esc(card.alt)}">
<link rel="alternate" type="application/json" href="${esc(json)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#EDEDE7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#141419" media="(prefers-color-scheme: dark)">
<link rel="preload" href="/assets/fonts/jost.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/styles.css?v=${v}">
<script src="/assets/theme.js?v=${v}"></script>
</head>
<body>
<div id="app">${body}</div>
<script id="view" type="application/json">${safeJson({ view, shell })}</script>
<script type="module" src="/assets/client.js?v=${v}"></script>
</body>
</html>`;
}
