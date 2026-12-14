/**
 * Inline field messages: the text under a field that says why an edit was refused,
 * clamped or rejected by the server.
 *
 * `main.ts` keeps the messages in a map keyed by the field's selector (the same
 * selector it uses to restore focus) and calls `paintFieldMessages()` after every
 * render and whenever the map changes. Painting is idempotent: it first removes what
 * it added last time, so a cleared message leaves no trace.
 *
 * Accessibility:
 * - the message is visible text, linked to the field with `aria-describedby`, so it is
 *   read when the field gets focus (the live-region announcement still happens too);
 * - errors set `aria-invalid='true'`, notes (a clamped value) do not, because the saved
 *   value is valid;
 * - a message placed inside a `<label>` would join the field's accessible name, so the
 *   field gets an explicit `aria-label` with the label's own text first.
 */

export type FieldMessageKind = 'error' | 'note';

export interface FieldMessage {
  text: string;
  kind: FieldMessageKind;
}

const MSG_CLASS = 'field-msg';

/** The label's own text, without the control and without any field message ("Cash in bank today USD"). */
function labelText(label: HTMLLabelElement): string {
  const copy = label.cloneNode(true) as HTMLElement;
  for (const x of copy.querySelectorAll(`input, select, textarea, .${MSG_CLASS}`)) x.remove();
  // Adjacent elements (<span>Cash</span><em>USD</em>) are separate words to a screen reader.
  return [...copy.childNodes]
    .map((n) => n.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Undoes everything a previous paint added inside `root`. */
function clear(root: ParentNode): void {
  for (const old of root.querySelectorAll(`.${MSG_CLASS}`)) old.remove();
  for (const el of root.querySelectorAll<HTMLElement>('[data-fm]')) {
    const id = el.dataset.fm;
    const rest = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((x) => x && x !== id);
    if (rest.length) el.setAttribute('aria-describedby', rest.join(' '));
    else el.removeAttribute('aria-describedby');
    if (el.dataset.fmInvalid) el.removeAttribute('aria-invalid');
    if (el.dataset.fmLabel) el.removeAttribute('aria-label');
    delete el.dataset.fm;
    delete el.dataset.fmInvalid;
    delete el.dataset.fmLabel;
  }
}

/** Paints `messages` (selector to message) inside `root`. Selectors that match nothing are skipped. */
export function paintFieldMessages(root: HTMLElement, messages: ReadonlyMap<string, FieldMessage>): void {
  clear(root);
  let n = 0;
  for (const [selector, msg] of messages) {
    let el: HTMLElement | null = null;
    try {
      el = root.querySelector<HTMLElement>(selector);
    } catch {
      el = null;
    }
    if (!el) continue;
    const id = `fm-${++n}`;
    const note = root.ownerDocument.createElement('span');
    note.id = id;
    note.className = `${MSG_CLASS} ${msg.kind}`;
    note.textContent = msg.text;
    // Row editors: under the whole row (its columns are narrow). Labelled fields: inside
    // the label, under the input. Anything else: right after the control (or its bar).
    const row = el.closest<HTMLElement>("[role='group'].row, [role='group'].saferow");
    const label = el.closest('label');
    if (label && !row) {
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) {
        el.setAttribute('aria-label', labelText(label));
        el.dataset.fmLabel = '1';
      }
      label.appendChild(note);
    } else {
      // After earlier messages for the same anchor, so two messages keep their order.
      let anchor: Element = row ?? el.closest<HTMLElement>('.csv-bar') ?? el;
      while (anchor.nextElementSibling?.classList.contains(MSG_CLASS)) anchor = anchor.nextElementSibling;
      anchor.insertAdjacentElement('afterend', note);
    }
    const described = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    el.setAttribute('aria-describedby', [...described, id].join(' '));
    el.dataset.fm = id;
    if (msg.kind === 'error' && el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'true');
      el.dataset.fmInvalid = '1';
    }
  }
}
