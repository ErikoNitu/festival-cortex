// Pick any number of labels, find them by typing, create one on the spot (as in Linear).
import { Check, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { createLabel, useStore } from '../store'

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function LabelPicker({ selected, onChange, onClose }: { selected: number[]; onChange: (ids: number[]) => void; onClose: () => void }) {
  const labels = useStore((s) => s.labels)
  const [q, setQ] = useState('')
  const shown = useMemo(() => labels.filter((l) => fold(l.name).includes(fold(q.trim()))), [labels, q])
  const exact = labels.some((l) => fold(l.name) === fold(q.trim()))
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  const create = async () => {
    const name = q.trim()
    if (!name) return
    const l = await createLabel(name)
    if (l) {
      onChange([...selected, l.id])
      setQ('')
    }
  }
  return (
    <div className="picker label-picker">
      <input
        className="input"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Caută sau creează o etichetă"
        aria-label="Caută etichete"
        maxLength={40}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (shown.length === 1 && q.trim()) (toggle(shown[0].id), setQ(''))
            else if (!exact) void create()
          }
          if (e.key === 'Escape') (e.stopPropagation(), onClose())
        }}
      />
      <ul role="listbox" aria-multiselectable="true" aria-label="Etichete">
        {shown.map((l) => {
          const on = selected.includes(l.id)
          return (
            <li key={l.id}>
              <button type="button" role="option" aria-selected={on} className={on ? 'on' : undefined} onClick={() => toggle(l.id)}>
                <span className="box">{on && <Check size={14} strokeWidth={2.5} />}</span>
                {l.name}
                <span className="muted">{l.tickets}</span>
              </button>
            </li>
          )
        })}
        {q.trim() && !exact && (
          <li>
            <button type="button" onClick={() => void create()}>
              <Plus size={14} strokeWidth={2} aria-hidden="true" /> Creează eticheta „{q.trim()}”
            </button>
          </li>
        )}
        {!labels.length && !q && <li className="muted empty">Nicio etichetă încă. Scrie un nume ca s-o creezi.</li>}
      </ul>
      <button type="button" className="btn" onClick={onClose}>
        Gata
      </button>
    </div>
  )
}
