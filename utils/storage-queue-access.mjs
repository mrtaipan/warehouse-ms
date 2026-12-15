export function getStorageQueueLoadScope(access = {}) {
  const canReadQueue = Boolean(access.storageQueue || access.storageQueueEdit)
  return {
    loadQueue: canReadQueue || Boolean(access.productLoansEdit),
    includeArkline: canReadQueue && (!access.lockedGroup || access.lockedGroup === 'ARKLINE'),
  }
}
