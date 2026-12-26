import { getCloudflareContext } from '@opennextjs/cloudflare'

// The object that stands for the request being handled, on Cloudflare Workers; null elsewhere (Node: tests, scripts,
// `next dev`). Anything kept for one request is kept under it, so it can't reach another request.
export const onWorkers = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers'
export function requestContext(): object | null {
  if (!onWorkers) return null
  try { return (getCloudflareContext().ctx as object) || null } catch { return null }
}

// worker.ts runs these once a request has completely finished: response body sent and every waitUntil() task settled.
const REQUEST_END_HOOKS = Symbol.for('erpello.requestEndHooks')
export function onRequestEnd(ctx: object, hook: () => unknown) {
  const hooks: WeakMap<object, Array<() => unknown>> = ((globalThis as any)[REQUEST_END_HOOKS] ??= new WeakMap())
  const list = hooks.get(ctx)
  if (list) list.push(hook)
  else hooks.set(ctx, [hook])
}
