import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isMobileApp } from '../mobile.js';
import Icon from './Icon.jsx';
import { api } from '../api.js';
import { bibleConnected, biblePassage, creditHtml, passageCardHtml } from '../esv.js';
import { findReferences } from '../../../shared/scripture.js';
import { LogPreachingDialog } from './SermonDialogs.jsx';
import { deliveryHtml, isSermonHtml } from '../sermonBoard.js';
import { SlideStrip } from './SlideShow.jsx';
import { PARTS, firstSentence, parseLesson, section as lessonSection } from '../lesson.js';
import { ReflectionDialog } from './CourseDialogs.jsx';
import { exportManuscript } from './ManuscriptExport.jsx';
import { ensureDeck } from './PresentMode.jsx';
import PreachInk from './PreachInk.jsx';
import PreachAttendance, { useNoteAttendance } from './PreachAttendance.jsx';
import { citationStyle, formatCitations, htmlToPlain } from '../citations/index.js';

/**
 * Preaching mode: a note read-only, in large type, for the pulpit. Headings fold (tap one), Bible references show
 * their text in place (tap one), and the bar keeps a timer against the planned length and the time of day. The
 * screen stays awake. Leaving after the timer ran offers to log the sermon as preached. A sermon whose blocks are
 * numbered on the Arrange board reads in that delivery order, and its elements can be color-coded. A note with slides
 * gets the slide bar along the bottom, which moves the slides window as you move through the note. Citations are
 * numbered marks; Show citations lists each line's sources under it and the bibliography at the end, and with it off a
 * tap on a mark opens that line's (14.6).
 *
 * Teach mode is the same screen for a lesson: the class length is the goal, a bar of the lesson's four steps (Hook,
 * Book, Look, Took) shows the minutes planned for each and the time spent in the one you're in (the one your place
 * in the note is in), and says when a step runs long. Discussion questions can be ticked off as you ask them, with
 * the lines under each marked as your answers. Leaving offers to mark the lesson taught, with after-class notes.
 */

/** A question's own text (not the answers under it). */
const questionText = (li) => {
  const copy = li.cloneNode(true);
  copy.querySelectorAll('.pm-slide-pin, ol, ul, div').forEach((x) => x.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
};
const isEmpty = (el) => !el.textContent.trim() && !el.querySelector('img');
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

const CITES = 'sup.citation, sup[data-cite], sup[data-note]';

/** The note's citations and footnotes, formatted in the order they're read; null when it has none. */
async function readCites(html) {
  const sups = [...new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').querySelectorAll(CITES)];
  if (!sups.length) return null;
  const entries = sups.map((s) => {
    let items = [];
    try { items = JSON.parse(s.getAttribute('data-cite') || '[]'); } catch { /* none */ }
    return { items, note: s.getAttribute('data-note') || '', noteHtml: s.getAttribute('data-note-html') || '' };
  });
  try {
    return await formatCitations(entries, await citationStyle());
  } catch {
    // The sources can't be read (no connection): what the note itself has, its short labels ("Wright 2013, 42").
    return {
      results: sups.map((s, i) => ({ mark: String(i + 1), inText: false, html: [entries[i].note, entries[i].items.length ? s.textContent : ''].filter(Boolean).map(esc).join(' ') })),
      bibliography: [],
    };
  }
}

/**
 * Puts the formatted marks on the note's citations, and each line's sources in a box after it (hidden until shown).
 * The short label stays inside the mark, unseen: ink and slides know a line by its words, which include it.
 */
function layCites(body, results) {
  const boxes = new Map(); // the line -> its box
  body.querySelectorAll(CITES).forEach((sup, i) => {
    const r = results[i];
    if (!r) return;
    const label = body.ownerDocument.createElement('span');
    label.className = 'pm-cite-label';
    label.append(...sup.childNodes);
    const text = r.html || esc(label.textContent);
    sup.append(label);
    sup.classList.add('pm-cite');
    sup.dataset.mark = r.inText ? htmlToPlain(text) : r.mark;
    if (r.inText) { sup.classList.add('is-in-text'); return; }
    sup.setAttribute('role', 'button');
    sup.setAttribute('aria-label', `Citation ${r.mark}`);
    sup.tabIndex = 0;
    const line = sup.closest('p, h1, h2, h3, h4, h5, h6, li, td, th, blockquote') ?? sup;
    let box = boxes.get(line);
    if (!box) {
      box = body.ownerDocument.createElement('div');
      box.className = 'pm-cites';
      box.dataset.box = String(boxes.size + 1);
      boxes.set(line, box);
      if (/^(LI|TD|TH|BLOCKQUOTE)$/.test(line.tagName)) line.append(box); else line.after(box);
    }
    sup.dataset.box = box.dataset.box;
    box.insertAdjacentHTML('beforeend', `<span class="pm-cite-line"><b>${esc(r.mark)}</b> <span>${text}</span></span>`);
  });
}

/** The note's HTML laid out for preaching: folding sections, tappable references, no live links; `cites` from readCites. */
export function preachHtml(html, cites = null) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const body = doc.body;
  if (cites) layCites(body, cites.results);
  body.querySelectorAll('li').forEach((li) => { if (isEmpty(li)) li.remove(); });
  body.querySelectorAll('ul, ol').forEach((l) => { if (!l.children.length) l.remove(); });
  body.querySelectorAll('p').forEach((p) => { if (isEmpty(p)) p.remove(); });
  // Links that are Bible references become references; other links stay text (nothing leaves the page mid-sermon).
  body.querySelectorAll('a').forEach((a) => {
    const text = a.textContent.trim();
    const found = findReferences(text);
    const span = doc.createElement('span');
    span.append(...a.childNodes);
    if (found.length === 1 && found[0].text.length >= text.length - 2) {
      span.className = 'pm-ref';
      span.dataset.ref = found[0].text;
      span.setAttribute('role', 'button');
      span.tabIndex = 0;
    }
    a.replaceWith(span);
  });
  // References typed as plain text.
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('.pm-ref, .pm-cite, code, pre')) texts.push(walker.currentNode);
  for (const node of texts) {
    const found = findReferences(node.textContent);
    if (!found.length) continue;
    const frag = doc.createDocumentFragment();
    let at = 0;
    for (const f of found) {
      frag.append(node.textContent.slice(at, f.from));
      const span = doc.createElement('span');
      span.className = 'pm-ref';
      span.dataset.ref = f.text;
      span.setAttribute('role', 'button');
      span.tabIndex = 0;
      span.textContent = f.text;
      frag.append(span);
      at = f.to;
    }
    frag.append(node.textContent.slice(at));
    node.replaceWith(frag);
  }
  // Each Heading 1 and 2 folds what follows it, up to the next heading at its level or above.
  const out = doc.createElement('div');
  const stack = [{ level: 0, el: out }];
  for (const node of [...body.childNodes]) {
    const m = node.nodeType === 1 && /^H([12])$/.exec(node.tagName);
    if (m) {
      const level = Number(m[1]);
      while (stack[stack.length - 1].level >= level) stack.pop();
      const sec = doc.createElement('section');
      sec.className = `pm-sec pm-l${level}`;
      node.classList.add('pm-head');
      node.setAttribute('role', 'button');
      node.tabIndex = 0;
      const inner = doc.createElement('div');
      inner.className = 'pm-sec-body';
      sec.append(node, inner);
      stack[stack.length - 1].el.append(sec);
      stack.push({ level, el: inner });
    } else {
      stack[stack.length - 1].el.append(node);
    }
  }
  return out.innerHTML;
}

const two = (n) => String(n).padStart(2, '0');
const clockText = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
};
const timeOfDay = () => new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const pref = (key, fallback) => { try { return JSON.parse(localStorage.getItem(`noteapp.preach.${key}`)) ?? fallback; } catch { return fallback; } };
const setPref = (key, v) => { try { localStorage.setItem(`noteapp.preach.${key}`, JSON.stringify(v)); } catch { /* private window */ } };

function Preach({ note, sermon, deck, teach, dialog, close }) {
  const isSermon = useMemo(() => isSermonHtml(note.html), [note]);
  // Explanation, Illustration, Argumentation and Application each in their own color, with their names.
  const [colors, setColors] = useState(() => pref('colors', false));
  // Outline also turns each numbered division into a numbered list (Manuscript keeps its paragraphs).
  const [outlineView, setOutlineView] = useState(() => pref('outline', false));
  const [toolsOpen, setToolsOpen] = useState(false);
  const [inkOpen, setInkOpen] = useState(() => pref('inkOpen', false));
  // 13.0: a class or service that meets at this sermon's or lesson's event: take attendance from here.
  const attendance = useNoteAttendance(note.id);
  useEffect(() => { setPref('inkOpen', inkOpen); }, [inkOpen]);
  const source = useMemo(() => (isSermon ? deliveryHtml(note.html, { color: colors, list: outlineView }) : note.html), [note, isSermon, colors, outlineView]);
  // Citations are numbered in the order shown, so they're formatted again when the view changes.
  const [cites, setCites] = useState(null); // { source, results, bibliography }
  const [showCites, setShowCites] = useState(() => pref(`cites.${teach ? 'teach' : 'preach'}`, !!teach));
  useEffect(() => { setPref(`cites.${teach ? 'teach' : 'preach'}`, showCites); }, [showCites, teach]);
  useEffect(() => {
    let alive = true;
    readCites(source).then((r) => { if (alive) setCites(r && { source, ...r }); });
    return () => { alive = false; };
  }, [source]);
  const html = useMemo(() => preachHtml(source, cites?.source === source ? cites : null), [source, cites]);
  const passage = sermon?.passage || '';
  // The goal starts from the sermon's planned minutes; setting it here updates them (or is kept per note).
  const [goal, setGoalState] = useState(() => pref(`goal.${note.id}`, null) ?? (teach ? Number(teach.study?.classMinutes) || null : Number(sermon?.data?.minutes) || null));
  const [goalOpen, setGoalOpen] = useState(false);
  const goalOpenRef = useRef(false);
  goalOpenRef.current = goalOpen;
  const goalRef = useRef(null);
  useEffect(() => {
    if (!goalOpen) return undefined;
    const off = (e) => { if (!goalRef.current?.contains(e.target)) setGoalOpen(false); };
    document.addEventListener('pointerdown', off);
    return () => document.removeEventListener('pointerdown', off);
  }, [goalOpen]);
  const setGoal = (m) => {
    const v = Number(m) > 0 ? Math.min(240, Math.round(Number(m))) : null;
    setGoalState(v);
    setGoalOpen(false);
    setPref(`goal.${note.id}`, v);
    if (sermon?.id) api.updateSermon(sermon.id, { data: { minutes: v } }).catch(() => {});
  };
  const [size, setSize] = useState(() => pref('size', 1.25));
  const [dark, setDark] = useState(() => pref('dark', true));
  // Outline: numbered divisions as numbered lists; everything else in full, as in Manuscript.
  // The timer survives closing by accident: kept per note until the sermon is logged or the timer reset.
  const [timer, setTimer] = useState(() => pref(`timer.${note.id}`, { start: null, acc: 0 }));
  const [now, setNow] = useState(Date.now());
  const [outline, setOutline] = useState(false);
  const bodyRef = useRef(null);
  const contentRef = useRef(null);
  const ref = useRef(null);
  const hasSlides = deck?.slides?.length > 0;
  // Teach mode: the step you're in, the time spent in each, the questions asked.
  const plan = teach?.item?.data?.minutes ?? {};
  const [part, setPart] = useState(null);
  const [spent, setSpent] = useState(() => (teach ? pref(`spent.${note.id}`, {}) : {}));
  const [asked, setAsked] = useState(() => new Set(teach ? pref(`asked.${note.id}`, []) : []));
  const [taught, setTaught] = useState(!!teach?.item?.done);
  const tick = useRef(Date.now());

  useEffect(() => { setPref('size', size); }, [size]);
  useEffect(() => { setPref('dark', dark); }, [dark]);
  useEffect(() => { setPref('outline', outlineView); }, [outlineView]);
  useEffect(() => { setPref('colors', colors); }, [colors]);
  useEffect(() => { setPref(`timer.${note.id}`, timer); }, [timer, note.id]);
  // 13.0: the phone remote's Start and Pause; 14.6: its goal time.
  const toggleRef = useRef(null);
  const setGoalRef = useRef(null);
  setGoalRef.current = setGoal;
  useEffect(() => {
    const onCmd = (e) => {
      const m = e.detail;
      if (m?.slides !== 'cmd' || m.note !== note.id) return;
      if (m.cmd === 'timer') toggleRef.current?.();
      else if (m.cmd === 'goal') setGoalRef.current?.(m.value);
    };
    window.addEventListener('noteapp:slides', onCmd);
    return () => window.removeEventListener('noteapp:slides', onCmd);
  }, [note.id]);
  useEffect(() => { if (teach) setPref(`spent.${note.id}`, spent); }, [spent, note.id, teach]);
  useEffect(() => { if (teach) setPref(`asked.${note.id}`, [...asked]); }, [asked, note.id, teach]);
  // Each second the timer runs counts toward the step you're in.
  useEffect(() => {
    const t = Date.now();
    const d = t - tick.current;
    tick.current = t;
    if (teach && timer.start && part && d > 0 && d < 5000) setSpent((x) => ({ ...x, [part]: (x[part] ?? 0) + d }));
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Keep the screen on, and take the whole screen where the browser allows it.
  useEffect(() => {
    let lock = null;
    const take = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {}); };
    const awake = isMobileApp() ? window.Capacitor?.Plugins?.KeepAwake : null;
    Promise.resolve(awake?.keepAwake()).catch(() => {});
    take();
    document.addEventListener('visibilitychange', take);
    // The whole page, not this element: dialogs opened from here (logging it) must show above it.
    // (The mobile app already fills the screen, and iPadOS would only show its full-screen notice.)
    if (!isMobileApp() && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    return () => {
      document.removeEventListener('visibilitychange', take);
      lock?.release().catch(() => {});
      Promise.resolve(awake?.allowSleep()).catch(() => {});
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  const elapsed = timer.acc + (timer.start ? now - timer.start : 0);
  const running = !!timer.start;
  const toggleTimer = useCallback(() => setTimer((t) => (t.start ? { start: null, acc: t.acc + Date.now() - t.start } : { start: Date.now(), acc: t.acc })), []);
  toggleRef.current = toggleTimer;
  // With no slides there's no slide bar to tell the phone remote where things are, so this does (again every 20 s).
  const remoteMeta = JSON.stringify({ title: note.title || 'Untitled', timer: { start: timer.start, acc: timer.acc, goal }, part: teach && part ? PARTS.find((x) => x.key === part)?.label ?? '' : '' });
  useEffect(() => {
    if (hasSlides) return undefined;
    const send = () => api.slidesLive({ note: note.id, index: 0, step: 0, black: false, count: 0, mode: teach ? 'teach' : 'preach', ...JSON.parse(remoteMeta) }).catch(() => {});
    const t = setTimeout(send, 120);
    const beat = setInterval(send, 20_000);
    return () => { clearTimeout(t); clearInterval(beat); };
  }, [hasSlides, remoteMeta, note.id, teach]);
  useEffect(() => (hasSlides ? undefined : () => api.endSlidesLive(note.id)), [hasSlides, note.id]);
  const resetTimer = () => { setTimer({ start: null, acc: 0 }); setSpent({}); };
  // With a goal the timer counts down: yellow under 5 minutes, orange under 1, red at 0 (then it counts the time over).
  const left = goal ? goal * 60_000 - elapsed : null;
  const timeState = left == null ? '' : left <= 0 ? 'is-over' : left < 60_000 ? 'is-last' : left < 5 * 60_000 ? 'is-near' : '';

  /** Teach mode: marks the lesson's session taught, and offers after-class notes. False when you went back. */
  const markTaught = useCallback(async (leaving) => {
    const item = teach?.item;
    if (!item || taught) return true;
    const choice = await dialog.choose({
      title: 'Mark the lesson taught?',
      message: `${item.week ? `Week ${item.week}: ` : ''}${note.title || item.title}`,
      options: [{ value: 'notes', label: 'Mark it taught and add after-class notes' }, { value: 'taught', label: 'Mark it taught' }, { value: 'no', label: leaving ? 'Not yet, just leave' : 'Not yet' }],
      okLabel: 'OK',
    });
    if (!choice) return false;
    if (choice === 'no') return true;
    try {
      await api.updateStudyItem(item.id, { done: true });
      setTaught(true);
      window.dispatchEvent(new Event('noteapp:notes-changed'));
      if (choice === 'notes') {
        const took = firstSentence(lessonSection(parseLesson(note.html), 'took')?.field?.text ?? '');
        await dialog.open((c) => <ReflectionDialog week={{ id: item.id, week: item.week, title: item.title, ref: item.ref, lesson: { title: note.title, took }, reflection: item.reflection }} close={c} />);
      }
      dialog.toast('Marked taught');
    } catch (e) {
      dialog.toast(e.message, 'error');
    }
    return true;
  }, [teach, taught, dialog, note]);

  const finish = useCallback(async () => {
    // On a touch screen a brushed X shouldn't end the sermon.
    if (window.matchMedia?.('(hover: none)').matches && !(await dialog.confirm({ title: teach ? 'Leave teach mode?' : 'Leave preaching mode?', okLabel: 'Leave', cancelLabel: 'Keep going' }))) return;
    const ran = timer.acc + (timer.start ? Date.now() - timer.start : 0);
    if (teach) {
      if (!(await markTaught(true))) return;
      try { ['timer', 'spent', 'asked'].forEach((k) => localStorage.removeItem(`noteapp.preach.${k}.${note.id}`)); } catch { /* fine */ }
      close();
      return;
    }
    if (ran >= 60_000) {
      const logged = await dialog.open((c) => <LogPreachingDialog noteId={note.id} title={note.title} minutes={Math.round(ran / 60_000)} close={c} fromPreaching />);
      if (logged === undefined || logged === null) return; // back to preaching
      if (logged) dialog.toast('Logged as preached');
    }
    try { localStorage.removeItem(`noteapp.preach.timer.${note.id}`); } catch { /* fine */ }
    close();
  }, [timer, dialog, note, close, teach, markTaught]);

  // Teach mode: the step your place is in (the last step heading above the top third of the screen).
  useEffect(() => {
    if (!teach) return undefined;
    const keyOf = (h) => PARTS.find((x) => x.match.test(h.textContent.trim()))?.key ?? null;
    const find = () => {
      const heads = [...(bodyRef.current?.querySelectorAll('.pm-l1 > h1') ?? [])];
      const line = window.innerHeight * 0.33;
      let k = null;
      for (const h of heads) {
        const key = keyOf(h);
        if (!key) continue;
        if (!k) k = key; // before the first step: its first step
        if (h.getBoundingClientRect().top <= line) k = key;
      }
      setPart(k);
    };
    find();
    const el = bodyRef.current;
    el?.addEventListener('scroll', find, { passive: true });
    return () => el?.removeEventListener('scroll', find);
  }, [teach, html]);
  // Teach mode: the Look's questions can be ticked off; the lines under each are your answers.
  useEffect(() => {
    if (!teach) return;
    const look = [...(bodyRef.current?.querySelectorAll('.pm-l1') ?? [])].find((sec) => PARTS[2].match.test(sec.querySelector(':scope > h1')?.textContent ?? ''));
    const list = look?.querySelector(':scope > .pm-sec-body > ol, :scope > .pm-sec-body > ul');
    if (!list) return;
    for (const li of list.children) {
      li.classList.add('pm-question');
      li.classList.toggle('is-asked', asked.has(questionText(li)));
      li.querySelectorAll(':scope > ol, :scope > ul').forEach((x) => x.classList.add('pm-answers'));
    }
  }, [teach, html, asked]);

  // Taps: a heading folds its section, a reference shows (or hides) its text under the line it's in.
  const onClick = async (e) => {
    const cite = e.target.closest('.pm-cite');
    if (cite) {
      if (!showCites && cite.dataset.box) contentRef.current?.querySelector(`.pm-cites[data-box="${cite.dataset.box}"]`)?.classList.toggle('is-open');
      return;
    }
    if (e.target.closest('.pm-cites') && !e.target.closest('.pm-ref')) return;
    const head = e.target.closest('.pm-head');
    if (head) { head.parentElement.classList.toggle('is-folded'); return; }
    const r = e.target.closest('.pm-ref');
    const q = !r && e.target.closest('.pm-question');
    if (q && !e.target.closest('.pm-answers')) {
      const k = questionText(q);
      setAsked((a) => { const n = new Set(a); if (n.has(k)) n.delete(k); else n.add(k); return n; });
      return;
    }
    if (!r) return;
    const host = r.closest('.pm-cites') ?? r.closest('li') ?? r.closest('p, blockquote, h3, h4, h5, h6') ?? r;
    const open = host.querySelector(`:scope > .pm-verse[data-for="${CSS.escape(r.dataset.ref)}"]`) ?? (host.nextElementSibling?.matches?.(`.pm-verse[data-for="${CSS.escape(r.dataset.ref)}"]`) ? host.nextElementSibling : null);
    if (open) { open.remove(); r.classList.remove('is-open'); return; }
    const box = document.createElement('div');
    box.className = 'pm-verse';
    box.dataset.for = r.dataset.ref;
    box.innerHTML = `<p class="pm-verse-head">${esc(r.dataset.ref)}</p><p class="muted">Loading…</p>`;
    if (host.tagName === 'LI') host.append(box); else host.after(box);
    r.classList.add('is-open');
    if (!(await bibleConnected())) {
      box.innerHTML = `<p class="pm-verse-head">${esc(r.dataset.ref)}</p><p class="muted">Connect a Bible in Settings to see verse text here.</p>`;
      return;
    }
    try {
      const p = await biblePassage(r.dataset.ref);
      box.innerHTML = `<p class="pm-verse-head">${esc(p.reference)} <span>${creditHtml(p)}</span></p>${passageCardHtml(p.text)}`;
    } catch (err) {
      box.innerHTML = `<p class="pm-verse-head">${esc(r.dataset.ref)}</p><p class="muted">${esc(err.message)}</p>`;
    }
  };
  const onKeyDown = (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('.pm-head, .pm-ref, .pm-cite')) { e.preventDefault(); onClick(e); }
  };

  const foldAll = (fold) => bodyRef.current?.querySelectorAll('.pm-sec').forEach((s) => s.classList.toggle('is-folded', fold));
  const headings = useMemo(() => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('.pm-cite').forEach((x) => x.remove());
    return [...doc.querySelectorAll('.pm-l1 > h1')].map((h) => h.textContent.trim());
  }, [html]);
  const jump = (i) => {
    const h = bodyRef.current?.querySelectorAll('.pm-l1 > h1')[i];
    if (h) { h.parentElement.classList.remove('is-folded'); h.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    setOutline(false);
  };

  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    const onKey = (e) => {
      // Only while preaching mode is the top layer (not under the log dialog).
      const all = document.querySelectorAll('.modal-backdrop');
      if (!all[all.length - 1]?.querySelector('.preach')) return;
      if (e.key === 'Escape' && goalOpenRef.current) { e.preventDefault(); setGoalOpen(false); } else if (e.key === 'Escape') { e.preventDefault(); finishRef.current(); } else if (e.target.closest?.('input, textarea')) return;
      else if (e.key === 't' || e.key === 'T') toggleTimer();
      else if (e.key === '+' || e.key === '=') setSize((z) => Math.min(2.4, Math.round((z + 0.1) * 10) / 10));
      else if (e.key === '-') setSize((z) => Math.max(0.8, Math.round((z - 0.1) * 10) / 10));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleTimer]);

  return (
    <div ref={ref} className={`preach ${toolsOpen ? 'tools-open' : ''} ${dark ? 'is-dark' : ''} ${outlineView ? 'is-outline' : ''} ${hasSlides ? 'has-slides' : ''} ${teach ? 'is-teach' : ''} ${showCites ? 'show-cites' : ''}`} style={{ '--preach-size': size }}>
      <div className="pm-bar" role="toolbar" aria-label={teach ? 'Teaching' : 'Preaching'}>
        <div className="pm-bar-title">
          <strong>{note.title || 'Untitled'}</strong>
          {(passage || teach) && <span>{teach ? [teach.item?.ref, teach.study?.title].filter(Boolean).join(' · ') || 'Teaching' : passage}</span>}
        </div>
        <div className={`pm-timer ${timeState} ${running ? 'is-running' : ''}`}>
          <button type="button" className="pm-timer-btn" onClick={toggleTimer} aria-label={running ? 'Pause the timer (T)' : 'Start the timer (T)'} title={running ? 'Pause (T)' : 'Start (T)'}>
            <Icon name={running ? 'pause' : 'play'} size={16} />
            <span className="pm-time">{left == null ? clockText(elapsed) : left > 0 ? clockText(Math.ceil(left / 1000) * 1000) : `+${clockText(-left)}`}</span>
          </button>
          <div className="pm-goal-wrap" ref={goalRef}>
            <button type="button" className="pm-target" onClick={() => setGoalOpen(!goalOpen)} aria-expanded={goalOpen} title="Set a goal time">
              {goal ? <><span className="pm-target-more">Goal </span>{goal} min{elapsed > 0 && <span className="pm-target-more"> · {clockText(elapsed)} in</span>}</> : 'Set a goal'}
            </button>
            {goalOpen && (
              <form className="pm-goal" onSubmit={(e) => { e.preventDefault(); setGoal(new FormData(e.currentTarget).get('m')); }}>
                <label>Goal time
                  <span><input name="m" className="input" type="number" min="1" max="240" defaultValue={goal ?? ''} placeholder="30" autoFocus={!window.matchMedia?.('(hover: none)').matches} aria-label="Goal in minutes" /> min</span>
                </label>
                <div className="pm-goal-presets">
                  {[20, 25, 30, 35, 40, 45].map((m) => <button key={m} type="button" className={m === goal ? 'is-active' : ''} onClick={() => setGoal(m)}>{m}</button>)}
                </div>
                <div className="pm-goal-actions">
                  {elapsed > 0 && !running && <button type="button" className="pm-link pm-goal-reset" onClick={() => { resetTimer(); setGoalOpen(false); }}>Reset the timer</button>}
                  {goal && <button type="button" className="pm-link" onClick={() => setGoal(null)}>No goal</button>}
                  <button type="submit" className="pm-link pm-link-strong">Set</button>
                </div>
              </form>
            )}
          </div>
          {(elapsed > 0) && !running && <button type="button" className="pm-icon pm-reset" onClick={resetTimer} aria-label="Reset the timer" title="Reset"><Icon name="restore" size={15} /></button>}
        </div>
        <span className="pm-clock" aria-label="Time of day">{timeOfDay()}</span>
        <div className="pm-tools">
          {headings.length > 1 && (
            <div className="pm-outline-wrap">
              <button type="button" className="pm-icon" onClick={() => setOutline(!outline)} aria-expanded={outline} aria-label="Outline" title="Outline"><Icon name="list" size={17} /></button>
              {outline && (
                <ol className="pm-outline">
                  {headings.map((h, i) => <li key={i}><button type="button" onClick={() => jump(i)}>{h}</button></li>)}
                  <li className="pm-outline-sep"><button type="button" onClick={() => { foldAll(true); setOutline(false); }}>Fold everything</button></li>
                  <li><button type="button" onClick={() => { foldAll(false); setOutline(false); }}>Unfold everything</button></li>
                </ol>
              )}
            </div>
          )}
          <div className="pm-seg" role="group" aria-label="Show">
            <button type="button" className={outlineView ? '' : 'is-active'} aria-pressed={!outlineView} onClick={() => setOutlineView(false)}>Manuscript</button>
            <button type="button" className={outlineView ? 'is-active' : ''} aria-pressed={outlineView} onClick={() => setOutlineView(true)}>Outline</button>
          </div>
          {isSermon && (
            <button type="button" className={`pm-icon ${colors ? 'is-on' : ''}`} onClick={() => setColors(!colors)} aria-pressed={colors}
              aria-label="Color-code the elements" title={colors ? 'Plain text' : 'Color-code Explanation, Illustration, Argumentation, Application'}><Icon name="highlight" size={16} /></button>
          )}
          {cites && (
            <button type="button" className={`pm-icon ${showCites ? 'is-on' : ''}`} onClick={() => setShowCites(!showCites)} aria-pressed={showCites}
              aria-label="Citations" title={showCites ? 'Hide the citations' : 'Show the citations'}><Icon name="cite" size={16} /></button>
          )}
          {attendance && (
            <button type="button" className="pm-icon" onClick={() => dialog.open((c) => <PreachAttendance info={attendance} close={c} dialog={dialog} />)}
              aria-label="Attendance" title={`Take attendance: ${attendance.group.name}`}><Icon name="users" size={16} /></button>
          )}
          <button type="button" className={`pm-icon ${inkOpen ? 'is-on' : ''}`} onClick={() => setInkOpen(!inkOpen)} aria-pressed={inkOpen} aria-label="Ink" title="Ink: write on it with a pen (a mouse writes while this is open)"><Icon name="pen" size={16} /></button>
          <button type="button" className="pm-icon" onClick={() => setSize((z) => Math.max(0.8, Math.round((z - 0.1) * 10) / 10))} aria-label="Smaller text">A−</button>
          <button type="button" className="pm-icon" onClick={() => setSize((z) => Math.min(2.4, Math.round((z + 0.1) * 10) / 10))} aria-label="Larger text">A+</button>
          <button type="button" className="pm-icon" onClick={() => exportManuscript(dialog, note.id, { note, view: { outline: outlineView, colors } })}
            aria-label="Export the manuscript" title="Export the manuscript (PDF, Word, rich text)"><Icon name="download" size={16} /></button>
          <button type="button" className="pm-icon" onClick={() => setDark(!dark)} aria-label={dark ? 'Light page' : 'Dark page'} title={dark ? 'Light page' : 'Dark page'}><Icon name={dark ? 'sun' : 'eye'} size={16} /></button>
          {teach ? (teach.item && (
            <button type="button" className={`pm-icon ${taught ? 'is-on' : ''}`} onClick={() => markTaught(false)} disabled={taught}
              aria-label={taught ? 'Taught' : 'Mark taught'} title={taught ? 'Marked taught' : 'Mark taught'}><Icon name="checkCircle" size={16} /></button>
          )) : (
            <button type="button" className="pm-icon" onClick={async () => {
              const logged = await dialog.open((c) => <LogPreachingDialog noteId={note.id} title={note.title} minutes={elapsed >= 60_000 ? Math.round(elapsed / 60_000) : null} close={c} />);
              if (logged) dialog.toast('Logged as preached');
            }} aria-label="Log as preached" title="Log as preached"><Icon name="checkCircle" size={16} /></button>
          )}
          <button type="button" className={`pm-icon pm-more ${toolsOpen ? 'is-on' : ''}`} onClick={() => setToolsOpen(!toolsOpen)} aria-expanded={toolsOpen} aria-label="More tools" title="More tools"><Icon name="more" size={18} /></button>
          <button type="button" className="pm-icon pm-exit" onClick={finish} aria-label={teach ? 'Leave teach mode (Esc)' : 'Leave preaching mode (Esc)'} title="Leave (Esc)"><Icon name="x" size={18} /></button>
        </div>
      </div>
      {teach && (
        <div className="pm-steps" role="group" aria-label="The lesson’s steps">
          {PARTS.map((x) => {
            const ms = spent[x.key] ?? 0;
            const planned = plan[x.key];
            const long = planned != null && ms > planned * 60_000;
            return (
              <button key={x.key} type="button" className={`pm-step ${part === x.key ? 'is-current' : ''} ${long ? 'is-long' : ''}`} style={{ flexGrow: planned || 1 }}
                onClick={() => {
                  const h = [...(bodyRef.current?.querySelectorAll('.pm-l1 > h1') ?? [])].find((el) => x.match.test(el.textContent.trim()));
                  if (h) { h.parentElement.classList.remove('is-folded'); h.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
                }}
                title={long ? `${x.label} is running ${Math.ceil((ms - planned * 60_000) / 60_000)} min long` : `${x.label}${planned != null ? `: ${planned} min planned` : ''}`}>
                <strong>{x.label}</strong>
                <span>{clockText(ms)}{planned != null ? ` / ${planned}′` : ''}</span>
                {planned != null && <i className="pm-step-fill" style={{ width: `${Math.min(100, (ms / (planned * 60_000 || 1)) * 100)}%` }} />}
              </button>
            );
          })}
          {part && plan[part] != null && (spent[part] ?? 0) > plan[part] * 60_000 && (
            <span className="pm-step-warn"><Icon name="alert" size={14} /> {PARTS.find((x) => x.key === part).label} is running {Math.ceil(((spent[part] ?? 0) - plan[part] * 60_000) / 60_000)} min long</span>
          )}
        </div>
      )}
      <article className="pm-page" ref={bodyRef} onClick={onClick} onKeyDown={onKeyDown}>
        <h1 className="pm-title">{note.title || 'Untitled'}</h1>
        {/* The note's own content, laid out for preaching. */}
        <div className="pm-content" ref={contentRef} dangerouslySetInnerHTML={{ __html: html }} />
        {showCites && cites?.bibliography.length > 0 && (
          <section className="pm-bibliography" aria-label="Bibliography">
            <h2>Bibliography</h2>
            {cites.bibliography.map((b, i) => <p key={i} dangerouslySetInnerHTML={{ __html: b.replace(/<\/?a\b[^>]*>/g, '') }} />)}
          </section>
        )}
        <PreachInk noteId={note.id} pageRef={bodyRef} contentRef={contentRef} version={`${html}|${size}|${showCites}`} open={inkOpen} onClose={() => setInkOpen(false)} dialog={dialog} />
      </article>
      {hasSlides && (
        <SlideStrip noteId={note.id} deck={deck} root={contentRef} version={html}
          meta={{ mode: teach ? 'teach' : 'preach', title: note.title || 'Untitled', timer: { start: timer.start, acc: timer.acc, goal }, part: teach && part ? PARTS.find((x) => x.key === part).label : '' }} />
      )}
    </div>
  );
}

/** Opens a lesson in teach mode (preaching mode with the lesson's steps, questions and Mark taught). */
export async function teachNote(dialog, noteId) {
  try {
    const [note, info] = await Promise.all([api.getNote(noteId), api.lesson(noteId).catch(() => null)]);
    // 13.0: a lesson whose slides were never opened gets them from its outline now, as the slides editor would.
    const deck = await ensureDeck(note).catch(() => null);
    await dialog.open((close) => <Preach note={note} teach={info ?? {}} deck={deck} dialog={dialog} close={close} />, { dismissable: false });
  } catch (e) {
    dialog.toast(e.message, 'error');
  }
}

/** Opens a note in preaching mode. */
export async function preachNote(dialog, noteId) {
  try {
    const [note, sermon] = await Promise.all([api.getNote(noteId), api.noteSermon(noteId).catch(() => null)]);
    const deck = await ensureDeck(note).catch(() => null);
    await dialog.open((close) => <Preach note={note} sermon={sermon} deck={deck} dialog={dialog} close={close} />, { dismissable: false });
  } catch (e) {
    dialog.toast(e.message, 'error');
  }
}
