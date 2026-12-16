// A card's ref as the pages show it: a short label, the kind of thing it names (which picks its
// icon) and the URL it opens. The CLI takes a ticket key, an http(s) URL or a GitHub owner/repo#n;
// older boards hold refs of any shape, which show as they are and open nothing. The label is plain
// text for the caller to escape, and every URL has passed externalUrl.
import { externalUrl } from './markdown'

/** A ticket or issue key, a GitHub pull request or issue, another URL, or anything else. */
export type RefKind = 'ticket' | 'github' | 'url' | 'plain'

export type RefView = {
  /** A ticket key, owner/repo#n, a URL's host and path, or the ref itself. */
  label: string
  kind: RefKind
  /** The http(s) URL the ref opens, or null when it opens nothing. */
  href: string | null
}

// The shapes of model.py's REF_SHAPES.
const TICKET = /^[A-Z][A-Z0-9_]+-\d+$/
const URL_REF = /^https?:\/\/\S+$/i
const GITHUB_REF = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)#(\d+)$/
/** A GitHub pull request or issue page, with or without a page under it (`/files`). */
const GITHUB_PATH = /^\/([^/]+)\/([^/]+)\/(?:pull|issues)\/(\d+)(?:\/|$)/

/** How the pages show `ref`: its label, its kind and the URL it opens. */
export function refView(ref: string): RefView {
  const text = String(ref ?? '').trim()
  if (TICKET.test(text)) return { label: text, kind: 'ticket', href: null }
  const gh = GITHUB_REF.exec(text)
  if (gh) {
    // GitHub sends an issue URL on to the pull request when the number is one.
    const href = externalUrl(`https://github.com/${gh[1]}/${gh[2]}/issues/${gh[3]}`)
    return { label: text, kind: 'github', href }
  }
  const href = URL_REF.test(text) ? externalUrl(text) : null
  if (!href) return { label: text, kind: 'plain', href: null }
  const url = new URL(href)
  const host = url.host.replace(/^www\./, '')
  const pr = host === 'github.com' ? GITHUB_PATH.exec(url.pathname) : null
  if (pr) return { label: `${pr[1]}/${pr[2]}#${pr[3]}`, kind: 'github', href }
  // A tracker's issue page names the key in its path (Jira's /browse/ACME-1, Linear's
  // /team/issue/ENG-12/slug); a Jira board or search names the open one in `selectedIssue`.
  const key =
    url.pathname.split('/').find((part) => TICKET.test(part)) ??
    url.searchParams.get('selectedIssue')
  if (key && TICKET.test(key)) return { label: key, kind: 'ticket', href }
  return { label: host + url.pathname.replace(/\/+$/, ''), kind: 'url', href }
}
