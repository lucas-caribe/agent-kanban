// The images on the open card's notes. The worker hands an image over in parts, as base64 (Orca caps
// an answer at 1 MiB); the page joins them and shows them from a blob URL, which it keeps while the
// card is open. A path always names the same bytes, so an image is read once.
import type { Card } from './model'

export type ImageState =
  { state: 'loading' } | { state: 'ready'; url: string } | { state: 'failed' }

type Part = { type: string; parts: number; data: string }

/** What createImages uses of the page: its own by default, stand-ins in tests. */
export interface ImagePage {
  url(blob: Blob): string
  revoke(url: string): void
  /** Rejects when the browser cannot draw the image. */
  decode(url: string): Promise<void>
}

const PAGE: ImagePage = {
  url: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
  decode(url) {
    const img = new Image()
    img.src = url
    return img.decode()
  },
}

/** The image a step from `from` leads to among a note's images, around the ends and past any that
 * cannot be shown; `from` itself when there is no other. */
export function stepImage(
  paths: readonly string[],
  from: string,
  step: 1 | -1,
  ready: (path: string) => boolean,
): string {
  const at = paths.indexOf(from)
  if (at < 0) return from
  for (let i = 1; i < paths.length; i++) {
    const path = paths[(at + step * i + paths.length * i) % paths.length]!
    if (ready(path)) return path
  }
  return from
}

/** The images of a card's notes, newest note first, as the timeline shows them. */
export const imagesOf = (card: Pick<Card, 'notes'> | null): string[] =>
  [...(card?.notes ?? [])].reverse().flatMap((n) => n.images ?? [])

/** `request` asks the worker for one part of an image; `changed` runs when an image loaded or failed. */
export function createImages(
  request: (path: string, part: number) => Promise<Part>,
  changed: () => void,
  page: ImagePage = PAGE,
) {
  const held = new Map<string, ImageState>()
  let running = false

  /** The image's blob URL, or null once `wanted` says nothing shows it. */
  async function load(path: string, wanted: () => boolean): Promise<string | null> {
    const bytes: Uint8Array<ArrayBuffer>[] = []
    let type = ''
    for (let part = 0, parts = 1; part < parts; part++) {
      const got = await request(path, part)
      if (!wanted()) return null
      ;({ type, parts } = got)
      bytes.push(Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0)))
    }
    const url = page.url(new Blob(bytes, { type }))
    try {
      await page.decode(url)
    } catch (e) {
      page.revoke(url)
      throw e
    }
    return url
  }

  /** Loads what is waiting, one image at a time. */
  async function run(): Promise<void> {
    if (running) return
    running = true
    try {
      for (;;) {
        const next = [...held].find(([, s]) => s.state === 'loading')
        if (!next) return
        const [path, entry] = next
        const wanted = () => held.get(path) === entry
        let done: ImageState = { state: 'failed' }
        try {
          const url = await load(path, wanted)
          if (url) done = { state: 'ready', url }
        } catch {
          // Missing, refused or not an image the browser can draw: the note says so.
        }
        if (wanted()) {
          held.set(path, done)
          changed()
        } else if (done.state === 'ready') page.revoke(done.url)
      }
    } finally {
      running = false
    }
  }

  return {
    get: (path: string): ImageState | undefined => held.get(path),
    /** Keeps exactly the images at `paths`: new ones start to load, the others are let go. */
    show(paths: readonly string[]): void {
      const keep = new Set(paths)
      for (const [path, s] of held) {
        if (keep.has(path)) continue
        if (s.state === 'ready') page.revoke(s.url)
        held.delete(path)
      }
      for (const path of keep) if (!held.has(path)) held.set(path, { state: 'loading' })
      void run()
    },
  }
}
