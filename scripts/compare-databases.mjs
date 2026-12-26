// Proves two PostgreSQL databases hold the same tables, columns, checks, keys, indexes, triggers, functions, enums and
// starting rows. Used before any migrations are squashed (CLAUDE.md, rule 3).
//   node scripts/compare-databases.mjs <database A> <database B>
import pg from 'pg'

const PARTS = {
  columns: `select table_name||'.'||column_name k, concat_ws('|', ordinal_position - (select count(*) from pg_attribute a where a.attrelid = format('%I', table_name)::regclass and a.attisdropped and a.attnum < ordinal_position), data_type, udt_name, is_nullable, column_default, is_generated, character_maximum_length, numeric_precision, numeric_scale, datetime_precision) v from information_schema.columns where table_schema='public'`,
  constraints: `select conrelid::regclass::text||'.'||conname k, contype::text||'|'||convalidated||'|'||pg_get_constraintdef(oid) v from pg_constraint where connamespace='public'::regnamespace and conrelid<>0`,
  indexes: `select tablename||'.'||indexname k, indexdef v from pg_indexes where schemaname='public'`,
  triggers: `select tgrelid::regclass::text||'.'||tgname k, tgenabled::text||'|'||pg_get_triggerdef(oid) v from pg_trigger where not tgisinternal`,
  functions: `select p.oid::regprocedure::text k, pg_get_functiondef(p.oid) v from pg_proc p where pronamespace='public'::regnamespace and prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')`,
  enums: `select t.typname k, string_agg(e.enumlabel, ',' order by e.enumsortorder) v from pg_type t join pg_enum e on e.enumtypid=t.oid group by 1`,
  sequences: `select sequencename k, concat_ws('|', data_type, start_value, min_value, max_value, increment_by, cycle) v from pg_sequences where schemaname='public'`,
  views: `select viewname k, definition v from pg_views where schemaname='public'`,
}

async function snapshot(url) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const out = {}
    for (const [part, sql] of Object.entries(PARTS)) out[part] = new Map((await client.query(sql)).rows.filter(r => !r.k.includes('_prisma_migrations')).map(r => [r.k, r.v]))
    // Starting rows, without the moment they were written.
    out.rows = new Map()
    const tables = (await client.query(`select tablename t from pg_tables where schemaname='public' and tablename<>'_prisma_migrations'`)).rows
    for (const { t } of tables) {
      const { rows } = await client.query(`select to_jsonb(x) - 'createdAt' - 'updatedAt' as r from "${t}" x`)
      out.rows.set(t, rows.map(r => JSON.stringify(r.r, Object.keys(r.r).sort())).sort().join('\n'))
    }
    return out
  } finally { await client.end() }
}

const [a, b] = process.argv.slice(2)
if (!a || !b) { console.error('Usage: node scripts/compare-databases.mjs <database A> <database B>'); process.exit(2) }
const [left, right] = await Promise.all([snapshot(a), snapshot(b)])
let differences = 0
for (const part of Object.keys(left)) {
  let bad = 0
  for (const key of new Set([...left[part].keys(), ...right[part].keys()])) {
    const [l, r] = [left[part].get(key), right[part].get(key)]
    if (l === r) continue
    bad++
    console.log(`DIFFERENT ${part}: ${key}\n  A: ${l ?? '(missing)'}\n  B: ${r ?? '(missing)'}`)
  }
  differences += bad
  console.log(`${bad ? 'FAIL' : 'ok  '} ${part}: ${left[part].size} in A, ${right[part].size} in B, ${bad} different`)
}
process.exit(differences ? 1 : 0)
