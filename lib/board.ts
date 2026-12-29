// Pages that show their records as a board or as a list. No database here.
export const VIEW_COOKIE = 'erpello_view'
export const BOARD_SIZE = 12
// A link that asks for something, such as what is overdue, opens the list; the page by itself opens what was used last, at first the board.
export const asBoard = (query: Record<string, unknown>, kept: string | undefined) => query.as === 'board' || (!Object.values(query).some(Boolean) && kept !== 'list')
