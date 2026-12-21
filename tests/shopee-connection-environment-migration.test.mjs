import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('connection migration retains sandbox tokens and separates live shops', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create table public.shopee_connections (
      shop_id text primary key, access_token_encrypted text not null
    ); insert into public.shopee_connections values ('123', 'sandbox-token');`)
    await db.exec(await readFile(new URL('../supabase/20261221054731_shopee_connection_environment.sql', import.meta.url), 'utf8'))
    await db.exec(`insert into public.shopee_connections (environment, shop_id, access_token_encrypted)
      values ('live', '123', 'live-token')`)
    const { rows } = await db.query(`select environment, shop_id, access_token_encrypted
      from public.shopee_connections order by environment desc`)
    assert.deepEqual(rows, [
      { environment: 'sandbox', shop_id: '123', access_token_encrypted: 'sandbox-token' },
      { environment: 'live', shop_id: '123', access_token_encrypted: 'live-token' }
    ])
    await assert.rejects(db.exec(`insert into public.shopee_connections
      (environment, shop_id, access_token_encrypted) values ('other', '456', 'invalid')`))
  } finally {
    await db.close()
  }
})
