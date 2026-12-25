// A card's ref as the pages show it (ui/ref.ts): its label, its kind and the URL it opens, for each
// shape the CLI takes and for the older refs boards still hold.
import { assert, test } from 'orca/testing'
import { refView } from '../ref'

test('a ticket or issue URL shows its key and opens the URL', () => {
  for (const [ref, key] of [
    ['https://acme.atlassian.net/browse/CAMP-2313', 'CAMP-2313'],
    ['https://acme.atlassian.net/browse/CAMP-2313?focusedCommentId=9', 'CAMP-2313'],
    ['https://linear.app/team/issue/ENG-123/some-slug', 'ENG-123'],
    ['https://jira.acme.io/projects/CAMP/boards/12?selectedIssue=CAMP-7', 'CAMP-7'],
    ['https://acme.atlassian.net/jira/software/c/projects/MY_PROJ/issues/MY_PROJ-12', 'MY_PROJ-12'],
  ]) {
    assert.deepEqual(refView(ref), { label: key, kind: 'ticket', href: ref }, ref)
  }
})

test('a GitHub pull request or issue URL shows owner/repo#n and opens the URL', () => {
  for (const ref of [
    'https://github.com/acme/web/pull/56',
    'https://github.com/acme/web/issues/56',
    'https://github.com/acme/web/pull/56/files',
    'https://github.com/acme/web/pull/56#issuecomment-1',
    'https://www.github.com/acme/web/pull/56/',
  ]) {
    assert.deepEqual(refView(ref), { label: 'acme/web#56', kind: 'github', href: ref }, ref)
  }
})

test('a GitHub owner/repo#n opens its issue page, where GitHub sends a pull request on', () => {
  assert.deepEqual(refView('vercel/next.js#123'), {
    label: 'vercel/next.js#123',
    kind: 'github',
    href: 'https://github.com/vercel/next.js/issues/123',
  })
})

test('another URL shows its host and path, without the scheme, www, query, hash or last slash', () => {
  for (const [ref, label] of [
    [
      'https://sentry.tsl.io/organizations/tsl/issues/48213/?project=4&query=is%3Aunresolved',
      'sentry.tsl.io/organizations/tsl/issues/48213',
    ],
    ['https://www.example.com/docs/plan#goals', 'example.com/docs/plan'],
    ['http://localhost:3000/', 'localhost:3000'],
    ['https://github.com/acme/web', 'github.com/acme/web'],
    ['https://github.com/acme/web/pulls', 'github.com/acme/web/pulls'],
  ]) {
    assert.deepEqual(refView(ref), { label, kind: 'url', href: ref }, ref)
  }
  // The href is the parsed URL: a scheme or host in capitals comes out in lower case.
  assert.deepEqual(refView('HTTPS://Example.com/a'), {
    label: 'example.com/a',
    kind: 'url',
    href: 'https://example.com/a',
  })
})

test('a bare ticket key shows as it is and opens nothing', () => {
  assert.deepEqual(refView('CAMP-2313'), { label: 'CAMP-2313', kind: 'ticket', href: null })
  assert.deepEqual(refView(' MY_PROJ-12 '), { label: 'MY_PROJ-12', kind: 'ticket', href: null })
})

test('any other ref shows as it is and opens nothing', () => {
  for (const ref of [
    'docs/auth.md',
    'after CAMP-2310',
    'web-3',
    'https://example.com/a b',
    'https://',
    'javascript:alert(1)',
    'ftp://example.com/file',
    'see https://example.com',
  ]) {
    assert.deepEqual(refView(ref), { label: ref, kind: 'plain', href: null }, ref)
  }
})
