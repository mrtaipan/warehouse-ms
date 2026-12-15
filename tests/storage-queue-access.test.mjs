import assert from 'node:assert/strict'
import test from 'node:test'
import { getStorageQueueLoadScope } from '../utils/storage-queue-access.mjs'

test('MOB CS does not request Arkline-only queue data', () => {
  assert.deepEqual(getStorageQueueLoadScope({ lockedGroup: 'MOB', currentStock: true }), {
    loadQueue: false,
    includeArkline: false,
  })
  assert.deepEqual(getStorageQueueLoadScope({ lockedGroup: 'MOB', storageQueue: true }), {
    loadQueue: true,
    includeArkline: false,
  })
})

test('authorized Arkline and unrestricted storage users can load Arkline queue', () => {
  assert.deepEqual(getStorageQueueLoadScope({ lockedGroup: 'ARKLINE', storageQueue: true }), {
    loadQueue: true,
    includeArkline: true,
  })
  assert.deepEqual(getStorageQueueLoadScope({ storageQueue: true }), {
    loadQueue: true,
    includeArkline: true,
  })
})

test('loan managers without queue access only load regular loan sources', () => {
  assert.deepEqual(getStorageQueueLoadScope({ productLoansEdit: true }), {
    loadQueue: true,
    includeArkline: false,
  })
})
