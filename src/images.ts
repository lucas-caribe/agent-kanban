// Reads the images on card notes for the pages, a part at a time. The CLI keeps them in the store at
// files/<board>/<card id>/<name> (cli/kanban_cli/images.py); nothing outside that folder is read.
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'

const FILES = 'files'
const MAX_BYTES = 10 * 1024 * 1024
/** The bytes one answer carries: as base64, 960 KiB of Orca's 1 MiB cap on an answer. */
export const IMAGE_PART = 720 * 1024

const REFUSED = 'That is not an image in the store'

/** The image's MIME type by its first bytes, or null when they are no PNG, JPEG or WebP. */
export function imageType(head: Buffer): string | null {
  if (head.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))) return 'image/png'
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp'
  return null
}

/** The real path of the image `path` names under `store`, or an error: a path that resolves outside
 * the store's own `files` folder, through `..` or a symlink, is refused. */
async function resolved(store: string, path: unknown): Promise<string> {
  if (typeof path !== 'string' || !path || path.length > 4096 || path.includes('\0'))
    throw new Error(REFUSED)
  let file: string
  let files: string
  try {
    files = join(await realpath(store), FILES)
    file = await realpath(join(store, path))
  } catch (cause) {
    throw new Error('The image is missing from the store', { cause })
  }
  if (!file.startsWith(files + sep)) throw new Error(REFUSED)
  return file
}

/** Part `part` (from 0) of the image at `path`, relative to the store. */
export async function readImagePart(
  store: string,
  path: unknown,
  part: unknown,
): Promise<{ type: string; parts: number; data: string }> {
  if (typeof part !== 'number' || !Number.isInteger(part) || part < 0)
    throw new Error('Invalid image part')
  const file = await open(
    await resolved(store, path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error(REFUSED)
    const head = Buffer.alloc(16)
    await file.read(head, 0, head.length, 0)
    const type = imageType(head)
    if (!type) throw new Error(REFUSED)
    const parts = Math.ceil(stat.size / IMAGE_PART)
    if (part >= parts) throw new Error('Invalid image part')
    const start = part * IMAGE_PART
    const bytes = Buffer.alloc(Math.min(IMAGE_PART, stat.size - start))
    const { bytesRead } = await file.read(bytes, 0, bytes.length, start)
    return { type, parts, data: bytes.toString('base64', 0, bytesRead) }
  } finally {
    await file.close()
  }
}
