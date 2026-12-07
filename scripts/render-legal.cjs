'use strict';
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const LINK_REWRITES = {
  'PRIVACY_POLICY.md': '/privacy',
  'TERMS_OF_SERVICE.md': '/terms'
};

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function renderInline(raw) {
  const codeSpans = [];
  const linkSpans = [];
  const withPlaceholders = String(raw).replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  let html = escapeHtml(withPlaceholders);
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawHref) => {
    const hashIndex = rawHref.indexOf('#');
    const baseHref = hashIndex >= 0 ? rawHref.slice(0, hashIndex) : rawHref;
    const hash = hashIndex >= 0 ? rawHref.slice(hashIndex) : '';
    const rewritten = Object.hasOwn(LINK_REWRITES, baseHref) ? LINK_REWRITES[baseHref] + hash : rawHref;
    if (!/^(https?:\/\/|mailto:|\/|#)/.test(rewritten)) return label;
    const rewrittenPath = rewritten.split('#')[0];
    const legalAttr = rewrittenPath === '/terms' ? ' data-legal="terms"' : (rewrittenPath === '/privacy' ? ' data-legal="privacy"' : '');
    const extAttr = rewritten.startsWith('http') ? ' target="_blank" rel="noopener noreferrer"' : '';
    const idx = linkSpans.push(`<a href="${rewritten}"${legalAttr}${extAttr}>${label}</a>`) - 1;
    return `\u0000LINK${idx}\u0000`;
  });
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  html = html.replace(/(^|[\s(>])(support@ububall\.com)(?=$|[\s).,;:!?<])/g, '$1<a href="mailto:$2">$2</a>');
  html = html.replace(/\u0000LINK(\d+)\u0000/g, (_, idx) => linkSpans[Number(idx)]);
  return html.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)]);
}

function splitTableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}

function renderList(lines, start, baseIndent) {
  const firstMatch = /^(\s*)(?:(\d+)\.|(-))\s+(.*)$/.exec(lines[start]);
  const ordered = Boolean(firstMatch[2]);
  const tag = ordered ? 'ol' : 'ul';
  const items = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) break;
    const m = /^(\s*)(?:(\d+)\.|(-))\s+(.*)$/.exec(line);
    if (!m) break;
    const indent = m[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      const nested = renderList(lines, i, indent);
      if (items.length) items[items.length - 1] += '\n' + nested.html;
      else items.push(nested.html);
      i = nested.next;
      continue;
    }
    if (Boolean(m[2]) !== ordered) break;
    let body = renderInline(m[4]);
    i++;
    while (i < lines.length && lines[i].trim()) {
      const nextList = /^(\s*)(?:(\d+)\.|(-))\s+(.*)$/.exec(lines[i]);
      if (nextList) {
        if (nextList[1].length > baseIndent) {
          const nested = renderList(lines, i, nextList[1].length);
          body += '\n' + nested.html;
          i = nested.next;
          continue;
        }
        break;
      }
      if (/^(#{1,6}\s|---\s*$|\|)/.test(lines[i].trim())) break;
      body += ' ' + renderInline(lines[i].trim());
      i++;
    }
    items.push(`<li>${body}</li>`);
  }
  return { html: `<${tag}>\n${items.join('\n')}\n</${tag}>`, next: i };
}

function renderMarkdown(markdown) {
  const lines = String(markdown).replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }
    if (/^---+$/.test(trimmed)) {
      blocks.push('<hr>');
      i++;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const level = heading[1].length;
      const id = slugify(heading[2]);
      blocks.push(`<h${level}${id ? ` id="${id}"` : ''}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|\s*:?-{3,}/.test(lines[i + 1].trim())) {
      const headers = splitTableCells(trimmed).map(c => `<th>${renderInline(c)}</th>`).join('');
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = splitTableCells(lines[i]).map(c => `<td>${renderInline(c)}</td>`).join('');
        rows.push(`<tr>${cells}</tr>`);
        i++;
      }
      blocks.push(`<div class="legal-table-wrap"><table><thead><tr>${headers}</tr></thead><tbody>${rows.join('\n')}</tbody></table></div>`);
      continue;
    }
    const listMatch = /^(\s*)(?:(\d+)\.|(-))\s+/.exec(line);
    if (listMatch) {
      const rendered = renderList(lines, i, listMatch[1].length);
      blocks.push(rendered.html);
      i = rendered.next;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() &&
           !/^(#{1,3}\s|---+$|\|)/.test(lines[i].trim()) &&
           !/^(\s*)(?:(\d+)\.|(-))\s+/.test(lines[i])) {
      const hasHardBreak = /  $/.test(lines[i]);
      para.push(renderInline(lines[i].trim()) + (hasHardBreak ? '<br>' : ''));
      i++;
    }
    blocks.push(`<p>${para.join('\n').replace(/<br>\n/g, '<br>')}</p>`);
  }
  return blocks.join('\n');
}

function renderDocument({ title, activeSlug, bodyHtml }) {
  const navTerms = activeSlug === 'terms'
    ? '<a href="/terms" aria-current="page">Terms of Service</a>'
    : '<a href="/terms">Terms of Service</a>';
  const navPrivacy = activeSlug === 'privacy'
    ? '<a href="/privacy" aria-current="page">Privacy Policy</a>'
    : '<a href="/privacy">Privacy Policy</a>';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · Ububall</title>
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="icon" href="favicon.ico" sizes="32x32">
  <style>
    @font-face { font-family: 'DM Sans'; src: url('assets/DMSans-Variable.woff2') format('woff2'); font-weight: 100 1000; font-display: swap; }
    :root { color-scheme: dark; --bg: #101112; --card: #181a1d; --elevated: #22252a; --border: #2e3238; --text: #f1f3f5; --muted: #a3abb6; --accent: #f5a623; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.62 'DM Sans', system-ui, -apple-system, sans-serif; }
    .legal-bar { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .75rem; padding: .75rem 1.25rem; background: rgba(16, 17, 18, .92); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); }
    .legal-back { display: inline-flex; align-items: center; gap: .5rem; color: var(--text); text-decoration: none; font-weight: 700; font-size: .9375rem; }
    .legal-back:hover { color: var(--accent); }
    .legal-back img { height: 1.375rem; width: auto; }
    .legal-switch { display: flex; gap: .5rem; }
    .legal-switch a { color: var(--muted); text-decoration: none; font-size: .875rem; font-weight: 600; padding: .35rem .7rem; border-radius: .5rem; }
    .legal-switch a:hover { background: var(--elevated); color: var(--text); }
    .legal-switch a[aria-current="page"] { background: var(--elevated); color: var(--accent); }
    .legal-wrap { max-width: 54rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    .legal-doc h1 { margin: 0 0 .75rem; font-size: clamp(1.65rem, 3vw, 2.15rem); line-height: 1.2; }
    .legal-doc h2 { margin: 2rem 0 .75rem; font-size: 1.25rem; line-height: 1.3; color: var(--text); }
    .legal-doc h3 { margin: 1.35rem 0 .5rem; font-size: 1.05rem; line-height: 1.35; color: var(--text); }
    .legal-doc p, .legal-doc li { color: #d8dde4; }
    .legal-doc ul, .legal-doc ol { padding-left: 1.35rem; margin: .6rem 0 1rem; }
    .legal-doc li { margin: .35rem 0; }
    .legal-doc hr { border: 0; border-top: 1px solid var(--border); margin: 1.75rem 0; }
    .legal-doc a { color: var(--accent); text-underline-offset: .15em; }
    .legal-doc code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: .875em; background: var(--elevated); padding: .12rem .38rem; border-radius: .3rem; color: var(--text); }
    .legal-table-wrap { overflow-x: auto; margin: 1rem 0 1.25rem; border: 1px solid var(--border); border-radius: .75rem; background: var(--card); }
    .legal-doc table { width: 100%; border-collapse: collapse; font-size: .9rem; }
    .legal-doc th, .legal-doc td { text-align: left; vertical-align: top; padding: .65rem .85rem; border-bottom: 1px solid var(--border); }
    .legal-doc th { background: var(--elevated); color: var(--text); font-weight: 700; }
    .legal-doc tr:last-child td { border-bottom: 0; }
  </style>
</head>
<body>
  <header class="legal-bar">
    <a class="legal-back" href="/"><img src="assets/ububall-logo.svg" alt="ububall"><span>Back to Ububall</span></a>
    <nav class="legal-switch" aria-label="Legal documents">${navTerms}${navPrivacy}</nav>
  </header>
  <div class="legal-wrap">
    <main id="legal-content" class="legal-doc">
${bodyHtml}
    </main>
  </div>
</body>
</html>
`;
}

function renderLegalPages(root, targetDir) {
  const specs = [
    { source: 'TERMS_OF_SERVICE.md', out: 'terms.html', title: 'Terms of Service', activeSlug: 'terms' },
    { source: 'PRIVACY_POLICY.md', out: 'privacy.html', title: 'Privacy Policy', activeSlug: 'privacy' }
  ];
  for (const spec of specs) {
    const md = readFileSync(join(root, spec.source), 'utf8');
    const bodyHtml = renderMarkdown(md);
    const fullHtml = renderDocument({ title: spec.title, activeSlug: spec.activeSlug, bodyHtml });
    writeFileSync(join(targetDir, spec.out), fullHtml, 'utf8');
  }
}

module.exports = { renderMarkdown, renderDocument, renderLegalPages };
