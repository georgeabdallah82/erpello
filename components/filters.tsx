'use client'
// A list's search and choices. Choosing from a list shows the answer at once; the button is for what is typed.
export function Filters({ action, children }: { action: string; children: React.ReactNode }) {
  return <form className="row filters" action={action} onChange={e => { if (e.target instanceof HTMLSelectElement) e.currentTarget.requestSubmit() }}>{children}</form>
}
