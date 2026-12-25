// Folder names for workspaces: the first folder below a board's root, and the name of a repo from
// the path of its Orca project (the repo's root folder).
import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'

/** The first folder of `dir` below `root` (`pantry` for <root>/pantry/pantry-workspace); null at the root or
 * outside it. Both are compared with symlinks resolved. */
export function folderBelow(root: string, dir: string): string | null {
  const below = relative(realFolder(root), realFolder(dir))
  // On Windows a folder on another drive has no relative path.
  if (!below || isAbsolute(below)) return null
  const first = below.split(sep)[0]
  return first === '..' ? null : first
}
/** The path with symlinks resolved, as the CLI registers it: on Windows also in the disk's own letter
 * case and long names, as Python's realpath gives it. The path as written, without a trailing
 * separator, when it does not exist. */
export function realFolder(p: string): string {
  try {
    return realpathSync.native(p)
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
