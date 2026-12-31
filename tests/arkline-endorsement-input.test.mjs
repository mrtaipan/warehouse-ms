import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeEndorsementField, phoneSuffix, endorsementUsernameSuggestions, buildDeliverableQuantities } from '../lib/arkline-endorsement-input.mjs'

test('phone suffix accepts local, country-prefixed and formatted numbers', () => {
  for (const number of ['0812-3456-7890', '+62 812 3456 7890', '6281234567890', '81234567890']) {
    assert.equal(`+62${phoneSuffix(number)}`, '+6281234567890')
  }
  assert.equal(phoneSuffix(''), '')
})
test('normalizes identity and bank fields without changing deliverables', () => {
  for (const key of ['recipient', 'address', 'account', 'bank']) assert.equal(normalizeEndorsementField(key, 'Example'), 'EXAMPLE')
  assert.equal(normalizeEndorsementField('username', '@Example'), '@example')
  assert.equal(normalizeEndorsementField('accountNumber', '001-23 a4'), '001234')
  assert.equal(normalizeEndorsementField('sow', 'One Reel'), 'One Reel')
})

test('username recommendations are unique and normalized but new names remain valid', () => {
  assert.deepEqual(endorsementUsernameSuggestions([{ username: ' @Partner ' }, { username: 'PARTNER' }, { username: '' }, { username: 'new' }]), ['@new', '@partner'])
  assert.equal(normalizeEndorsementField('username', '@AnotherPartner'), '@anotherpartner')
})

test('structured deliverables omit unused types and require positive integers', () => {
  assert.deepEqual(buildDeliverableQuantities({ vt: '2', igr: '0', yc: '', th: '1' }), [{ deliverable_id: 'vt', qty: 2 }, { deliverable_id: 'th', qty: 1 }])
  assert.throws(() => buildDeliverableQuantities({}), /at least one/)
  assert.throws(() => buildDeliverableQuantities({ vt: '-1' }), /whole/)
  assert.throws(() => buildDeliverableQuantities({ vt: '1.5' }), /whole/)
  assert.throws(() => buildDeliverableQuantities({ vt: '2147483648' }), /whole/)
})
