import { reply, route } from '@/lib/api'
import { confirmOperator, operatorLog, requireOperator } from '@/lib/control/operators'

export const POST = route(async req => {
  const operator = await requireOperator()
  await confirmOperator(operator, String((await req.json() as { answer?: unknown }).answer ?? '').slice(0, 128))
  await operatorLog(operator.id, 'confirmed')
  return reply({ ok: true })
})
