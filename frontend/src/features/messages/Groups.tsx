import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api'
import { lookup, useCan, useData, useScopeDepartments, useStore } from '../../state/store'
import { AIMark, Empty, Ref } from '../../components/ui'
import { agoPhrase, useNow } from '../../lib/derive'

// WhatsApp ambient intelligence (feature list §4): the authorised groups, read by Cortex so nobody
// has to scroll them. What Cortex extracted is marked as Cortex's (dashed, DESIGN.md "AI vs human");
// turning a promise into a task or a fact into knowledge is a person's click.

export function Groups() {
  const d = useData()
  const can = useCan()
  const scope = useScopeDepartments()
  const run = useStore((s) => s.run)
  const now = useNow(30_000)
  const [made, setMade] = useState<Record<string, string>>({})
  const [kept, setKept] = useState<Record<string, boolean>>({})
  const groups = (d.groups ?? []).filter((g) => !scope || scope.includes(g.departmentId))
  const name = (id?: string) => lookup.person(d, id)?.name

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <Link to="/messages" className="textbtn small">
            ← Conversations
          </Link>
          <h1 className="h1" style={{ marginTop: 8 }}>
            Groups
          </h1>
          <p className="muted">The operational WhatsApp groups Cortex is allowed to read: every member agreed. What was decided, who promised what, what is still unanswered.</p>
        </div>
      </div>
      {groups.length === 0 && <Empty title="No groups for your departments">Groups appear once their members agree to Cortex reading them.</Empty>}
      {groups.map((g) => (
        <section key={g.id} className="group" aria-labelledby={`grp-${g.id}`}>
          <h2 id={`grp-${g.id}`} className="sign group-name">
            {g.name}
          </h2>
          <p className="small muted num">
            {g.members} members, all agreed · {lookup.dept(d, g.departmentId)?.name} · {g.window}
          </p>
          <div className="ai">
            <AIMark label="Cortex, summary" />
            <p style={{ margin: '8px 0 0' }}>{g.summary}</p>
            {g.incidentIds.length > 0 && (
              <p className="small" style={{ margin: '8px 0 0' }}>
                About:{' '}
                {g.incidentIds.map((id, k) => (
                  <span key={id}>
                    {k > 0 && ', '}
                    <Ref r={{ type: 'incident', id }} code />
                  </span>
                ))}
              </p>
            )}
          </div>

          {g.decisions.length > 0 && (
            <>
              <h3 className="h3">Decided</h3>
              <ul className="plain">
                {g.decisions.map((x) => (
                  <li key={x.text}>
                    {x.text} <span className="muted small">{name(x.by)}, {agoPhrase(x.at, now)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {g.todos.length > 0 && (
            <>
              <h3 className="h3">Promised or asked for</h3>
              <ul className="plain">
                {g.todos.map((x) => {
                  const taskId = x.taskId ?? made[x.text]
                  return (
                    <li key={x.text}>
                      {x.text} <span className="muted small">{name(x.owner)}</span>{' '}
                      {taskId ? (
                        <Ref r={{ type: 'task', id: taskId }} code />
                      ) : can('task.create', g.departmentId) ? (
                        <button
                          className="textbtn small"
                          onClick={async () => {
                            const id = await run(() => api.tasks.create({ title: x.text, description: `From the ${g.name} group on WhatsApp.`, kind: 'ops', departmentId: g.departmentId, assigneeId: x.owner, priority: 'medium' }), 'Task created')
                            if (id) setMade((m) => ({ ...m, [x.text]: id }))
                          }}
                        >
                          Make it a task
                        </button>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </>
          )}

          {g.questions.length > 0 && (
            <>
              <h3 className="h3">Still unanswered</h3>
              <ul className="plain">
                {g.questions.map((x) => (
                  <li key={x.text}>
                    {x.text}{' '}
                    <span className="small on-paper-needs">
                      {name(x.askedBy)} asked {agoPhrase(x.at, now)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {g.knowledge.length > 0 && (
            <>
              <h3 className="h3">Not in the official information yet</h3>
              <ul className="plain">
                {g.knowledge.map((x) => (
                  <li key={x.text}>
                    “{x.text}” <span className="muted small">said by {name(x.saidBy)}</span>{' '}
                    {kept[x.text] ? (
                      <span className="small">Added for the teams; not public until someone checks it.</span>
                    ) : can('config.edit') ? (
                      <button
                        className="textbtn small"
                        onClick={async () => {
                          await run(
                            () => api.config.update({ knowledge: [...d.config.knowledge, { id: `kb-${Date.now().toString(36)}`, title: `From the ${g.name} group`, departmentId: g.departmentId, updatedAt: Date.now(), summary: x.text, public: false }] }),
                            'Added to the knowledge, for the teams only',
                          )
                          setKept((k) => ({ ...k, [x.text]: true }))
                        }}
                      >
                        Add for the teams
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ))}
      <p className="small muted">Reading existing groups needs every member's consent and an unofficial WhatsApp integration, with its limits; see Setup, WhatsApp.</p>
    </div>
  )
}
