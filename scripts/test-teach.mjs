#!/usr/bin/env node
// Tests 14.6 (npm run test:teach): a throwaway Selah with a lesson and a sermon that cite sources. In Chromium: Teach
// on a phone (the goal time, the citations shown, hidden and tapped open), the phone remote's goal, ink keeping its
// place beside a cited line, Preach's defaults, names for citations on slides (new decks, older ones and
// studies), and the text size of an ordinary note. Needs a built client.
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const { chromium } = createRequire(path.join(ROOT, 'package.json'))('playwright-core');
const PORT = Number(process.env.TEST_TEACH_PORT ?? 8640);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'teach-test-only';
const SHOTS = process.env.TEST_TEACH_SHOTS ?? null;

let failed = 0;
const check = (name, pass, detail = '') => {
  if (!pass) failed++;
  console.log(`  ${pass ? '✓' : '✗'} ${name}${!pass && detail !== '' ? ` (${String(detail).slice(0, 300)})` : ''}`);
};
const section = (name) => console.log(`\n${name}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch { /* again */ } await wait(100); } return false; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selah-teach-test-'));
const env = {
  ...process.env, NOTEAPP_MODE: 'tenant', NOTEAPP_TENANT: 'teachtest', NOTEAPP_TLS: '0', NOTEAPP_HOST: '127.0.0.1', NOTEAPP_PORT: String(PORT),
  NOTEAPP_CONTROL_PORT: String(PORT + 1), NOTEAPP_CONTROL_TOKEN: 'x'.repeat(40), NOTEAPP_DATA_DIR: path.join(dir, 'data'), NOTEAPP_STORAGE_DIR: path.join(dir, 'store'),
};
fs.mkdirSync(path.join(dir, 'store', 'files'), { recursive: true });
fs.writeFileSync(path.join(dir, 'store', '.note-app-storage'), '');
execFileSync(process.execPath, ['--input-type=module', '-e', "const a = await import('./server/auth.js'); await a.setPassword(process.env.TP); process.exit(0);"], { cwd: ROOT, env: { ...env, TP: PASSWORD }, stdio: 'ignore' });
const server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
let serverErr = '';
server.stderr.on('data', (d) => { serverErr += d; });

let cookie = '';
async function api(method, url, body) {
  const res = await fetch(BASE + url, { method, headers: { cookie, origin: BASE, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const attr = (v) => JSON.stringify(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const cite = (id, locator, label) => `<sup class="citation" data-cite="${attr([{ id, locator, label: 'page' }])}">${label}</sup>`;
const LESSON = `<h1>Hook</h1><p>We all want to be let in.</p><h1>Book</h1><ol><li><p>Grace comes first${cite('t:stott', '83', 'Stott 1979, 83')}</p><ol><li><p>Not wages (Romans 4:4)</p></li></ol></li><li><p>Faith receives it</p></li></ol><p>Paul says so twice${cite('t:hoehner', '340', 'Hoehner 2002, 340')} and means it.<sup class="citation" data-note="See also Titus 3:5.">*</sup></p><h1>Look</h1><ol><li><p>What does Paul mean by gift?${cite('t:stott', '84', 'Stott 1979, 84')}</p></li></ol><h1>Took</h1><p>Thank God for one gift this week.</p>`;

let browser = null;
try {
  for (let i = 0; i < 100; i++) { try { await fetch(`${BASE}/api/session`); break; } catch { await wait(150); } }
  await api('POST', '/api/login', { password: PASSWORD });
  await api('PUT', '/api/prefs/whatsNewSeen', { value: '99.9.9' });
  await api('PUT', '/api/prefs/tourOffered', { value: true });
  await api('POST', '/api/sources', [
    { id: 't:stott', type: 'book', title: 'The Message of Ephesians', author: [{ family: 'Stott', given: 'John' }], publisher: 'IVP', 'publisher-place': 'Downers Grove', issued: { 'date-parts': [[1979]] } },
    { id: 't:hoehner', type: 'book', title: 'Ephesians: An Exegetical Commentary', author: [{ family: 'Hoehner', given: 'Harold' }], publisher: 'Baker', 'publisher-place': 'Grand Rapids', issued: { 'date-parts': [[2002]] } },
  ]);
  const study = await api('POST', '/api/studies', { kind: 'teaching', title: 'Ephesians for adults', notebook: 'new' });
  const nb = (await api('GET', `/api/studies/${study.id}`)).notebook?.id ?? study.notebook_id;
  const lesson = await api('POST', '/api/notes', { notebook_id: nb, title: 'Saved by grace', html: LESSON });
  const items = [{ kind: 'session', title: 'Saved by grace', ref: 'Ephesians 2:1-10', note_id: lesson.id }];
  await api('POST', `/api/studies/${study.id}/items`, items).catch(() => api('POST', `/api/studies/${study.id}/items`, { items }));
  const plain = await api('POST', '/api/notes', { notebook_id: nb, title: 'An ordinary note', html: `<h2>A heading</h2><p>Ordinary words${cite('t:stott', '12', 'Stott 1979, 12')}.</p><table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>` });
  const sermon = await api('POST', '/api/sermons', { title: 'By grace', passage: 'Ephesians 2:8-9', html: `<h1>Introduction</h1><p>A door stood open${cite('t:stott', '90', 'Stott 1979, 90')}.</p><h1>Conclusion</h1><p>Come in.</p>` });
  // A Bible study has no deck: it's presented from the note itself.
  const studied = await api('POST', '/api/notes', { notebook_id: nb, title: 'A study', html: `<h2>Grace</h2><p>Studied words${cite('t:stott', '12', 'Stott 1979, 12')}.</p>` });
  await api('POST', `/api/notes/${studied.id}/bible-study`);
  // Ink written beside the cited line before 14.6: its line is known by its words, the short label among them.
  await api('PUT', `/api/notes/${lesson.id}/ink`, { strokes: [{ k: 'grace comes firststott 1979, 83#1', t: 'p', c: 'red', w: 0.09, o: 2, pts: [{ x: 0, y: 1, p: 0.5 }, { x: 3, y: 1, p: 0.5 }] }] });

  browser = await chromium.launch();
  const errors = [];
  const signedIn = async (viewport, phone = false) => {
    const ctx = await browser.newContext({ viewport, ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BASE);
    await page.evaluate(async (p) => fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) }), PASSWORD);
    await page.reload();
    await page.waitForSelector('.app, .app-side, .ar-tabbar', { timeout: 10000 });
    await page.waitForTimeout(700);
    for (const t of ['Later', 'Got it', 'Not now']) { const b = page.locator('button', { hasText: t }); if (await b.count()) await b.first().click().catch(() => {}); }
    return page;
  };
  const shot = async (page, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
  // Asked again until it's the note on show: a page still loading misses the first.
  const titles = { [lesson.id]: 'Saved by grace', [plain.id]: 'An ordinary note', [sermon.note_id]: 'By grace', [studied.id]: 'A study' };
  const openNote = (page, id) => until(async () => {
    await page.evaluate((n) => window.dispatchEvent(new CustomEvent('noteapp:open-note', { detail: n })), id);
    return until(async () => (await page.locator('.note-title').first().inputValue({ timeout: 300 })) === titles[id] && (await page.locator('.note-body').count()) > 0, 1200);
  });
  const act = async (page, label) => {
    await page.locator('button[aria-label="Note actions"]').first().click();
    await page.locator('.menu .menu-item', { hasText: label }).first().click();
  };
  const [phone, wide] = await Promise.all([signedIn({ width: 360, height: 740 }, true), signedIn({ width: 1400, height: 900 })]);

  section('Teach on a phone: the goal time');
  await openNote(phone, lesson.id);
  await act(phone, /^Teach$/);
  check('Teach opens', await until(() => phone.locator('.preach.is-teach').isVisible()));
  const goal = phone.locator('.pm-target');
  check('the goal shows beside the timer', await goal.isVisible() && /45 min/.test(await goal.innerText()), await goal.innerText().catch(() => 'none'));
  const bar = await phone.locator('.pm-bar').boundingBox();
  check('the bar is still one row', bar.height < 60, bar.height);
  await goal.click();
  const box = await phone.locator('.pm-goal').boundingBox();
  check('its box fits the screen', box && box.x >= 0 && box.x + box.width <= 360, JSON.stringify(box));
  await shot(phone, 'phone-goal');
  await phone.locator('.pm-goal-presets button', { hasText: '30' }).click();
  check('a preset changes it', await until(async () => /30 min/.test(await goal.innerText()) && /^30:00/.test(await phone.locator('.pm-time').innerText())), await phone.locator('.pm-time').innerText());
  await goal.click();
  await phone.fill('.pm-goal input', '52');
  await phone.locator('.pm-goal button', { hasText: 'Set' }).click();
  check('and any number of minutes', await until(async () => /52 min/.test(await goal.innerText())));
  await phone.locator('.pm-timer-btn').click();
  await phone.waitForTimeout(1300);
  await phone.locator('.pm-timer-btn').click();
  check('the bar is one row with the timer paused', (await phone.locator('.pm-bar').boundingBox()).height < 60);
  await goal.click();
  await phone.locator('.pm-goal button', { hasText: 'Reset the timer' }).click();
  check('Reset is in the same box', await until(async () => /^52:00/.test(await phone.locator('.pm-time').innerText())));
  await goal.click();
  await phone.locator('.pm-title').click({ position: { x: 20, y: 12 } });
  check('a tap outside closes it', await until(async () => !(await phone.locator('.pm-goal').count())));

  section('Teach: citations');
  const cites = phone.locator('.pm-cites');
  check('each cited line lists its sources, in Teach from the start', await until(async () => (await cites.count()) === 3 && await cites.first().isVisible()), await cites.count());
  const text = await phone.locator('.pm-content').innerText();
  check('formatted in full, numbered in order', /1\s+John Stott, The Message of Ephesians[\s\S]*2\s+Harold Hoehner, Ephesians[\s\S]*3\s+See also Titus 3:5[\s\S]*4\s+Stott/.test(text), text);
  check('marks are numbers', (await phone.locator('.pm-cite').evaluateAll((els) => els.map((e) => getComputedStyle(e, '::before').content.replace(/"/g, '')).join(' '))) === '1 2 3 4');
  check('under the line it cites, before its sub-points', await phone.evaluate(() => { const b = document.querySelector('.pm-cites'); return b.previousElementSibling?.tagName === 'P' && b.nextElementSibling?.tagName === 'OL'; }));
  check('the bibliography is at the end', /Bibliography[\s\S]*Hoehner[\s\S]*Stott/i.test(await phone.locator('.pm-bibliography').innerText().catch(() => '')));
  check('ink stays beside a cited line', await until(async () => (await phone.locator('.pm-ink path').count()) === 1));
  check('nothing runs off the side', await phone.evaluate(() => { const p = document.querySelector('.pm-page'); return p.scrollWidth <= p.clientWidth; }));
  await cites.first().scrollIntoViewIfNeeded();
  await shot(phone, 'phone-cites');
  await phone.locator('.pm-more').click();
  await phone.locator('.pm-tools button[aria-label="Citations"]').click();
  check('the Citations button hides them', await until(async () => !(await cites.first().isVisible()) && !(await phone.locator('.pm-bibliography').count())));
  await phone.locator('.pm-more').click();
  await phone.locator('.pm-cite').first().click();
  check('then a tap on a number opens that line’s', await until(async () => await cites.nth(0).isVisible() && !(await cites.nth(1).isVisible())));
  await phone.locator('.pm-cite').first().click();
  check('and closes it', await until(async () => !(await cites.nth(0).isVisible())));
  await phone.locator('.pm-cite').last().click();
  check('a tap on a question’s number doesn’t tick it off', await until(async () => await cites.last().isVisible()) && (await phone.locator('.pm-question.is-asked').count()) === 0);
  await phone.locator('.pm-question > p').click({ position: { x: 20, y: 10 } });
  check('a tap on the question does', await until(async () => (await phone.locator('.pm-question.is-asked').count()) === 1));

  section('The phone remote: the goal time');
  const remote = await phone.context().newPage();
  remote.on('pageerror', (e) => errors.push(e.message));
  await remote.goto(`${BASE}/#remote`);
  check('it follows the lesson', await until(async () => (await remote.locator('.remote-title').innerText()) === 'Saved by grace'));
  const rgoal = remote.locator('.remote-goal-btn');
  check('with its goal', await until(async () => /52 min/.test(await rgoal.innerText())));
  await rgoal.click();
  await remote.locator('.remote-goal button', { hasText: '+5' }).click();
  check('+5 changes it here and in Teach', await until(async () => /57 min/.test(await rgoal.innerText()) && /57 min/.test(await goal.innerText())), `${await rgoal.innerText()} / ${await goal.innerText()}`);
  await remote.locator('.remote-goal-presets button', { hasText: '40' }).click();
  check('so does a preset', await until(async () => /40 min/.test(await rgoal.innerText()) && /40 min/.test(await goal.innerText())));
  await shot(remote, 'remote-goal');
  await remote.locator('.remote-goal button', { hasText: 'None' }).click();
  check('None takes it off', await until(async () => /Set a goal/.test(await rgoal.innerText()) && /Set a goal/.test(await goal.innerText())));
  check('a wrong command is refused', await api('POST', '/api/slides/live/command', { note: lesson.id, cmd: 'nope' }).then(() => false, () => true));
  await remote.close();

  section('Preach, on a computer');
  await openNote(wide, sermon.note_id);
  await act(wide, /^Preach$/);
  await until(() => wide.locator('.preach').isVisible());
  check('Preach starts with citations hidden', await until(async () => (await wide.locator('.pm-cites').count()) === 1) && !(await wide.locator('.pm-cites').isVisible()));
  await wide.locator('.pm-tools button[aria-label="Citations"]').click();
  check('the same button shows them', await until(() => wide.locator('.pm-cites').isVisible()));
  await wide.keyboard.press('Escape');
  await until(async () => !(await wide.locator('.preach').count()), 3000);
  await openNote(wide, lesson.id);
  await act(wide, /^Teach$/);
  await until(() => wide.locator('.pm-cites').first().isVisible());
  await shot(wide, 'wide-teach');
  await wide.evaluate(() => (document.fullscreenElement ? document.exitFullscreen() : null));
  await wide.waitForTimeout(300);
  await wide.setViewportSize({ width: 820, height: 1100 });
  check('a tablet’s bar is one row, tools closed', (await wide.locator('.pm-bar').boundingBox()).height < 70);
  await wide.locator('.pm-more').click();
  check('and open', (await wide.locator('.pm-bar').boundingBox()).height < 70, (await wide.locator('.pm-bar').boundingBox()).height);
  await shot(wide, 'tablet-tools');
  await wide.setViewportSize({ width: 1400, height: 900 });
  await wide.keyboard.press('Escape');
  await wide.locator('label, button', { hasText: 'Not yet, just leave' }).first().click().catch(() => {});
  await wide.locator('.modal button', { hasText: /^OK$/ }).click().catch(() => {});
  await until(async () => !(await wide.locator('.preach').count()), 3000);

  section('Slides: a citation is who said it, by full name');
  const deckOf = async (id) => (await api('GET', `/api/notes/${id}/slides`)).deck;
  const wordsOf = (d) => d.slides.map((s) => [s.title, s.text, s.answer, ...(s.points ?? []).map((p) => p.text)].filter(Boolean).join(' / ')).join('\n');
  const isNamed = (t) => /Grace comes first \(John Stott\)/.test(t) && /mean by gift\? \(John Stott\)/.test(t) && !/19\d\d|20\d\d/.test(t);
  const deck = await deckOf(lesson.id);
  check('a new deck has names, with no year or page', isNamed(wordsOf(deck)), wordsOf(deck));
  check('each slide still knows its place in the note', deck.slides.find((s) => s.type === 'question').anchor === 'What does Paul mean by gift?Stott 1979, 84');
  // The deck as 14.6 made it, with one title changed by hand and speaker notes.
  const older = structuredClone(deck);
  const point = older.slides.find((s) => /^Grace comes first/.test(s.title));
  const asked = older.slides.find((s) => s.type === 'question');
  point.gen.title = 'Grace comes firstStott 1979, 83';
  Object.assign(point, { title: 'Grace first! Stott 1979, 83', notes: 'Slow down here' });
  asked.gen.title = 'What does Paul mean by gift?Stott 1979, 84';
  asked.title = asked.gen.title;
  await api('PUT', `/api/notes/${lesson.id}/slides`, { deck: older });
  await wide.reload();
  await openNote(wide, lesson.id);
  await act(wide, 'Slides…');
  await until(() => wide.locator('.se-dialog .se-panel').isVisible());
  check('an older deck gets names when it opens', await until(async () => { const t = wordsOf(await deckOf(lesson.id)); return /mean by gift\? \(John Stott\)/.test(t) && !/1979/.test(t); }), wordsOf(await deckOf(lesson.id)));
  const kept = (await deckOf(lesson.id)).slides.find((s) => s.id === point.id);
  check('your own words and speaker notes stay', kept.title === 'Grace first! (John Stott)' && kept.notes === 'Slow down here', JSON.stringify(kept));
  await wide.waitForTimeout(500);
  check('and nothing is said to have changed in the note', !(await wide.locator('.se-banner, .se-flag').count()), await wide.locator('.se-banner').innerText().catch(() => ''));
  await wide.locator('.se-dialog [class*="se-"]', { hasText: 'mean by gift?' }).last().click().catch(() => {});
  await shot(wide, 'slides-names');
  const places = await wide.locator('.se-dialog select option').allTextContents();
  check('the places in the note to choose from read the same way', places.some((t) => /gift\? \(John Stott\)/.test(t)) && !places.some((t) => /1979/.test(t)), places.join(' | '));
  await wide.locator('.se-dialog .sb-header button[aria-label="Close"]').click();
  // Out of reach: shown by the short label's name for now, but not kept that way.
  await api('PUT', `/api/notes/${lesson.id}/slides`, { deck: older });
  await wide.route('**/api/sources*', (r) => r.abort());
  await wide.reload();
  await openNote(wide, lesson.id);
  await act(wide, 'Slides…');
  await until(() => wide.locator('.se-dialog .se-panel').isVisible());
  await wide.waitForTimeout(1200);
  check('a deck isn’t changed while the names can’t be read', /1979/.test(wordsOf(await deckOf(lesson.id))));
  await wide.locator('.se-dialog .sb-header button[aria-label="Close"]').click();
  await wide.unroute('**/api/sources*');
  await wide.reload();
  await openNote(wide, lesson.id);
  await act(wide, /^Teach$/);
  check('Teach gives an older deck names too', await until(async () => !/1979/.test(wordsOf(await deckOf(lesson.id)))));
  await wide.keyboard.press('Escape');
  await wide.locator('label, button', { hasText: 'Not yet, just leave' }).first().click({ timeout: 2000 }).catch(() => {});
  await wide.locator('.modal button', { hasText: /^OK$/ }).click({ timeout: 2000 }).catch(() => {});
  await until(async () => !(await wide.locator('.preach').count()), 3000);
  await openNote(wide, studied.id);
  await act(wide, /^Present$/);
  check('so does a study when it’s presented', await until(async () => { const t = await wide.locator('.present-slide').innerText(); if (/Studied words/.test(t)) return /Studied words \(John Stott\)\./.test(t); await wide.keyboard.press('ArrowRight'); return false; }), await wide.locator('.present-slide').innerText().catch(() => 'none'));
  await wide.keyboard.press('Escape');
  await until(async () => !(await wide.locator('.present').count()), 3000);

  section('An author–date style, and the sources out of reach');
  await api('PUT', '/api/prefs/citationStyle', { value: 'apa' });
  await wide.reload();
  await openNote(wide, lesson.id);
  await act(wide, /^Teach$/);
  check('citations read in the text; only the footnote is listed', await until(async () => (await wide.locator('.pm-cite.is-in-text').first().evaluate((e) => getComputedStyle(e, '::before').content)).includes('Stott, 1979') && (await wide.locator('.pm-cites').count()) === 1), await wide.locator('.pm-cites').count());
  await shot(wide, 'wide-apa');
  await wide.route('**/api/sources*', (r) => r.abort());
  await api('PUT', '/api/prefs/citationStyle', { value: null });
  await wide.reload();
  await openNote(wide, lesson.id);
  await act(wide, /^Teach$/);
  check('with no connection the short labels stand in', await until(async () => /Stott 1979, 83/.test(await wide.locator('.pm-cites').first().innerText())), await wide.locator('.pm-cites').first().innerText().catch(() => 'none'));
  await wide.unroute('**/api/sources*');
  await wide.reload();

  section('Text size of an ordinary note');
  await openNote(wide, plain.id);
  const px = (page, sel) => page.locator(sel).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  await until(async () => /Ordinary words/.test(await wide.locator('.note-body').first().innerText()));
  await until(() => wide.locator('.citation-notes').first().isVisible());
  const sizes = async () => Object.fromEntries(await Promise.all(['.note-body', '.note-body h2', '.note-body td', '.citation-notes'].map(async (s) => [s, await px(wide, s)])));
  const before = await sizes();
  await wide.locator('.note-meta button[aria-label="Text size"]').click();
  const larger = wide.locator('.size-bar button[aria-label="Larger text"]');
  await larger.click(); await larger.click();
  const after = await sizes();
  check('A+ twice: body, headings, tables and footnotes are all 125%', Object.keys(before).every((k) => Math.abs(after[k] / before[k] - 1.25) < 0.01), JSON.stringify({ before, after }));
  await shot(wide, 'note-size');
  const html = (await api('GET', `/api/notes/${plain.id}`)).html;
  check('the note itself isn’t changed', !/font-size/.test(html));
  await wide.reload();
  await openNote(wide, plain.id);
  check('it’s kept on this device', await until(async () => Math.abs((await px(wide, '.note-body')) - after['.note-body']) < 0.1));
  await wide.locator('.note-meta button[aria-label="Text size"]').click();
  await wide.locator('.size-bar .size-now').click();
  check('the percentage goes back to the usual size', await until(async () => Math.abs((await px(wide, '.note-body')) - before['.note-body']) < 0.1));

  const p2 = await phone.context().newPage();
  p2.on('pageerror', (e) => errors.push(e.message));
  await p2.goto(BASE);
  await p2.waitForSelector('.ar-tabbar');
  await openNote(p2, plain.id);
  const was = await px(p2, '.note-body');
  await act(p2, 'Text size…');
  await p2.locator('.size-bar button[aria-label="Larger text"]').click();
  check('on a phone, from the ⋯ menu', await until(async () => (await px(p2, '.note-body')) > was));
  await shot(p2, 'phone-size');
  check('no errors on the page', errors.length === 0, errors.join(' | '));
} catch (e) {
  failed++;
  console.error(`\n✗ ${e.stack ?? e}\n${serverErr.slice(-1500)}`);
} finally {
  await browser?.close();
  server.kill();
  await wait(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still closing */ }
}
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
