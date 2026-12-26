'use client'
import { useEffect, useId, useRef } from 'react'

// The browser's own <dialog>: it keeps the keyboard inside, closes on Escape and returns focus.
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close() }, [])
  return <dialog ref={ref} aria-labelledby={id} onCancel={e => { e.preventDefault(); onClose() }}><div className="stack"><h2 id={id}>{title}</h2>{children}</div></dialog>
}
