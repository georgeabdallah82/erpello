import { control } from '@/lib/control/db'

// Limits tries on anything that guards a secret someone could guess: passwords, 2-step codes, one-use links. The count
// is in the control database, so it holds across every Worker instance, and is changed in ONE statement, so two tries at
// once can't both read the old count. If the count can't be read, the try is refused.
export type Limit = { allowed: boolean; remaining: number; retryAfterSeconds: number }
export async function countTry(key: string, max: number, windowMs: number): Promise<Limit> {
  const [row] = await control<{ count: number; left: string }>(`
    INSERT INTO rate_limit AS r (key, count, reset_at) VALUES ($1, 1, now() + $2 * interval '1 millisecond')
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.count + 1 END,
      reset_at = CASE WHEN r.reset_at <= now() THEN EXCLUDED.reset_at ELSE r.reset_at END
    RETURNING count, extract(epoch FROM reset_at - now()) AS left`, [key, windowMs])
  const allowed = row.count <= max
  return { allowed, remaining: Math.max(0, max - row.count), retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(Number(row.left))) }
}
export async function clearTries(key: string) { await control('DELETE FROM rate_limit WHERE key = $1', [key]) }
export async function pruneTries() { await control('DELETE FROM rate_limit WHERE reset_at < now()') }
