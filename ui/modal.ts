// The tab's card detail is a modal over the board. The page's own handlers use these small rules
// for what the modal does with the keyboard and the pointer, so each can be tested on its own.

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

/** A click on the backdrop closes the modal only when the press and the release both landed on it,
 * so a text selection that ends outside the box does not, and not while a send is in flight, so its
 * receipt or warning is not lost. */
export function backdropClick(
  pressed: unknown,
  released: unknown,
  backdrop: unknown,
  sending = false,
): boolean {
  return !sending && pressed === backdrop && released === backdrop
}

/** The card that gets focus back when the modal closes: the one it was opened from, even after a
 * dependency link swapped the content; else the card that is open. */
export function returnTo(openedFrom: string | null, open: string | null): string | null {
  return openedFrom ?? open
}
