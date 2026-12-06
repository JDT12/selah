#!/usr/bin/env node
// Tests sharing Desk projects (npm run test:sharing): a throwaway share hub and two Selahs (alice, bob). Alice shares a
// teaching series, a course and a writing project with bob; bob's Selah gets each one's Desk page (schedule, weeks and
// aims, chapters) with the notes, and in Chromium a shared project opens on that page, its notes opening from it.
// Needs a built client. Exits 1 when something failed. TEST_SHARING_SHOTS=<folder> saves screenshots.
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const { chromium } = createRequire(path.join(ROOT, 'package.json'))('playwright-core');
const BASE_PORT = Number(process.env.TEST_SHARING_PORT ?? 8650);
const PASSWORD = 'sharing-test-only';
const SHOTS = process.env.TEST_SHARING_SHOTS ?? null;
const HUB_TOKEN = 'h'.repeat(40);

let failed = 0;
const check = (name, pass, detail = '') => {
  if (!pass) failed++;
  console.log(`  ${pass ? '✓' : '✗'} ${name}${!pass && detail ? ` (${String(detail).slice(0, 300)})` : ''}`);
};
const section = (name) => console.log(`\n${name}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch { /* again */ } await wait(250); } return false; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selah-sharing-test-'));
const procs = [];
let errs = '';
const run = (env) => {
  const p = spawn(process.execPath, [env.NOTEAPP_HUB_DIR ? 'server/hub/main.js' : 'server/index.js'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  p.stderr.on('data', (d) => { errs += d; });
  procs.push(p);
};

// The hub
const HUB = BASE_PORT;
fs.mkdirSync(path.join(dir, 'hub'), { recursive: true });
run({ NOTEAPP_HUB_DIR: path.join(dir, 'hub'), NOTEAPP_HUB_PORT: String(HUB), NOTEAPP_HUB_CONTROL_PORT: String(HUB + 1), NOTEAPP_HUB_HOST: '127.0.0.1',
  NOTEAPP_HUB_CONTROL_HOST: '127.0.0.1', NOTEAPP_HUB_CONTROL_TOKEN: HUB_TOKEN, NOTEAPP_LOG_LEVEL: 'warn' });

// Two Selahs
const selah = (slug, n) => {
  const port = BASE_PORT + 10 + n * 2;
  const d = path.join(dir, slug);
  const env = {
    NOTEAPP_MODE: 'tenant', NOTEAPP_TENANT: slug, NOTEAPP_TLS: '0', NOTEAPP_HOST: '127.0.0.1', NOTEAPP_PORT: String(port),
    NOTEAPP_CONTROL_PORT: String(port + 1), NOTEAPP_CONTROL_TOKEN: 'x'.repeat(40), NOTEAPP_DATA_DIR: path.join(d, 'data'), NOTEAPP_STORAGE_DIR: path.join(d, 'store'),
    NOTEAPP_HUB_URL: `http://127.0.0.1:${HUB}`, NOTEAPP_HUB_KEY: `${slug}-key-${'k'.repeat(40)}`, NOTEAPP_SHARE_CHECK_MS: '1000',
  };
  fs.mkdirSync(path.join(d, 'store', 'files'), { recursive: true });
  fs.writeFileSync(path.join(d, 'store', '.note-app-storage'), '');
  execFileSync(process.execPath, ['--input-type=module', '-e', "const a = await import('./server/auth.js'); await a.setPassword(process.env.TP); process.exit(0);"], { cwd: ROOT, env: { ...process.env, ...env, TP: PASSWORD }, stdio: 'ignore' });
  let cookie = '';
  const base = `http://127.0.0.1:${port}`;
  const api = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, origin: base, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${slug} ${method} ${url}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  return { slug, base, env, api, start: () => run(env) };
};
const alice = selah('alice', 0);
const bob = selah('bob', 1);

const control = (method, url, body) => fetch(`http://127.0.0.1:${HUB + 1}${url}`, {
  method, headers: { authorization: `Bearer ${HUB_TOKEN}`, 'x-control-token': HUB_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(body),
}).then(async (r) => { if (!r.ok) throw new Error(`hub ${url}: ${r.status} ${await r.text()}`); return r.json(); });

let browser = null;
try {
  await until(() => fetch(`http://127.0.0.1:${HUB + 1}/control/health`, { headers: { authorization: `Bearer ${HUB_TOKEN}`, 'x-control-token': HUB_TOKEN } }).then((r) => r.ok));
  for (const t of [alice, bob]) await control('PUT', `/control/tenants/${t.slug}`, { name: t.slug[0].toUpperCase() + t.slug.slice(1), key: t.env.NOTEAPP_HUB_KEY, active: true, sharing: true });
  alice.start();
  bob.start();
  for (const t of [alice, bob]) {
    await until(() => fetch(`${t.base}/api/session`).then(() => true));
    await t.api('POST', '/api/login', { password: PASSWORD });
    await t.api('PUT', '/api/prefs/whatsNewSeen', { value: '99.9.9' });
    await until(async () => (await t.api('GET', '/api/sharing')).enabled);
  }
  await until(async () => (await alice.api('GET', '/api/sharing')).contacts.some((c) => c.slug === 'bob' && c.status === 'accepted'));

  section('A teaching series');
  const series = await alice.api('POST', '/api/studies', { kind: 'teaching', title: 'Ephesians for adults', description: 'Six weeks in Ephesians.', notebook: 'new' });
  const nb = (await alice.api('GET', `/api/studies/${series.id}`)).notebook?.id;
  const l1 = await alice.api('POST', '/api/notes', { notebook_id: nb, title: 'Saved by grace', html: '<h1>Hook</h1><p>Grace.</p>' });
  await alice.api('POST', `/api/studies/${series.id}/items`, { items: [
    { kind: 'session', title: 'Saved by grace', ref: 'Ephesians 2:1-10', date: '2030-01-07', note_id: l1.id },
    { kind: 'session', title: 'One new people', ref: 'Ephesians 2:11-22', date: '2030-01-14' },
  ] });
  await alice.api('POST', `/api/studies/${series.id}/notes`, { title: 'Background on Ephesus' });
  const s1 = await alice.api('PUT', '/api/sharing/item', { kind: 'study', id: series.id, people: ['bob'] });
  const id1 = s1.share.id;
  let got = null;
  await until(async () => { got = await bob.api('GET', `/api/shared/${id1}`); return !!got.share?.project?.view; });
  const v1 = got?.share?.project?.view;
  check('bob gets the series’ Desk page', !!v1, JSON.stringify(got?.share?.project));
  check('its schedule, in order, with dates', v1?.items.map((i) => `${i.title}@${i.date}`).join('|') === 'Saved by grace@2030-01-07|One new people@2030-01-14', JSON.stringify(v1?.items));
  check('a written lesson is linked to its shared note', v1?.items[0].key === l1.id && v1?.items[1].key === null);
  check('its other notes are listed', v1?.notes.some((n) => n.title === 'Background on Ephesus'));
  check('progress and kind come too', v1?.kind === 'teaching' && v1?.progress.total === 2);
  check('nothing private goes (task or notebook ids)', !JSON.stringify(v1).includes('task_id') && !JSON.stringify(v1).includes('notebook'));

  section('A change to the schedule follows');
  const item2 = (await alice.api('GET', `/api/studies/${series.id}`)).items.find((i) => i.title === 'One new people');
  await alice.api('PATCH', `/api/study-items/${item2.id}`, { done: true }).catch(() => alice.api('PUT', `/api/studies/items/${item2.id}`, { done: true }));
  const followed = await until(async () => (await bob.api('GET', `/api/shared/${id1}`)).share.project.view.items.find((i) => i.title === 'One new people')?.done);
  check('ticking an item off shows for bob', followed);

  section('A course');
  const course = await alice.api('POST', '/api/courses', {
    title: 'Romans in 3 weeks', start_date: '2030-02-04', classMinutes: 50,
    course: { type: 'book', book: 45, from: 1, to: 3, aims: { know: 'Know the gospel of Romans', feel: 'Feel secure in grace', do: 'Share the gospel' } },
    weeks: [{ title: 'The gospel', ref: 'Romans 1:1-17' }, { title: 'All have sinned', ref: 'Romans 3:9-26' }, { title: 'Review', recap: true }],
  });
  const s2 = await alice.api('PUT', '/api/sharing/item', { kind: 'study', id: course.id, people: ['bob'] });
  let v2 = null;
  await until(async () => { v2 = (await bob.api('GET', `/api/shared/${s2.share.id}`)).share.project?.view; return !!v2; });
  check('bob gets the course’s weeks', v2?.weeks?.length === 3 && v2.weeks[0].title === 'The gospel' && !!v2.weeks[0].date, JSON.stringify(v2?.weeks));
  check('with its aims and class length', v2?.course?.aims?.know === 'Know the gospel of Romans' && v2?.course?.minutes === 50, JSON.stringify(v2?.course));

  section('A writing project');
  const book = await alice.api('POST', '/api/studies', { kind: 'writing', title: 'A little book on prayer', notebook: 'new' });
  await alice.api('POST', `/api/studies/${book.id}/chapters`, { title: 'Why we pray' });
  await alice.api('POST', `/api/studies/${book.id}/chapters`, { title: 'How Jesus prayed' });
  const s3 = await alice.api('PUT', '/api/sharing/item', { kind: 'study', id: book.id, people: ['bob'] });
  let v3 = null;
  await until(async () => { v3 = (await bob.api('GET', `/api/shared/${s3.share.id}`)).share.project?.view; return !!v3; });
  check('bob gets its chapters, linked to their notes', v3?.chapters?.map((c) => c.title).join('|') === 'Why we pray|How Jesus prayed' && v3.chapters.every((c) => c.key), JSON.stringify(v3?.chapters));

  section('In Chromium: bob opens the series');
  browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(bob.base);
  await page.evaluate(async (p) => fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) }), PASSWORD);
  await page.reload();
  await page.waitForTimeout(1500);
  for (const t of ['Later', 'Got it', 'Not now']) { const b = page.locator('button', { hasText: t }); if (await b.count()) await b.first().click().catch(() => {}); }
  const open = (id) => page.evaluate((x) => window.dispatchEvent(new CustomEvent('noteapp:open-shared', { detail: { id: x } })), id);
  await open(id1);
  const overview = page.locator('.shared-project');
  check('it opens on its Desk page', await until(async () => (await overview.count()) > 0));
  check('the schedule shows', await until(async () => (await page.locator('.shared-project .study-item-title', { hasText: 'Saved by grace' }).count()) > 0));
  check('its description shows', (await page.locator('.shared-desc', { hasText: 'Six weeks in Ephesians.' }).count()) > 0);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'shared-series.png') });
  await page.locator('.shared-project .study-item-note', { hasText: 'Lesson' }).first().click();
  check('its lesson opens from the page', await until(async () => (await page.locator('.shared-note .ProseMirror', { hasText: 'Grace.' }).count()) > 0));
  await page.locator('.shared-item', { hasText: 'Overview' }).click();
  check('Overview goes back to the page', await until(async () => (await overview.count()) > 0));

  section('Can edit: the builder from the project page');
  check('read-only shows no builder button', (await page.locator('.shared-project button', { hasText: 'Edit in builder' }).count()) === 0);
  const written = await alice.api('POST', `/api/study-items/${item2.id}/note`, { method: 'hblt' });
  await alice.api('PUT', '/api/sharing/item', { kind: 'study', id: series.id, people: [{ slug: 'bob', role: 'edit' }] });
  await until(async () => { const r = await bob.api('GET', `/api/shared/${id1}`); return r.share.role === 'edit' && r.share.project.view.items.some((i) => i.key === written.id); });
  await page.reload();
  await page.waitForTimeout(1200);
  await open(id1);
  await page.locator('.shared-project .study-done-toggle').click().catch(() => {});
  const editBtn = page.locator('.shared-project button', { hasText: 'Edit in builder' });
  check('Edit in builder shows for each lesson', await until(async () => (await editBtn.count()) >= 2), await editBtn.count());
  await page.locator('.shared-project li', { hasText: 'One new people' }).locator('button', { hasText: 'Edit in builder' }).click();
  check('the lesson opens in its builder', await until(async () => (await page.locator('.shared-building .sb-part').count()) > 0));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'shared-builder.png') });
  const box = page.locator('.shared-building textarea').first();
  await box.click();
  await page.keyboard.type('Bob wrote this in the builder.');
  check('bob’s typing reaches alice’s lesson', await until(async () => (await alice.api('GET', `/api/notes/${written.id}`)).html.includes('Bob wrote this in the builder.'), 20000));
  const toastErr = await page.locator('.toast.is-error, .toast-error').count();
  check('no errors in the builder', !toastErr);

  section('The owner types in the Book outline while it is shared');
  const apage = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  const aErrors = [];
  apage.on('pageerror', (e) => aErrors.push(e.message));
  await apage.goto(alice.base);
  await apage.evaluate(async (p) => fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) }), PASSWORD);
  await apage.reload();
  await apage.waitForTimeout(1500);
  for (const t of ['Later', 'Got it', 'Not now']) { const b = apage.locator('button', { hasText: t }); if (await b.count()) await b.first().click().catch(() => {}); }
  await apage.evaluate((x) => window.dispatchEvent(new CustomEvent('noteapp:open-builder', { detail: { id: x, builder: 'lesson' } })), written.id);
  check('alice’s builder opens', await until(async () => (await apage.locator('.sb-part').count()) > 0));
  await apage.locator('button', { hasText: /^\s*\d*\s*Book/ }).first().click().catch(() => apage.locator('button', { hasText: 'Book' }).first().click());
  const outline = apage.locator('.ol-input').first();
  check('the Book outline shows', await until(async () => (await outline.count()) > 0));
  await outline.click();
  await apage.keyboard.type('Grace saves us from sin');
  await apage.waitForTimeout(2500);
  check('alice’s builder is still there (no white screen)', (await apage.locator('.ol-input').count()) > 0 && !aErrors.length, aErrors.join(' | '));
  check('her point saves to the lesson', await until(async () => (await alice.api('GET', `/api/notes/${written.id}`)).html.includes('Grace saves us from sin'), 15000));
  await page.locator('.shared-building button', { hasText: 'Book' }).first().click().catch(() => {});
  check('bob sees it in his builder', await until(async () => (await page.locator('.shared-building').evaluate((el) => [...el.querySelectorAll('textarea')].some((t) => t.value.includes('Grace saves us from sin'))).catch(() => false)) || (await page.locator('.shared-building').innerText()).includes('Grace saves us'), 10000));
  await apage.context().close();

  await open(s2.share.id);
  check('a course opens on its weeks', await until(async () => (await page.locator('.shared-project h2', { hasText: 'Weeks' }).count()) > 0));
  check('with its aims', (await page.locator('.shared-aim', { hasText: 'Feel secure in grace' }).count()) > 0);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'shared-course.png') });
  await open(s3.share.id);
  check('a writing project opens on its chapters', await until(async () => (await page.locator('.shared-project .study-item-title', { hasText: 'How Jesus prayed' }).count()) > 0));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'shared-writing.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(id1);
  await page.waitForTimeout(800);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('the page fits a phone', !wide);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'shared-phone.png') });
  check('no page errors', !errors.length, errors.join(' | '));
} catch (e) {
  failed++;
  console.log(`\n✗ ${e.stack ?? e.message}`);
  if (errs) console.log(errs.slice(-2000));
} finally {
  await browser?.close().catch(() => {});
  for (const p of procs) p.kill();
  await wait(500);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
