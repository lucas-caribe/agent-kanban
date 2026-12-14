// Folder names for workspaces: the first folder below a board's root, and the name of a repo from
// the path of its Orca project (the repo's root folder).
import { realpathSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

/** The first folder of `dir` below `root` (`pantry` for <root>/pantry/pantry-workspace); null at the root or
 * outside it. Both are compared with symlinks resolved. */
export function folderBelow(root: string, dir: string): string | null {
  const r = real(root).replace(/\/+$/, '')
  const d = real(dir)
  if (!d.startsWith(`${r}/`)) return null
  return d.slice(r.length + 1).split('/')[0] || null
}
const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

/** The repo's name from its project path: the last folder's name without a trailing `.git` (a bare
 * repository); a dot-folder (`<repo>/.bare`, a bare repo kept inside the repo's folder) goes by
 * its parent's name. Trailing separators are ignored and the platform's path rules apply. Pure: no
 * file system access. */
export function repoNameFromPath(path: string): string {
  const name = basename(path)
  if (name.startsWith('.')) return basename(dirname(path))
  return name.replace(/\.git$/, '') || basename(dirname(path))
}
