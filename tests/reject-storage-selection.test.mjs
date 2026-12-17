import assert from 'node:assert/strict'
import test from 'node:test'
import { getRejectReleaseKey, getRejectSizeGrade, getRejectSizeGradeKey } from '../utils/reject-storage-selection.mjs'

test('missing size and grade are safe for manual reject storage items', () => {
  assert.deepEqual(getRejectSizeGrade({ size: ' m ', grade: null }), { size: 'M', grade: '' })
  assert.equal(getRejectSizeGradeKey({ size: null, grade: null }), '["",""]')
})

test('selection groups normalized values without merging missing grades into known grades', () => {
  const ungraded = getRejectSizeGradeKey({ size: ' m ', grade: null })
  assert.equal(ungraded, getRejectSizeGradeKey({ size: 'M', grade: '' }))
  assert.notEqual(ungraded, getRejectSizeGradeKey({ size: 'M', grade: 'C' }))
  assert.equal(getRejectSizeGradeKey({ size: 'm', grade: ' c ' }), '["M","C"]')
})

test('Arkline release keeps packing and QC sources separate', () => {
  const item = { size: 'm', grade: null, sourceType: 'PACKING_REJECT' }
  assert.notEqual(getRejectReleaseKey(item, 'ARKLINE'), getRejectReleaseKey({ ...item, sourceType: 'QC_REJECT' }, 'ARKLINE'))
  assert.equal(getRejectReleaseKey(item, 'REGULAR'), getRejectSizeGradeKey(item))
})
