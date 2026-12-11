import { useMemo, useState, type ReactNode } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { api, type Person, type Role, type Team } from '../../api'
import { lookup, useCan, useData, useScopeDepartments, useStore } from '../../state/store'
import { Dialog, Empty, PageTabs } from '../../components/ui'
import { Shifts } from './Shifts'
import { cap, deptLoads, personLoad, useNow } from '../../lib/derive'

export function People() {
  const d = useData()
  const can = useCan()
  const scope = useScopeDepartments()
  const now = useNow()
  const [sp, setSp] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const q = sp.get('q') ?? ''
  const needle = q.trim().toLowerCase()
  const match = (p: Person) => !needle || [p.name, p.title, p.whatsapp, ...p.skills].join(' ').toLowerCase().includes(needle)
  const loads = deptLoads(d, now)
  const depts = d.departments.filter((x) => !scope || scope.includes(x.id))
  const onShift = d.people.filter((p) => p.availability === 'on_shift' && (!scope || scope.includes(p.departmentId))).length
  const view: 'org' | 'shifts' = useLocation().pathname.endsWith('/shifts') ? 'shifts' : 'org'

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 className="h1">People</h1>
          <p className="muted">{onShift} on shift. Cortex hands out work along these lines: the kind of problem picks the team, then whoever is on shift nearby with the least on their plate.</p>
        </div>
        {can('org.edit') && <button className="btn" onClick={() => setAdding(true)}>Add someone</button>}
      </div>
      <PageTabs
        label="People"
        items={[
          { to: '/people', label: 'Organisation' },
          { to: '/people/shifts', label: 'Shifts' },
        ]}
      />
      {view === 'shifts' ? (
        <Shifts />
      ) : (
      <>
      <input
        className="input"
        type="search"
        style={{ width: 320 }}
        value={q}
        onChange={(e) => { const n = new URLSearchParams(sp); if (e.target.value) n.set('q', e.target.value); else n.delete('q'); setSp(n, { replace: true }) }}
        placeholder="Name, skill or phone"
        aria-label="Search people"
      />

      {depts.map((dept) => {
        const load = loads.find((x) => x.dept.id === dept.id)!
        const head = lookup.person(d, dept.leadId)
        const teams = d.teams.filter((t) => t.departmentId === dept.id && !t.parentTeamId)
        const any = d.people.some((p) => p.departmentId === dept.id && match(p))
        if (!any) return null
        return (
          <section key={dept.id} className="dept" aria-labelledby={`d-${dept.id}`}>
            <div className="dept-head">
              <PersonLink id={dept.id} type="department"><span id={`d-${dept.id}`} className="sign" style={{ fontSize: 28 }}>{dept.name}</span></PersonLink>
              <span className="muted small num">{load.onShift} of {load.staff} on shift</span>
              <span className={`load${load.ratio >= 0.9 ? ' hot' : ''}`} title={`${Math.round(load.ratio * 100)}% busy`} aria-label={`${Math.round(load.ratio * 100)}% busy`}><span style={{ width: `${Math.min(100, load.ratio * 100)}%` }} /></span>
            </div>
            {head && match(head) && <PersonLine p={head} note="head" />}
            {teams.map((t) => <TeamBlock key={t.id} team={t} match={match} depth={0} />)}
          </section>
        )
      })}
      {needle && !d.people.some(match) && <Empty title={`No one matches “${q}”`} />}
      </>
      )}
      {adding && <AddPerson onClose={() => setAdding(false)} />}
    </div>
  )
}

function PersonLink({ id, type, children }: { id: string; type: 'person' | 'team' | 'department'; children: ReactNode }) {
  const open = useStore((s) => s.open)
  return <button className="link" onClick={() => open({ type, id })}>{children}</button>
}

function TeamBlock({ team, match, depth }: { team: Team; match: (p: Person) => boolean; depth: number }) {
  const d = useData()
  const members = d.people.filter((p) => p.teamId === team.id && match(p)).sort((a, b) => Number(b.id === team.leadId) - Number(a.id === team.leadId))
  const subs = d.teams.filter((t) => t.parentTeamId === team.id)
  if (!members.length && !subs.length) return null
  return (
    <div style={{ marginLeft: depth * 24 }}>
      <div className="team-name">
        <PersonLink id={team.id} type="team">{team.name}</PersonLink>
        <span className="muted small">{team.zoneIds.map((z) => lookup.zone(d, z)?.name).join(', ')}</span>
      </div>
      {members.map((p) => <PersonLine key={p.id} p={p} note={p.id === team.leadId ? 'lead' : undefined} />)}
      {subs.map((s) => <TeamBlock key={s.id} team={s} match={match} depth={depth + 1} />)}
    </div>
  )
}

function PersonLine({ p, note }: { p: Person; note?: string }) {
  const d = useData()
  const open = useStore((s) => s.open)
  const load = personLoad(d, p.id)
  return (
    <button className="row" style={{ minHeight: 52, gridTemplateColumns: '14px minmax(0,1fr) auto' }} onClick={() => open({ type: 'person', id: p.id })}>
      <span className={`avail ${p.availability}`} role="img" aria-label={cap(p.availability)} />
      <span style={{ minWidth: 0 }}>
        <span style={{ fontWeight: 600 }}>{p.name}</span>
        <span className="muted"> · {note ? `${note}, ` : ''}{p.title.toLowerCase()}</span>
      </span>
      <span className={`small num ${load >= 3 ? 'on-paper-needs' : 'muted'}`}>{load ? `${load} open` : p.availability === 'on_shift' ? 'free' : cap(p.availability).toLowerCase()}</span>
    </button>
  )
}

function AddPerson({ onClose }: { onClose: () => void }) {
  const d = useData()
  const run = useStore((s) => s.run)
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [role, setRole] = useState<Role>('volunteer')
  const [departmentId, setDept] = useState(d.departments[0].id)
  const [teamId, setTeam] = useState('')
  const [phone, setPhone] = useState('+40 ')
  const teams = useMemo(() => d.teams.filter((t) => t.departmentId === departmentId), [d.teams, departmentId])
  return (
    <Dialog title="Add someone" onClose={onClose} footer={
      <button className="btn primary" disabled={!name.trim() || phone.replace(/\D/g, '').length < 8} onClick={async () => {
        await run(() => api.org.upsertPerson({ id: `u-${Date.now().toString(36)}`, name, title: title || cap(role), role, departmentId, teamId: teamId || undefined, phone, whatsapp: phone, availability: 'off_shift', skills: [] }), `${name.split(' ')[0]} can now report on WhatsApp.`)
        onClose()
      }}>Add</button>
    }>
      <div className="form-grid">
        <label className="field"><span>Name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>WhatsApp number</span><input className="input num" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
        <label className="field"><span>Role</span>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {d.config.roles.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
          </select>
        </label>
        <label className="field"><span>Job</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Steward" /></label>
        <label className="field"><span>Department</span>
          <select className="select" value={departmentId} onChange={(e) => { setDept(e.target.value); setTeam('') }}>
            {d.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Team</span>
          <select className="select" value={teamId} onChange={(e) => setTeam(e.target.value)}>
            <option value="">No team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      </div>
    </Dialog>
  )
}
