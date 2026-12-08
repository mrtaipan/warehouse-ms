import test from 'node:test'
import assert from 'node:assert/strict'
import { getProductVariantMergeCompatibility } from '../utils/product-variant-merge-eligibility.mjs'

test('allows different models when brand and category match', () => {
  assert.equal(getProductVariantMergeCompatibility([
    { productModelId: 10, brandId: 2, categoryId: 5 },
    { productModelId: 11, brandId: 2, categoryId: 5 },
  ]).canMerge, true)
})

test('rejects mixed brands or categories', () => {
  const source = { brandId: 2, categoryId: 5 }
  assert.equal(getProductVariantMergeCompatibility([source, { brandId: 3, categoryId: 5 }]).canMerge, false)
  assert.equal(getProductVariantMergeCompatibility([source, { brandId: 2, categoryId: 6 }]).canMerge, false)
})

test('rejects missing brand or category', () => {
  const source = { brandId: 2, categoryId: 5 }
  assert.equal(getProductVariantMergeCompatibility([source, { brandId: 0, categoryId: 5 }]).canMerge, false)
  assert.equal(getProductVariantMergeCompatibility([source, { brandId: 2, categoryId: 0 }]).canMerge, false)
  assert.equal(getProductVariantMergeCompatibility([{ brandId: '0', categoryId: 5 }, { brandId: '0', categoryId: 5 }]).canMerge, false)
})
