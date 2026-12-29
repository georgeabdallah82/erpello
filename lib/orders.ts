// Quotes, orders and deliveries: the words both the server and the screens need. No database here.
export type OrderKind = 'QUOTE' | 'ORDER'
// What a person sees, worked out from the status, the deliveries and the days.
export const QUOTE_STATES = ['OPEN', 'EXPIRED', 'ACCEPTED', 'DECLINED', 'CANCELLED'] as const
export const ORDER_STATES = ['DRAFT', 'OPEN', 'PART', 'OUT', 'DONE', 'CLOSED', 'CANCELLED'] as const
export type QuoteState = typeof QUOTE_STATES[number]
export type OrderState = typeof ORDER_STATES[number]
export const QUOTE_VIEWS = ['open', 'expired', 'accepted', 'lost', 'all'] as const
export const ORDER_VIEWS = ['open', 'late', 'waiting', 'draft', 'done', 'cancelled', 'all'] as const
// The boards' columns. An open order is in one of three: goods are missing, all is set aside, or some of it is on its way.
export const QUOTE_COLUMNS = ['open', 'expired', 'accepted', 'lost'] as const
export const ORDER_COLUMNS = ['draft', 'waiting', 'ready', 'out', 'done'] as const
export type QuoteView = typeof QUOTE_VIEWS[number]
export type OrderView = typeof ORDER_VIEWS[number] | typeof ORDER_COLUMNS[number]
export const QUOTE_PILL: Record<QuoteState, string> = { OPEN: 'pill pill-wait', EXPIRED: 'pill pill-bad', ACCEPTED: 'pill pill-ok', DECLINED: 'pill', CANCELLED: 'pill' }
export const ORDER_PILL: Record<OrderState, string> = { DRAFT: 'pill', OPEN: 'pill pill-wait', PART: 'pill pill-wait', OUT: 'pill pill-wait', DONE: 'pill pill-ok', CLOSED: 'pill', CANCELLED: 'pill' }
export const DELIVERY_VIEWS = ['out', 'delivered', 'back', 'all'] as const
export type DeliveryView = typeof DELIVERY_VIEWS[number]
export const DELIVERY_STATUSES = ['OUT', 'DELIVERED', 'BACK', 'VOID'] as const
export type DeliveryStatus = typeof DELIVERY_STATUSES[number]
export const DELIVERY_PILL: Record<DeliveryStatus, string> = { OUT: 'pill pill-wait', DELIVERED: 'pill pill-ok', BACK: 'pill pill-bad', VOID: 'pill' }
export const QUOTE_DAYS = 14
