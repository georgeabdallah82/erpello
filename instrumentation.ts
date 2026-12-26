// Every error a page or route did not handle, in the server log with the page it happened on. Next's own log line can be
// missing on Workers. Only the path is written, without its query: nothing a person typed.
export function onRequestError(error: unknown, request: { path: string; method: string }, context: { routePath: string }) {
  const e = error as Error & { code?: string; digest?: string }
  console.error('[page]', request.method, context.routePath, e?.digest ?? '', e?.name ?? '', e?.code ?? '', String(e?.message ?? error).slice(0, 500), String(e?.stack ?? '').split('\n').slice(1, 6).join(' | '))
}
