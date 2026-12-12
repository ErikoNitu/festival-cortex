import { useState } from 'react'
import { useParams } from 'react-router'
import { api, PRIORITIES, type Config, type Permission, type Priority } from '../../api'
import { lookup, useCan, useData, useStore } from '../../state/store'
import { Empty, PageTabs } from '../../components/ui'
import { cap } from '../../lib/derive'

const TABS = ['festival', 'kinds', 'rules', 'roles', 'whatsapp', 'procedures', 'personas'] as const
type Tab = (typeof TABS)[number]
const TAB_LABEL: Record<Tab, string> = { festival: 'Festival', kinds: 'Kinds of problem', rules: 'Automatic rules', roles: 'Who can do what', whatsapp: 'WhatsApp', procedures: 'Procedures', personas: 'Personas' }

const PERMISSION_LABEL: Record<Permission, string> = {
  'incident.create': 'Report incidents',
  'incident.edit': 'Correct and close incidents',
  'incident.assign': 'Assign incidents',
  'incident.merge': 'Merge incidents',
  'incident.escalate': 'Escalate incidents',
  'incident.override_ai': 'Override Cortex',
  'task.create': 'Give tasks',
  'task.edit': 'Change tasks',
  'message.send': 'Send WhatsApp messages',
  'insight.decide': 'Accept or dismiss suggestions',
  'org.edit': 'Change the organization',
  'config.edit': 'Change these settings',
  'scope.all_departments': 'Act on every department',
  'work.own': 'Update their own work',
}

export function Settings() {
  const can = useCan()
  const { section } = useParams()
  const tab = (TABS.includes(section as Tab) ? section : 'festival') as Tab
  if (!can('config.edit')) return <div className="page"><Empty title="Only organizers can change settings">Ask an organizer if a rule or category needs to change.</Empty></div>
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">Setup</h1>
          <p className="muted">For this festival only. Cortex uses changes immediately.</p>
        </div>
      </div>
      <PageTabs label="Setup" items={TABS.map((t) => ({ to: t === 'festival' ? '/settings' : `/settings/${t}`, label: TAB_LABEL[t] }))} />
      <div style={{ marginTop: 28 }}>
        {tab === 'festival' && <FestivalTab />}
        {tab === 'kinds' && <KindsTab />}
        {tab === 'rules' && <RulesTab />}
        {tab === 'roles' && <RolesTab />}
        {tab === 'whatsapp' && <WhatsAppTab />}
        {tab === 'procedures' && <ProceduresTab />}
        {tab === 'personas' && <PersonasTab />}
      </div>
    </div>
  )
}

function useSave() {
  const run = useStore((s) => s.run)
  return (patch: Partial<Config>, msg = 'Saved') => run(() => api.config.update(patch), msg)
}

function FestivalTab() {
  const d = useData()
  const f = d.festival
  return (
    <>
      <dl className="facts">
        <dt>Festival</dt><dd>{f.name} {f.edition}, {f.venue}</dd>
        <dt>Dates</dt><dd className="num">{new Date(f.startsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} to {new Date(f.endsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}</dd>
        <dt>Time zone</dt><dd>{f.timezone}</dd>
        <dt>On site</dt><dd className="num">{f.attendance.toLocaleString('en')} people</dd>
      </dl>
      <section className="section">
        <h2 className="h2">Zones and places</h2>
        <div className="rows">
          {d.zones.map((z) => (
            <div key={z.id} className="row" style={{ gridTemplateColumns: 'minmax(0,1fr)', cursor: 'default' }}>
              <span>
                <span className="t" style={{ fontSize: 16 }}>{z.name}</span>
                <span className="c">{d.points.filter((p) => p.zoneId === z.id).map((p) => p.name).join(', ') || 'No marked places'}</span>
              </span>
            </div>
          ))}
        </div>
        <p className="small muted">A new site plan is loaded through the import API, not drawn here.</p>
      </section>
    </>
  )
}

function KindsTab() {
  const d = useData()
  const save = useSave()
  const [cats, setCats] = useState(d.config.categories)
  const [sla, setSla] = useState(d.config.slaMinutes)
  const dirty = JSON.stringify(cats) !== JSON.stringify(d.config.categories) || JSON.stringify(sla) !== JSON.stringify(d.config.slaMinutes)
  return (
    <>
      <p className="muted" style={{ marginTop: 0, maxWidth: 640 }}>Each kind of problem goes to one team, with a starting urgency. Cortex picks the kind from the WhatsApp message.</p>
      <div className="rows">
        {cats.map((c, k) => (
          <div key={c.id} className="row" style={{ gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr) 160px', cursor: 'default' }}>
            <input className="input" value={c.name} onChange={(e) => setCats(cats.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)))} aria-label="Name" />
            <select className="select" value={c.departmentId} onChange={(e) => setCats(cats.map((x, j) => (j === k ? { ...x, departmentId: e.target.value } : x)))} aria-label={`${c.name} goes to`}>
              {d.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <select className="select" value={c.defaultPriority} onChange={(e) => setCats(cats.map((x, j) => (j === k ? { ...x, defaultPriority: e.target.value as Priority } : x)))} aria-label={`${c.name} urgency`}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{cap(p)}</option>)}
            </select>
          </div>
        ))}
      </div>
      <button className="textbtn" style={{ marginTop: 12 }} onClick={() => setCats([...cats, { id: `c-${Date.now().toString(36)}`, name: 'New kind', departmentId: d.departments[0].id, defaultPriority: 'medium' }])}>Add a kind</button>

      <section className="section">
        <h2 className="h2">How fast, in minutes</h2>
        <div className="rows" style={{ maxWidth: 560 }}>
          {PRIORITIES.map((p) => (
            <div key={p} className="row" style={{ gridTemplateColumns: '100px 1fr 1fr', cursor: 'default' }}>
              <span style={{ fontWeight: 600 }}>{cap(p)}</span>
              <label className="field"><span>Confirm within</span><input className="input num" type="number" min={1} value={sla[p].ack} onChange={(e) => setSla({ ...sla, [p]: { ...sla[p], ack: Number(e.target.value) } })} /></label>
              <label className="field"><span>Fix within</span><input className="input num" type="number" min={1} value={sla[p].resolve} onChange={(e) => setSla({ ...sla, [p]: { ...sla[p], resolve: Number(e.target.value) } })} /></label>
            </div>
          ))}
        </div>
      </section>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginTop: 28 }}>
        <button className="btn primary" disabled={!dirty} onClick={() => save({ categories: cats, slaMinutes: sla }, 'Saved')}>Save changes</button>
        {dirty && <button className="textbtn" onClick={() => { setCats(d.config.categories); setSla(d.config.slaMinutes) }}>Discard</button>}
      </div>
    </>
  )
}

function RulesTab() {
  const d = useData()
  const save = useSave()
  const rules = d.config.escalationRules
  return (
    <>
      <p className="muted" style={{ marginTop: 0, maxWidth: 640 }}>Cortex follows these on its own. Every time it does, the incident history says so, and anyone allowed can override it.</p>
      <div className="rows">
        {rules.map((r) => (
          <label key={r.id} className="row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', cursor: 'pointer', opacity: r.enabled ? 1 : 0.6 }}>
            <span>
              <span className="t">{r.name}</span>
              <span className="c">When {r.when.charAt(0).toLowerCase() + r.when.slice(1)}: {r.then.charAt(0).toLowerCase() + r.then.slice(1)}.</span>
            </span>
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
              <input type="checkbox" checked={r.enabled} onChange={(e) => save({ escalationRules: rules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)) }, `${r.name}: ${e.target.checked ? 'on' : 'off'}`)} />
              {r.enabled ? 'On' : 'Off'}
            </span>
          </label>
        ))}
      </div>
    </>
  )
}

function RolesTab() {
  const d = useData()
  const save = useSave()
  const roles = d.config.roles.filter((r) => r.role !== 'employee' && r.role !== 'volunteer')
  const perms = Object.keys(PERMISSION_LABEL) as Permission[]
  return (
    <>
      <p className="muted" style={{ marginTop: 0, maxWidth: 640 }}>Employees and volunteers only use WhatsApp. The server checks these on every action, not just the screen.</p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', minWidth: 560 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: '8px 12px 8px 0', fontWeight: 600 }}><span className="sr-only">Permission</span></th>
              {roles.map((r) => <th key={r.role} style={{ padding: 8, fontWeight: 600 }}>{r.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {perms.map((p) => (
              <tr key={p} style={{ borderTop: '1px solid var(--rule)' }}>
                <td style={{ padding: '10px 12px 10px 0' }}>{PERMISSION_LABEL[p]}</td>
                {roles.map((r) => (
                  <td key={r.role} style={{ textAlign: 'center', padding: 8 }}>
                    <input
                      type="checkbox"
                      style={{ width: 18, height: 18 }}
                      checked={r.permissions.includes(p)}
                      disabled={r.role === 'organizer' && (p === 'config.edit' || p === 'scope.all_departments')}
                      aria-label={`${r.label}: ${PERMISSION_LABEL[p]}`}
                      onChange={(e) => save({ roles: d.config.roles.map((x) => (x.role === r.role ? { ...x, permissions: e.target.checked ? [...x.permissions, p] : x.permissions.filter((y) => y !== p) } : x)) }, 'Updated')}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function WhatsAppTab() {
  const d = useData()
  const save = useSave()
  const w = d.config.whatsapp
  const [draft, setDraft] = useState(w)
  const dirty = JSON.stringify(draft) !== JSON.stringify(w)
  return (
    <div style={{ maxWidth: 640 }}>
      <p style={{ marginTop: 0 }}><strong>{w.connected ? 'Connected.' : 'Not connected.'}</strong> <span className="muted">Staff write to {w.businessNumber}, “{w.displayName}”.</span></p>
      <div className="form-grid">
        <label className="field"><span>Business number</span><input className="input num" value={draft.businessNumber} onChange={(e) => setDraft({ ...draft, businessNumber: e.target.value })} /></label>
        <label className="field"><span>Name people see</span><input className="input" value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} /></label>
        <label className="field full"><span>Webhook address</span><input className="input" value={draft.webhookUrl} onChange={(e) => setDraft({ ...draft, webhookUrl: e.target.value })} /></label>
        <label className="field full"><span>Languages</span><input className="input" value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })} /></label>
        <label className="full" style={{ display: 'flex', gap: 10, alignItems: 'center' }}><input type="checkbox" checked={draft.voiceTranscription} onChange={(e) => setDraft({ ...draft, voiceTranscription: e.target.checked })} /> Turn voice notes into text</label>
        <label className="full" style={{ display: 'flex', gap: 10, alignItems: 'center' }}><input type="checkbox" checked={draft.imageAnalysis} onChange={(e) => setDraft({ ...draft, imageAnalysis: e.target.checked })} /> Read photos</label>
      </div>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginTop: 24 }}>
        <button className="btn primary" disabled={!dirty} onClick={() => save({ whatsapp: draft }, 'Saved')}>Save changes</button>
        {dirty && <button className="textbtn" onClick={() => setDraft(w)}>Discard</button>}
      </div>
    </div>
  )
}

function ProceduresTab() {
  const d = useData()
  const save = useSave()
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const docs = d.config.knowledge
  return (
    <>
      <p className="muted" style={{ marginTop: 0, maxWidth: 640 }}>Cortex quotes these when it suggests what to do, and uses them to answer staff questions on WhatsApp.</p>
      <div className="rows">
        {docs.map((k) => (
          <div key={k.id} className="row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', cursor: 'default' }}>
            <span>
              <span className="t" style={{ fontSize: 16 }}>{k.title}</span>
              <span className="c">{k.summary}</span>
              <span className="small muted">{k.departmentId ? lookup.dept(d, k.departmentId)?.name : 'Everyone'}</span>
            </span>
            <button className="textbtn small" onClick={() => save({ knowledge: docs.filter((x) => x.id !== k.id) }, 'Removed')}>Remove</button>
          </div>
        ))}
      </div>
      <form className="section" style={{ display: 'grid', gap: 14, maxWidth: 640 }} onSubmit={(e) => {
        e.preventDefault()
        if (!title.trim()) return
        save({ knowledge: [...docs, { id: `k-${Date.now().toString(36)}`, title, summary, updatedAt: Date.now() }] }, 'Added. Cortex will use it.')
        setTitle('')
        setSummary('')
      }}>
        <h2 className="h2">Add a procedure</h2>
        <label className="field"><span>Title</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Merch tent closing times" /></label>
        <label className="field"><span>What to do</span><textarea className="textarea" value={summary} onChange={(e) => setSummary(e.target.value)} rows={4} /></label>
        <button className="btn primary" disabled={!title.trim()} style={{ justifySelf: 'start' }}>Add procedure</button>
      </form>
    </>
  )
}

/** Personas for the festival app's concierge (feature list §17). */
function PersonasTab() {
  const d = useData()
  const run = useStore((s) => s.run)
  const list = d.config.personas ?? []
  const set = (id: string, enabled: boolean) =>
    run(() => api.config.update({ personas: list.map((p) => (p.id === id ? { ...p, enabled } : p)) }), enabled ? 'Persona on' : 'Persona off')
  return (
    <section>
      <p className="muted" style={{ maxWidth: 640 }}>
        Voices fans can choose in the festival app. A persona changes the wording only: facts, sources and actions stay the same, it always says it is an AI, and safety or official messages always come in the neutral official voice.
      </p>
      <div className="rows" role="list" style={{ marginTop: 14, maxWidth: 720 }}>
        {list.map((p) => (
          <label key={p.id} role="listitem" className="row" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', cursor: p.authorised ? 'pointer' : 'default' }}>
            <span style={{ minWidth: 0 }}>
              <span className="t">{p.name}</span>
              <span className="c">
                {p.note}
                {!p.authorised && <> · <span className="on-paper-needs">needs written permission before it can be used</span></>}
              </span>
            </span>
            <input type="checkbox" style={{ width: 22, height: 22 }} checked={p.enabled} disabled={!p.authorised} onChange={(e) => set(p.id, e.target.checked)} aria-label={`${p.name} on`} />
          </label>
        ))}
      </div>
    </section>
  )
}
