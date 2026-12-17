import test from 'node:test'
import assert from 'node:assert/strict'

import { getDefaultPaymentTarget } from '../app/dashboard/myarklife/payment-routing.mjs'

test('HQ can choose a payment destination', () => {
  assert.equal(getDefaultPaymentTarget('HQ'), null)
  assert.equal(getDefaultPaymentTarget('Head Office'), null)
})

test('Arkline groups default to Arkline payment', () => {
  assert.equal(getDefaultPaymentTarget('Arkline'), 'ARKLINE')
  assert.equal(getDefaultPaymentTarget('Arkline Staff'), 'ARKLINE')
})

test('all non-Arkline non-HQ groups default to MOB payment', () => {
  assert.equal(getDefaultPaymentTarget('MOB'), 'MOB')
  assert.equal(getDefaultPaymentTarget('OI'), 'MOB')
  assert.equal(getDefaultPaymentTarget('Warehouse'), 'MOB')
  assert.equal(getDefaultPaymentTarget(''), 'MOB')
})
