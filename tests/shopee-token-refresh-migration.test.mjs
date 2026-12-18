import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('refresh migration preserves existing connections and restricts state', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create table public.shopee_connections (
      shop_id text primary key, updated_at timestamptz not null default now()
    ); insert into public.shopee_connections(shop_id) values ('123');`)
    await db.exec(await readFile(new URL('../supabase/20261218100000_shopee_token_refresh.sql', import.meta.url), 'utf8'))
    const { rows } = await db.query('select shop_id, refresh_state from public.shopee_connections')
    assert.deepEqual(rows, [{ shop_id: '123', refresh_state: null }])
    await db.exec("update public.shopee_connections set refresh_state = 'refreshing' where shop_id = '123'")
    await assert.rejects(db.exec("update public.shopee_connections set refresh_state = 'invalid'"))
  } finally {
    await db.close()
  }
})
