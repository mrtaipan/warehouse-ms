import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = (await readFile(new URL('../utils/permissions.js', import.meta.url), 'utf8'))
  .replace("'./delivery-access.mjs'", JSON.stringify(new URL('../utils/delivery-access.mjs', import.meta.url).href))
const permissions = await import(`data:text/javascript,${encodeURIComponent(source)}`)
const view = 'arkline.progress_snapshot.endorsement.view'
const add = 'arkline.progress_snapshot.endorsement.add'

test('Endorsement Snapshot exposes View and Add in User Access and staff defaults', () => {
  const seeds = permissions.getPermissionSeedRows().map(row => row.code)
  assert.ok(seeds.includes(view))
  assert.ok(seeds.includes(add))
  const defaults = permissions.getDefaultPermissionsForRole('arkline_staff')
  assert.ok(defaults.includes(view))
  assert.ok(defaults.includes(add))
})

test('endorsement permission alone grants the page and sidebar without other Arkline access', () => {
  const access = permissions.getArklineFeatureAccess('arkline_staff', [view])
  assert.equal(access.progressEndorsement, true)
  assert.equal(access.progressEndorsementAdd, false)
  assert.equal(access.progressOverview, true)
  assert.equal(access.menu, true)
  assert.equal(access.menuHref, '/dashboard/arkline/progress-overview')
  assert.equal(access.directory, false)
  assert.equal(permissions.canAccessPath('/dashboard/arkline/progress-overview', 'arkline_staff', [view]), true)
})

test('add implies view, but role name alone never grants access and external stays restricted', () => {
  const allowed = permissions.getArklineFeatureAccess('arkline_staff', [add])
  assert.equal(allowed.progressEndorsement, true)
  assert.equal(allowed.progressEndorsementAdd, true)
  assert.equal(permissions.getArklineFeatureAccess('arkline_staff', []).progressEndorsement, false)
  assert.equal(permissions.getArklineFeatureAccess('external', [view, add]).progressEndorsement, false)
  assert.equal(permissions.getArklineFeatureAccess('external', [view, add]).progressEndorsementAdd, false)
  assert.equal(permissions.getArklineFeatureAccess('admin', []).progressEndorsementAdd, true)
})
