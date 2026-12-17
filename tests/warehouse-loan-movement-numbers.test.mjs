import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('loan movements show loan numbers for existing and future entries', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create table warehouse_loans (id uuid primary key, loan_number text not null);
      create table warehouse_storage_movements (
        id bigint generated always as identity primary key,
        movement_type text not null,
        from_location_label text,
        to_location_label text
      );
      insert into warehouse_loans values
        ('99da0046-ed43-4e29-b494-dceb5f178db5', 'AL1-10XII26');
      insert into warehouse_storage_movements
        (movement_type, from_location_label, to_location_label) values
        ('LOAN_OUT', 'SHELVING / A2 / 3 / B', 'Peminjaman 99da0046-ed43-4e29-b494-dceb5f178db5'),
        ('LOAN_RETURN', 'Peminjaman 99da0046-ed43-4e29-b494-dceb5f178db5', 'SHELVING / A2 / 3 / B'),
        ('PUTAWAY_IN', 'Restock overage', 'SHELVING / A2 / 3 / B');
    `)

    const migration = await readFile(new URL('../supabase/20261215130000_warehouse_loan_movement_numbers.sql', import.meta.url), 'utf8')
    await db.exec(migration)
    await db.exec(`
      insert into warehouse_storage_movements
        (movement_type, from_location_label, to_location_label) values
        ('LOAN_OUT', 'PALLET / ARK.1', 'Peminjaman 99da0046-ed43-4e29-b494-dceb5f178db5'),
        ('LOAN_RETURN', 'Peminjaman 99da0046-ed43-4e29-b494-dceb5f178db5', 'PALLET / ARK.1'),
        ('LOAN_OUT', 'PALLET / ARK.1', 'Peminjaman 00000000-0000-0000-0000-000000000000');
    `)

    const { rows } = await db.query('select movement_type, from_location_label, to_location_label from warehouse_storage_movements order by id')
    assert.equal(rows[0].to_location_label, 'Peminjaman AL1-10XII26')
    assert.equal(rows[1].from_location_label, 'Peminjaman AL1-10XII26')
    assert.deepEqual(rows[2], {
      movement_type: 'PUTAWAY_IN',
      from_location_label: 'Restock overage',
      to_location_label: 'SHELVING / A2 / 3 / B',
    })
    assert.equal(rows[3].to_location_label, 'Peminjaman AL1-10XII26')
    assert.equal(rows[4].from_location_label, 'Peminjaman AL1-10XII26')
    assert.equal(rows[5].to_location_label, 'Peminjaman 00000000-0000-0000-0000-000000000000')
  } finally {
    await db.close()
  }
})
