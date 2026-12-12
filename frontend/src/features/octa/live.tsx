// Live: incidents first (the urgent rows), then zones, then people. The incident sheet is where the
// one live action happens: Trimite to the closest right person, then see them accept.
import { ArrowLeft, Phone, Plus, Search, Ticket } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { TICKETS_URL, twin, type Candidate, type Envelope } from './api'
import type { Layer } from './layers'
import { setRoute, type OctaRoute } from './route'
import { dispatch, loadPeople, report, reopen, resolve, useOcta, type Incident } from './store'
import { fold, listed, type World } from './world'
import { ago, CATEGORY, clock, Row, Section, SEVERITY_WORD, Sev, Tabs, ZoneRows } from './ui'

export const isOpen = (i: Incident) => (i.updated?.payload as { status?: string } | undefined)?.status !== 'resolved'

export function LiveBoard({ world, route, hovered, onHover, layer }: { world: World; route: OctaRoute; hovered?: string; onHover: (id: string | null) => void; layer: Layer }) {
  const incidents = useOcta((s) => s.incidents)
  const zonesLive = useOcta((s) => s.zonesLive)
  const open = useMemo(
    () =>
      Object.values(incidents)
        .filter(isOpen)
        .sort((a, b) => sev(b) - sev(a) || Date.parse(b.reported.time) - Date.parse(a.reported.time)),
    [incidents],
  )
  const selInc = route.sel.startsWith('incident:') ? incidents[route.sel] : undefined
  const tab = route.tab || 'incidente'
  if (selInc) return <IncidentSheet inc={selInc} world={world} />
  return (
    <>
      <Tabs
        value={tab}
        onChange={(t) => setRoute({ tab: t === 'incidente' ? '' : t })}
        items={[
          ['incidente', 'Incidente', open.length],
          ['zone', 'Zone'],
          ['oameni', 'Oameni'],
        ]}
      />
      {tab === 'incidente' && <IncidentList open={open} world={world} hovered={hovered} onHover={onHover} sel={route.sel} />}
      {tab === 'zone' && <ZoneRows world={world} envs={zonesLive} layer={layer} sel={route.sel} hovered={hovered} onHover={onHover} />}
      {tab === 'oameni' && <PeopleList world={world} sel={route.sel} hovered={hovered} onHover={onHover} />}
    </>
  )
}

const sev = (i: Incident) => Number((i.reported.payload as { severity?: number }).severity ?? 3)

function IncidentList({ open, world, hovered, onHover, sel }: { open: Incident[]; world: World; hovered?: string; onHover: (id: string | null) => void; sel: string }) {
  const [reporting, setReporting] = useState(false)
  const now = useNow()
  return (
    <div className="oscroll">
      <div className="orow-actions">
        <button className="btn" onClick={() => setReporting((r) => !r)} aria-expanded={reporting}>
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" /> Raportează un incident
        </button>
      </div>
      {reporting && <ReportForm world={world} onDone={() => setReporting(false)} />}
      {open.length === 0 && (
        <div className="oempty">
          <b>Niciun incident deschis</b>
          <p>Ce raportează oamenii pe WhatsApp apare aici în câteva secunde, cu locul lui pe hartă.</p>
        </div>
      )}
      <ul className="olist">
        {open.map((i) => {
          const p = i.reported.payload as {
            description?: string
            zone?: string
            category?: string
            severity?: number
          }
          return (
            <Row
              key={i.id}
              id={i.id}
              sel={sel === i.id}
              hov={hovered === i.id}
              onHover={onHover}
              onOpen={() => setRoute({ sel: i.id }, true)}
              urgent={p.severity === 5}
              lead={<Sev n={p.severity ?? 3} />}
              title={p.description || CATEGORY[p.category ?? ''] || 'Incident'}
              meta={
                <>
                  <span>{world.zoneById[p.zone ?? '']?.name ?? 'loc necunoscut'}</span>
                  <span>{CATEGORY[p.category ?? ''] ?? p.category}</span>
                </>
              }
              side={<Status inc={i} />}
              end={<span className="num">{ago(i.reported.time, now)}</span>}
            />
          )
        })}
      </ul>
    </div>
  )
}

function Status({ inc }: { inc: Incident }) {
  const people = useOcta((s) => s.people)
  if (!inc.assignee) return <span className="nobody">Nimeni</span>
  const who = people[inc.assignee]?.name ?? inc.assignee.replace('staff:', '')
  if (inc.ack) return <span className="ack">{inc.ack.accepted ? inc.ack.eta != null ? `${who} vine · ~${inc.ack.eta} min` : `${who} a acceptat` : `${who} a refuzat`}</span>
  return <span className="muted">{who} · așteaptă</span>
}

function IncidentSheet({ inc, world }: { inc: Incident; world: World }) {
  const p = inc.reported.payload as {
    description?: string
    zone?: string
    category?: string
    severity?: number
    reporter?: string
    evidence?: string[]
    ticket_id?: number
  }
  const people = useOcta((s) => s.people)
  const messages = useOcta((s) => s.messages)
  const [cands, setCands] = useState<Candidate[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [evidence, setEvidence] = useState<Envelope[]>([])
  const resolved = !isOpen(inc)
  const zone = world.zoneById[p.zone ?? '']
  useEffect(() => {
    void loadPeople()
    setCands(null)
    twin
      .candidates(inc.id)
      .then((r) => setCands(r.candidates))
      .catch((e) => setErr(String(e.message ?? e)))
  }, [inc.id, inc.assignee])
  // The WhatsApp messages behind the incident (evidence ids), from the reporter's message history.
  useEffect(() => {
    const ids = new Set(p.evidence ?? [])
    const known = [...ids].map((id) => messages[id]).filter(Boolean)
    if (known.length === ids.size) return setEvidence(known)
    if (!p.reporter?.startsWith('staff:')) return setEvidence(known)
    twin
      .series(p.reporter, 'message.received')
      .then((r) => setEvidence(r.points.filter((m) => ids.has(String((m.payload as { message_id?: string }).message_id)))))
      .catch(() => setEvidence(known))
  }, [inc.id, p.evidence, p.reporter, messages])

  return (
    <div className="osheet">
      <button className="textbtn back" onClick={() => setRoute({ sel: '' })}>
        <ArrowLeft size={16} aria-hidden="true" /> Incidente
      </button>
      <div className="osheet-head">
        <Sev n={p.severity ?? 3} big />
        <div>
          <h2>{CATEGORY[p.category ?? ''] ?? 'Incident'}</h2>
          <p className="muted">
            {zone?.name ?? 'loc necunoscut'} · {SEVERITY_WORD[p.severity ?? 3]} · {clock(inc.reported.time)}
          </p>
        </div>
      </div>
      <p className="odesc">{p.description}</p>
      {p.ticket_id != null && (
        <p className="oticket">
          <a className="btn ghost" href={`${TICKETS_URL}#t${p.ticket_id}`} target="_blank" rel="noreferrer">
            <Ticket size={16} strokeWidth={1.75} aria-hidden="true" /> Deschide tichetul #{p.ticket_id} ↗
          </a>
        </p>
      )}
      {(inc.assignee || resolved) && (
        <Section title="Stare">
          <div className="ostate">
            <Status inc={inc} />
            {resolved ? (
              <button className="btn" onClick={() => void reopen(inc)}>
                Redeschide
              </button>
            ) : (
              inc.assignee && (
                <button className="btn" onClick={() => void resolve(inc)}>
                  Rezolvat
                </button>
              )
            )}
          </div>
        </Section>
      )}

      {!resolved && (
        <Section title={inc.assignee ? 'Trimite pe altcineva' : 'Cine e aproape'}>
          {err && <p className="muted">Dispeceratul nu răspunde acum ({err}).</p>}
          {!cands && !err && <p className="muted">Caut cine e liber și aproape…</p>}
          {cands?.length === 0 && <p className="muted">Nimeni liber cu rolul potrivit în acest moment. Încearcă peste câteva minute sau scrie în grup.</p>}
          <ul className="olist">
            {cands?.map((c, k) => (
              <li key={c.id} className="cand">
                <span className="cand-who">
                  <b>{c.name}</b>
                  <small>
                    {c.role} · {c.distance_m != null ? `${c.distance_m} m` : 'distanță necunoscută'}
                    {c.eta_min != null ? ` · ~${Math.max(1, Math.round(c.eta_min))} min` : ''}
                    {c.load ? ` · ${c.load} sarcini` : ''}
                  </small>
                </span>
                <span className="cand-act">
                  {people[c.id]?.phone && (
                    <a className="icon-btn" href={`tel:${people[c.id]?.phone}`} aria-label={`Sună-l pe ${c.name}`}>
                      <Phone size={16} strokeWidth={1.75} />
                    </a>
                  )}
                  <button
                    className={`btn${k === 0 && !inc.assignee ? ' primary' : ''}`}
                    disabled={busy !== null || inc.assignee === c.id}
                    aria-busy={busy === c.id}
                    onClick={async () => {
                      setBusy(c.id)
                      await dispatch(inc, c)
                      setBusy(null)
                    }}
                  >
                    {inc.assignee === c.id ? 'Trimis' : 'Trimite'}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {evidence.length > 0 && (
        <Section title="Ce a venit pe WhatsApp">
          {evidence.map((m) => {
            const mp = m.payload as {
              text?: string
              transcript?: string
              media?: { kind?: string }[]
            }
            const voice = mp.media?.some((x) => x.kind === 'audio')
            return (
              <blockquote key={m.id} className="omsg">
                {voice && <span className="tag">vocal</span>} „{mp.transcript || mp.text}”
                <cite>
                  {people[m.entity]?.name ?? m.entity.replace('staff:', '')} · {clock(m.time)}
                </cite>
              </blockquote>
            )
          })}
        </Section>
      )}
    </div>
  )
}

function ReportForm({ world, onDone }: { world: World; onDone: () => void }) {
  const zones = useMemo(() => world.zones.filter(listed).sort((a, b) => a.name.localeCompare(b.name, 'ro')), [world])
  const [zone, setZone] = useState('')
  const [category, setCategory] = useState('medical')
  const [severity, setSeverity] = useState(3)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="oform"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!zone || !description.trim()) return
        setBusy(true)
        if (
          await report({
            zone,
            category,
            severity,
            description: description.trim(),
          })
        )
          onDone()
        setBusy(false)
      }}
    >
      <label className="field">
        <span className="label">Ce s-a întâmplat</span>
        <input
          className="input"
          autoFocus
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="ex. cineva a leșinat lângă bariera din stânga"
        />
      </label>
      <div className="form-2">
        <label className="field">
          <span className="label">Unde</span>
          <select className="input select-input" required value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="">Alege zona</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Ce fel</span>
          <select className="input select-input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {Object.entries(CATEGORY).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field">
        <span className="label" id="sev-l">
          Cât de grav
        </span>
        <div className="seg" role="radiogroup" aria-labelledby="sev-l">
          {[1, 2, 3, 4, 5].map((n) => (
            <button type="button" key={n} role="radio" aria-checked={severity === n} onClick={() => setSeverity(n)}>
              {n}
            </button>
          ))}
        </div>
        <p className="hint">{SEVERITY_WORD[severity]}</p>
      </div>
      <div className="form-act">
        <button className="btn primary" disabled={busy || !zone || !description.trim()} aria-busy={busy}>
          Raportează
        </button>
        <button type="button" className="btn" onClick={onDone}>
          Renunț
        </button>
      </div>
    </form>
  )
}

function PeopleList({ world, sel, hovered, onHover }: { world: World; sel: string; hovered?: string; onHover: (id: string | null) => void }) {
  const status = useOcta((s) => s.staffStatus)
  const people = useOcta((s) => s.people)
  const [q, setQ] = useState('')
  const [onlyFree, setOnlyFree] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => void loadPeople(), [])
  const rows = useMemo(() => {
    const list = Object.entries(status).map(([id, e]) => ({
      id,
      e,
      p: people[id],
    }))
    return list
      .filter(({ e }) => !onlyFree || (e.payload as { available?: boolean }).available)
      .filter(({ id, p }) => !q.trim() || fold(`${p?.name ?? id} ${p?.role ?? ''}`).includes(fold(q.trim())))
      .sort((a, b) => (a.p?.name ?? a.id).localeCompare(b.p?.name ?? b.id, 'ro'))
  }, [status, people, q, onlyFree])
  const free = Object.values(status).filter((e) => (e.payload as { available?: boolean }).available).length
  return (
    <div className="oscroll">
      <div className="osearch-row">
        <label className="search">
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Caută: nume, rol" aria-label="Caută oameni" />
        </label>
        <button className={`chip${onlyFree ? ' on' : ''}`} aria-pressed={onlyFree} onClick={() => setOnlyFree((v) => !v)}>
          Doar liberi · {free}
        </button>
      </div>
      <ul className="olist">
        {rows.slice(0, 200).map(({ id, e, p }) => {
          const st = e.payload as {
            available?: boolean
            zone?: string
            note?: string
          }
          return (
            <Row
              key={id}
              id={id}
              sel={sel === id}
              hov={hovered === id}
              onHover={onHover}
              onOpen={() => setRoute({ sel: id })}
              lead={<span className={`dot${st.available ? ' on' : ''}`} aria-label={st.available ? 'liber' : 'ocupat'} />}
              title={p?.name ?? id.replace('staff:', '')}
              meta={<span>{p?.role}</span>}
              side={<span className="muted">{world.zoneById[st.zone ?? p?.homeZone ?? '']?.name ?? ''}</span>}
              end={<span className="muted">{st.available ? 'liber' : 'ocupat'}</span>}
            />
          )
        })}
      </ul>
      {rows.length > 200 && <p className="muted pad">Arăt 200 din {rows.length}. Scrie un nume ca să-l găsești.</p>}
    </div>
  )
}

function useNow(every = 30_000) {
  const [n, setN] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setN(Date.now()), every)
    return () => clearInterval(t)
  }, [every])
  return n
}
