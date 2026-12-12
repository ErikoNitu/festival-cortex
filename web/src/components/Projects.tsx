// Projects: a body of work across queues (Scena principală, Camping), with progress and a target date.
import { useState } from 'react'
import type { Project, ProjectStatus } from '../api'
import { dueLabel, plural, PROJECT_STATUS_LABEL } from '../lib'
import { closePanel, setFilters } from '../route'
import { changeProject, createProject, deleteProject, useStore } from '../store'
import { Panel } from './Panel'

const ORDER: ProjectStatus[] = ['planned', 'active', 'done']

export function Projects() {
  const projects = useStore((s) => s.projects)
  const [name, setName] = useState('')
  const [target, setTarget] = useState('')
  return (
    <Panel label="Proiecte" wide>
      <div className="sheet team">
        <h2 className="panel-title">Proiecte</h2>
        <p className="lead">Un proiect strânge tichete din orice coadă, ca să vezi cât mai e până e gata.</p>
        <form
          className="add"
          onSubmit={async (e) => {
            e.preventDefault()
            if (name.trim() && (await createProject({ name: name.trim(), target_date: target || null }))) (setName(''), setTarget(''))
          }}
        >
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Numele proiectului, ex. Scena principală" maxLength={80} aria-label="Numele proiectului nou" />
          <input className="input date-input" type="date" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Termenul proiectului (opțional)" title="Termen (opțional)" />
          <button className="btn primary" disabled={!name.trim()}>
            Creează
          </button>
        </form>
        {!projects.length && <p className="panel-note">Niciun proiect încă.</p>}
        <ul className="projects">
          {projects.map((p) => (
            <ProjectRow key={p.id} p={p} />
          ))}
        </ul>
      </div>
    </Panel>
  )
}

function ProjectRow({ p }: { p: Project }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(p.name)
  const total = p.total_tickets
  const pct = total ? Math.round((p.done_tickets / total) * 100) : 0
  const save = async () => {
    setEditing(false)
    if (v.trim() && v.trim() !== p.name) {
      if (!(await changeProject(p.id, { name: v.trim() }))) setV(p.name)
    } else setV(p.name)
  }
  return (
    <li className={`project${p.status === 'done' ? ' finished' : ''}`}>
      <div className="project-head">
        {editing ? (
          <input className="input" autoFocus value={v} maxLength={80} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === 'Enter' ? void save() : e.key === 'Escape' && (e.stopPropagation(), setV(p.name), setEditing(false)))} aria-label="Numele nou" />
        ) : (
          <button className="name-btn project-name" onClick={() => setEditing(true)} title="Redenumește">
            {p.name}
          </button>
        )}
        <div className="seg small" role="radiogroup" aria-label={`Starea proiectului ${p.name}`}>
          {ORDER.map((s) => (
            <button key={s} role="radio" aria-checked={p.status === s} onClick={() => p.status !== s && void changeProject(p.id, { status: s })}>
              {PROJECT_STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      <div className="progress" role="img" aria-label={`${p.done_tickets} din ${total} tichete gata`}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="project-meta">
        <span className="num">
          {p.done_tickets}/{total} gata · {plural(p.open_tickets, 'deschis', 'deschise')}
        </span>
        <label className="project-date">
          <span>Termen</span>
          <input className="input date-input" type="date" value={p.target_date ?? ''} onChange={(e) => void changeProject(p.id, { target_date: e.target.value || null })} />
          {p.target_date && <span className="muted">{dueLabel(p.target_date)}</span>}
        </label>
        <button
          className="textbtn"
          onClick={() => {
            setFilters({ proiect: String(p.id), v: 'toate', coada: '' })
            closePanel()
          }}
        >
          Vezi tichetele
        </button>
        <button
          className="textbtn quiet"
          onClick={() => {
            if (confirm(`Șterg proiectul „${p.name}”? Tichetele rămân, doar nu mai țin de un proiect.`)) void deleteProject(p.id)
          }}
        >
          Șterge
        </button>
      </div>
    </li>
  )
}
