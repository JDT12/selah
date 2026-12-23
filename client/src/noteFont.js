import { useEffect, useState } from 'react';

/** How note text reads (7.0): 'serif' (the default) or 'sans'. Per device, like the theme. */
const KEY = 'noteapp.noteFont';
export function noteFont() {
  try { return JSON.parse(localStorage.getItem(KEY)) === 'sans' ? 'sans' : 'serif'; } catch { return 'serif'; }
}
export function applyNoteFont(v = noteFont()) {
  document.documentElement.dataset.noteFont = v;
}
export function setNoteFont(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage unavailable */ }
  applyNoteFont(v);
}

/** How large note text is (14.6): one of NOTE_SIZES times its usual size. Only how it's shown, on this device. */
const SIZE_KEY = 'noteapp.noteSize';
export const NOTE_SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6, 1.8, 2];
export function noteSize() {
  try { const v = JSON.parse(localStorage.getItem(SIZE_KEY)); return NOTE_SIZES.includes(v) ? v : 1; } catch { return 1; }
}
export function applyNoteSize(v = noteSize()) {
  document.documentElement.style.setProperty('--note-size', String(v));
}
export function setNoteSize(v) {
  try { localStorage.setItem(SIZE_KEY, JSON.stringify(v)); } catch { /* storage unavailable */ }
  applyNoteSize(v);
  window.dispatchEvent(new Event('noteapp:note-size'));
}
/** [size, step]: step(1) is the next size up, step(-1) the next down, step(0) the usual size. */
export function useNoteSize() {
  const [size, setSize] = useState(noteSize);
  useEffect(() => {
    const sync = () => setSize(noteSize());
    window.addEventListener('noteapp:note-size', sync);
    return () => window.removeEventListener('noteapp:note-size', sync);
  }, []);
  const step = (d) => setNoteSize(d ? NOTE_SIZES[Math.max(0, Math.min(NOTE_SIZES.length - 1, NOTE_SIZES.indexOf(noteSize()) + d))] : 1);
  return [size, step];
}
