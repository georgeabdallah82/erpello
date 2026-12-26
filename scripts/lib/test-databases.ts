import pg from 'pg'

// For tests only. TEST_DATABASE_URL is a throwaway PostgreSQL server on this machine where databases may be created.
export const server = process.env.TEST_DATABASE_URL || ''
if (!/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(server)) throw new Error('This needs TEST_DATABASE_URL: a throwaway PostgreSQL on this machine')
export const urlOf = (name: string) => { const u = new URL(server); u.pathname = `/${name}`; return u.href }
export async function admin(sql: string, url = server) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try { return (await client.query(sql)).rows } finally { await client.end() }
}
export const stamp = `t${Date.now().toString(36)}${process.pid}`
