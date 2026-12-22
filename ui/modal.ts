// The tab's card detail is a modal over the board, and the Send to agent and Close card dialogs sit
// over the card (or the board) in both surfaces. The page's own handlers use these small rules for
// what the modal and the dialogs do with the keyboard and the pointer, so each can be tested on its own.

/** What a key does while the modal is open and the focus is on `inside` or outside the modal:
 * `tab` is kept within the modal, `pass` goes on to the page's own handlers, `ignore` is the
 * board's shortcut and does nothing. Esc and the chords (Ctrl+F) always pass. */
export function modalKey(key: string, chord: boolean, inside: boolean): 'tab' | 'pass' | 'ignore' {
  if (key === 'Tab') return 'tab'
  if (key === 'Escape' || chord) return 'pass'
  if (key === '/') return 'ignore'
  return inside ? 'pass' : 'ignore'
}

/** Where Tab goes among the modal's `count` focusable controls, from the one at `index` (-1 when
 * focus is not on one): the index to focus, or null to let the browser step as usual. With no
 * controls it answers -1, the modal itself. */
export function trapTab(count: number, index: number, backwards: boolean): number | null {
  if (count === 0) return -1
  if (index < 0) return backwards ? count - 1 : 0
  if (!backwards && index === count - 1) return 0
  if (backwards && index === 0) return count - 1
  return null
}

/** Whether a click closes the modal or the dialog: its target is the backdrop element (a click's
 * target is the nearest common ancestor of the press and the release, so both landed there), and no
 * write or send is in flight, so its result (a receipt, a warning, an error) is not lost. */
export function backdropCloses(onBackdrop: boolean, busy: boolean): boolean {
  return onBackdrop && !busy
}

/** What a key does while an image is open: Esc closes it, Tab stays within it, + and - zoom it, 0
 * fits it, and Enter goes to its actual size and back, unless focus is on a button, which takes it as
 * its press. The left and right arrows go to the previous and next image, and with Shift scroll a
 * zoomed one sideways. A chord and any other key are the browser's (up and down scroll it), never a
 * shortcut of the page under it. */
export function imageKey(
  key: string,
  { chord = false, onButton = false, shift = false } = {},
): 'close' | 'tab' | 'in' | 'out' | 'fit' | 'toggle' | 'prev' | 'next' | 'left' | 'right' | 'pass' {
  if (key === 'Escape') return 'close'
  if (key === 'Tab') return 'tab'
  if (chord) return 'pass'
  if (key === '+' || key === '=') return 'in'
  if (key === '-') return 'out'
  if (key === '0') return 'fit'
  if (key === 'ArrowLeft') return shift ? 'left' : 'prev'
  if (key === 'ArrowRight') return shift ? 'right' : 'next'
  return key === 'Enter' && !onButton ? 'toggle' : 'pass'
}

export type DialogKind = 'close' | 'send' | 'skill'

/** What a key does while a dialog is up, with focus on a `button`, the verdict `field` or anything
 * else in it: `tab` stays in the dialog, `cancel` shuts it (Esc), `confirm` is its action (Close card,
 * Send, Turn off), `hold` does nothing, `pass` leaves the key to the control. The page's own shortcuts wait
 * either way. Ctrl+Enter (Cmd+Enter) confirms from anywhere. In Close card, Enter confirms too,
 * except on a button, which takes it as its own press, and Shift+Enter breaks a line in the verdict.
 * A held key's repeats never confirm: the Enter that opened the dialog from its button would
 * otherwise go on into it. */
export function dialogKey(
  kind: DialogKind,
  key: string,
  mods: { shift: boolean; chord: boolean; repeat?: boolean },
  on: 'button' | 'field' | 'other',
): 'tab' | 'cancel' | 'confirm' | 'hold' | 'pass' {
  if (key === 'Tab') return 'tab'
  if (key === 'Escape') return 'cancel'
  if (key !== 'Enter') return 'pass'
  const confirms = mods.chord || (kind === 'close' && !mods.shift && on !== 'button')
  if (!confirms) return 'pass'
  return mods.repeat ? 'hold' : 'confirm'
}

/** The status row's Done in the open card. */
export const DONE_RADIO = '#detail-view [data-move="done"]'

/** Where focus goes when a dialog shuts: back to what opened it (`opener`, a selector), except
 * after a close written from the card detail, whose Close card button is gone with it: then the
 * status row's Done, now checked. A card dropped on Done keeps its own: it is in Done now. The
 * status row's Done too when the opener is no longer `shown` in the detail (the card was closed
 * elsewhere, and the detail draws neither Close card nor Send to agent for a Done card). */
export function dialogReturn(
  opener: string,
  written: boolean,
  inDetail: boolean,
  shown = true,
): string {
  return (written || !shown) && inDetail ? DONE_RADIO : opener
}

/** The card that gets focus back when the modal closes: the one it was opened from, even after a
 * dependency link swapped the content; else the card that is open. */
export function returnTo(openedFrom: string | null, open: string | null): string | null {
  return openedFrom ?? open
}

/** What a key does to the scrolling body when focus is on the modal itself, which does not scroll:
 * PageUp and PageDown move by `height` (less a line of overlap), Home and End go to the ends
 * (`start`, `end`), the arrows step a line. Any other key is null. */
export function pagingKey(key: string, height: number): number | 'start' | 'end' | null {
  const page = Math.max(height - 40, 40)
  switch (key) {
    case 'PageDown':
      return page
    case 'PageUp':
      return -page
    case 'Home':
      return 'start'
    case 'End':
      return 'end'
    case 'ArrowDown':
      return 40
    case 'ArrowUp':
      return -40
    default:
      return null
  }
}
