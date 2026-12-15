// Copying text from the pages. Orca draws them sandboxed and its plugin API has no clipboard
// method, so the page copies by itself: through the Clipboard API, and where that is refused,
// through a selected, hidden text field and the copy command.

/** What copyText uses of the page: its own by default, stand-ins in tests. */
export interface CopyPage {
  /** The Clipboard API, when the frame has one. */
  clipboard?: Pick<Clipboard, 'writeText'>
  document: Pick<Document, 'createElement' | 'body' | 'execCommand'>
}

/** Puts `text` on the clipboard; called from a click or key press. Focus goes back to `from`, which
 * the hidden field takes for a moment. False when neither way is allowed. */
export async function copyText(
  text: string,
  from: HTMLElement,
  page: CopyPage = { clipboard: navigator.clipboard, document },
): Promise<boolean> {
  try {
    if (!page.clipboard) throw new Error('No Clipboard API in this frame')
    await page.clipboard.writeText(text)
    return true
  } catch {
    // Refused, or no Clipboard API: the copy command below.
  }
  const field = page.document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.setAttribute('aria-hidden', 'true')
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  page.document.body.append(field)
  field.select()
  let ok: boolean
  try {
    ok = page.document.execCommand('copy')
  } catch {
    ok = false
  }
  field.remove()
  from.focus({ preventScroll: true })
  return ok
}
