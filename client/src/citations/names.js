import { cachedSource, loadSources } from './index.js';

/**
 * Citations on slides: only who said it, by full name ("John Stott"), where the note has a footnote or
 * "(Stott, 1979, p. 83)". No title, year or page, and a plain footnote is left off.
 */
const CITES = 'sup.citation, sup[data-cite], sup[data-note]';
export const hasCitations = (html) => /<sup\b[^>]*(\bcitation\b|data-cite|data-note)/.test(html ?? '');

const itemsOf = (sup) => { try { return JSON.parse(sup.getAttribute('data-cite') || '[]'); } catch { return []; } };
const parse = (html) => new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;

/** Fetches the sources a note cites, so their names are at hand; false when it couldn't (the short labels stand in). */
export async function loadCited(html) {
  if (!hasCitations(html)) return true;
  const ids = [...new Set([...parse(html).querySelectorAll(CITES)].flatMap(itemsOf).map((i) => i.id))];
  return !ids.length || loadSources(ids).then(() => true, () => false);
}

const fullName = (n) => {
  if (n.literal) return n.literal.trim();
  const last = [n['dropping-particle'], n['non-dropping-particle'], n.family].filter(Boolean).join(' ').replace(/(['’]) /g, '$1');
  return [n.given, last, n.suffix].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
};
/** A source's authors (or editors) by full name; its title when it names no one. */
export function sourceNames(csl) {
  const people = ['author', 'editor', 'translator'].map((k) => (csl[k] ?? []).map(fullName).filter(Boolean)).find((l) => l.length) ?? [];
  if (people.length > 3) return `${people[0]} et al.`;
  if (people.length === 3) return `${people[0]}, ${people[1]}, and ${people[2]}`;
  return people.join(' and ') || (csl.title ?? '').trim();
}
/** Who a citation names. A source that isn't there any more is known by its label: "Stott 1979, 83" is Stott. */
function citedNames(items, label) {
  const labels = label.split('; ');
  return items.map((i, at) => {
    const csl = cachedSource(i.id);
    return csl ? sourceNames(csl) : (labels[at] ?? '').replace(/(,| \d{4}).*$/, '').trim();
  }).filter(Boolean);
}

// ---------- text with its citations set aside ----------
// Each citation is one character from Unicode's private range while the note is read as an outline, so nothing takes it
// for words, numbers or a Bible reference; then it's written as names, or as its label (how the note's own text has it).
const FIRST = 0xe000;
const MAX = 6000;
const RUN = /\s*[\ue000-\uf770]+/g;
const ANY = /[\ue000-\uf770]/;

/** { html, cites }: the note with each citation as one character, and who and what label each one is. */
export function setAside(html) {
  if (!hasCitations(html)) return { html, cites: [] };
  const body = parse(html);
  const cites = [];
  for (const sup of [...body.querySelectorAll(CITES)].slice(0, MAX)) {
    const items = itemsOf(sup);
    const label = sup.textContent;
    sup.replaceWith(String.fromCharCode(FIRST + cites.length));
    cites.push({ label, names: items.length ? citedNames(items, label) : [] });
  }
  body.normalize();
  return { html: body.innerHTML, cites };
}
export const withLabels = (text, cites) => (cites.length ? text.replace(/[\ue000-\uf770]/g, (c) => cites[c.charCodeAt(0) - FIRST]?.label ?? '') : text);
const inBrackets = (names, line) => {
  const add = [...new Set(names)].filter((n) => !line.includes(n)); // "John Stott says…" already says who
  return add.length ? ` (${add.join('; ')})` : '';
};
/** `line` is the whole line the text is in, when the text is only a piece of it. */
export const withNames = (text, cites, line = text) => (cites.length
  ? text.replace(RUN, (run) => inBrackets([...run.trim()].flatMap((c) => cites[c.charCodeAt(0) - FIRST]?.names ?? []), line)).trim() : text);

/**
 * Text that already has the labels in it (a slide from 14.6 or earlier), with names instead. Only a label with a year or a
 * page in it: "Stott" alone could be your own words, or part of the name just put there.
 */
export function relabel(text, cites) {
  let out = text ?? '';
  const known = new Map(cites.filter((c) => c.names.length && /\d/.test(c.label) && !c.names.some((n) => n.includes(c.label.trim()))).map((c) => [c.label.trim(), c.names]));
  for (const [label, names] of [...known].sort((a, b) => b[0].length - a[0].length)) {
    if (!out.includes(label)) continue;
    const quoted = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\s*(?:\\(${quoted}\\)|${quoted}(?!\\d))`, 'g'), () => inBrackets(names, out)).trim();
  }
  return out;
}

/** A note's HTML with names for its citations, for presenting a plain note. */
export function namedHtml(html) {
  const { html: aside, cites } = setAside(html);
  if (!cites.length) return html;
  const body = parse(aside);
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walk.nextNode()) if (ANY.test(walk.currentNode.data)) texts.push(walk.currentNode);
  for (const t of texts) {
    const line = t.parentElement.closest('p, li, h1, h2, h3, h4, h5, h6, td, th')?.textContent ?? t.data;
    t.data = t.data.replace(RUN, (run) => inBrackets([...run.trim()].flatMap((c) => cites[c.charCodeAt(0) - FIRST]?.names ?? []), line));
  }
  return body.innerHTML;
}
