import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('LV83 extension shifts only the two shelf columns and the pallet block', async () => {
  const db = new PGlite()
  await db.exec(`
    create table warehouse_map_layouts (warehouse_key text primary key, elements jsonb, updated_by text);
    create table dir_rack_locations (group_code text, location_type text, location_id text, location_code text, sub_location text);
    insert into dir_rack_locations values
      ('ARKLINE','SHELVING','A8','8'), ('ARKLINE','SHELVING','A8','9'),
      ('ARKLINE','SHELVING','A8','10'), ('ARKLINE','SHELVING','A8','11');
  `)
  const shelves = ['A8', 'A9'].flatMap((prefix, column) =>
    Array.from({ length: 7 }, (_, index) => ({
      id: `${prefix}-${7 - index}`, type: 'shelving', code: `${prefix}.${7 - index}`,
      x: 21 + column * 6, y: 2 + index * 2.6, w: 6, h: 2.5,
    }))
  )
  const pallets = [19, 27].flatMap((x) => [23, 28, 33, 38, 43].map((y) => ({
    id: `pallet-${x}-${y}`, type: 'pallet', code: '', x, y, w: 8, h: 5,
  })))
  await db.query('insert into warehouse_map_layouts values ($1,$2::jsonb,null)', [
    'LV83', JSON.stringify([...shelves, ...pallets, { id: 'other', type: 'line', x: 0, y: 0, w: 24, h: 1.2 }]),
  ])
  const migration = await readFile(new URL('../supabase/warehouse_lv83_extend_a8_a9_columns.sql', import.meta.url), 'utf8')
  await db.exec(migration)
  const { rows } = await db.query("select elements from warehouse_map_layouts where warehouse_key = 'LV83'")
  const elements = rows[0].elements
  const byId = (id) => elements.find((element) => element.id === id)
  assert.equal(elements.length, 33)
  assert.equal(byId('A8-7').y, 12.4)
  assert.equal(byId('A8-1').y, 28)
  assert.equal(byId('A9-1').y, 28)
  assert.equal(byId('pallet-19-23').y, 33.4)
  assert.equal(byId('pallet-27-43').y, 53.4)
  assert.equal(byId('shelving-LV83-A8-11').code, 'A8.11')
  assert.equal(byId('shelving-LV83-A8-8').y, 9.8)
  assert.equal(byId('shelving-LV83-A9-11').code, '')
  assert.equal(byId('shelving-LV83-A9-11').plannedCode, 'A9.11')
  assert.equal(byId('other').y, 0)
  await assert.rejects(() => db.exec(migration), /positions changed/)
  await db.exec('rollback')

  await db.exec(`
    insert into dir_rack_locations (group_code,location_type,location_id,location_code,sub_location)
    select 'ARKLINE','SHELVING','A9', number::text, level.name
    from generate_series(8,11) number
    cross join (values ('A'),('B'),('C'),('D'),('E'),('F')) as level(name);
  `)
  const assign = await readFile(new URL('../supabase/warehouse_lv83_assign_a9_8_to_11.sql', import.meta.url), 'utf8')
  await db.exec(assign)
  await db.exec(assign)
  const assigned = (await db.query("select elements from warehouse_map_layouts where warehouse_key = 'LV83'")).rows[0].elements
  for (const number of [8, 9, 10, 11]) {
    const slot = assigned.find((element) => element.id === `shelving-LV83-A9-${number}`)
    assert.equal(slot.code, `A9.${number}`)
    assert.equal(slot.plannedCode, undefined)
    assert.equal(slot.y, 2 + (11 - number) * 2.6)
  }
  assert.equal(assigned.length, 33)
  await db.close()
})
