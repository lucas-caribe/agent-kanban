// The first folder below a root and the repo name from a project path (src/repo.ts): pure strings.
import './testenv'
import { assert, test } from 'orca/testing'
import { folderBelow, repoNameFromPath } from '../repo'

test('a repo goes by its folder name; a trailing slash is ignored', () => {
  assert.equal(repoNameFromPath('/home/u/site-backend'), 'site-backend')
  assert.equal(repoNameFromPath('/home/u/site-backend/'), 'site-backend')
})

test('a bare repository goes by its name without .git', () => {
  assert.equal(repoNameFromPath('/srv/site-compose.git'), 'site-compose')
  assert.equal(repoNameFromPath('/srv/site-compose.git/'), 'site-compose')
})

test("a dot-folder (a bare repo kept inside the repo's folder) goes by its parent's name", () => {
  assert.equal(repoNameFromPath('/home/u/site-api/.bare'), 'site-api')
  assert.equal(repoNameFromPath('/home/u/site-api/.bare/'), 'site-api')
})

test('the first folder below a root: the project group folder of a workspace; none at the root or outside it', () => {
  assert.equal(folderBelow('/w/projects', '/w/projects/pantry/pantry-workspace'), 'pantry')
  assert.equal(folderBelow('/w/projects/', '/w/projects/site'), 'site')
  assert.equal(folderBelow('/w/projects', '/w/projects'), null)
  assert.equal(folderBelow('/w/projects', '/w/projects-old/pantry'), null)
  assert.equal(folderBelow('/w/projects', '/elsewhere/pantry'), null)
})
