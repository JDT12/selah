import Icon from './Icon.jsx';
import { NOTE_SIZES, useNoteSize } from '../noteFont.js';

/** A−, the size, A+: how large note text is on this device (14.6). */
export function TextSizeSteps() {
  const [size, step] = useNoteSize();
  return (
    <>
      <button type="button" className="icon-btn size-step" onClick={() => step(-1)} disabled={size === NOTE_SIZES[0]} aria-label="Smaller text" title="Smaller text">A−</button>
      <button type="button" className="icon-btn size-now" onClick={() => step(0)} aria-live="polite" title="Back to the usual size">{Math.round(size * 100)}%</button>
      <button type="button" className="icon-btn size-step is-larger" onClick={() => step(1)} disabled={size === NOTE_SIZES[NOTE_SIZES.length - 1]} aria-label="Larger text" title="Larger text">A+</button>
    </>
  );
}

/** The bar over an open note (Aa on its top bar, or Text size… in its ⋯ menu), so the text changes as you press. */
export default function TextSizeBar({ onClose }) {
  return (
    <div className="find-wrap">
      <div className="find-bar size-bar" role="group" aria-label="Text size">
        <span className="size-text">Text size</span>
        <TextSizeSteps />
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close text size" title="Close"><Icon name="x" size={15} /></button>
      </div>
    </div>
  );
}
