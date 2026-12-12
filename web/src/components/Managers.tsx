// Managers have accounts, made only by invitation. Invite by email; without a mail server the app
// gives the link to pass on by hand, so the step never dead-ends.
import { Check, Copy } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api, type InviteRow, type ManagerRow } from '../api'
import { clock, isActive } from '../lib'
import { toast, useStore } from '../store'
import { Avatar } from './bits'
import { Panel } from './Panel'

export function Managers() {
  const me = useStore((s) => s.me)
  const [data, setData] = useState<{ managers: ManagerRow[]; invites: InviteRow[] } | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)

  const load = useCallback(() => {
    api
      .managers()
      .then(setData)
      .catch((e) => toast(`Nu am putut încărca managerii: ${e.message}`, { tone: 'error' }))
  }, [])
  useEffect(load, [load])

  const invite = async (e: React.FormEvent) => {
    e.preventDefault()
    const to = email.trim()
    if (!to || busy) return
    setBusy(true)
    try {
      const r = await api.invite(to)
      setEmail('')
      if (r.sent) {
        setLink(null)
        toast(`Invitația a plecat pe email la ${to}.`)
      } else if (r.link) setLink({ email: to, url: r.link })
      load()
    } catch (err) {
      toast(`Nu s-a trimis: ${err instanceof Error ? err.message : err}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const managers = data?.managers ?? []
  return (
    <Panel label="Manageri" wide>
      <div className="sheet team">
        <h2 className="panel-title">Manageri</h2>
        <p className="lead">Au cont în aplicație, doar prin invitație. Invitația e valabilă 7 zile și merge o singură dată.</p>

        <form className="add add-2" onSubmit={invite}>
          <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email@exemplu.ro" aria-label="Emailul noului manager" />
          <button className={`btn${link ? '' : ' primary'}`} disabled={!email.trim() || busy} aria-busy={busy}>
            Invită
          </button>
        </form>
        {link && <InviteLink email={link.email} url={link.url} onDone={() => setLink(null)} />}

        {!data && <p className="panel-note">Se încarcă…</p>}
        <ul className="people">
          {managers.map((m) => {
            const self = m.id === me?.id
            const active = isActive(m)
            return (
              <li key={m.id} className={`person manager${active ? '' : ' inactive'}`}>
                <Avatar name={m.name} size={32} />
                <div className="pn">
                  <span className="name-btn static">
                    {m.name}
                    {self && <small> · tu</small>}
                  </span>
                  <small className="sub">{m.email}</small>
                </div>
                <span className="sub">{active ? 'activ' : 'dezactivat'}</span>
                <label className="switch" title={self ? 'Nu îți poți dezactiva propriul cont' : active ? 'Dezactivează (iese din cont)' : 'Activează'}>
                  <input
                    type="checkbox"
                    checked={active}
                    disabled={self}
                    onChange={async (e) => {
                      try {
                        await api.setManagerActive(m.id, e.target.checked)
                        load()
                      } catch (err) {
                        toast(`Nu s-a salvat: ${err instanceof Error ? err.message : err}`, { tone: 'error' })
                      }
                    }}
                  />
                  <span aria-hidden="true" />
                  <span className="sr-only">Activ</span>
                </label>
              </li>
            )
          })}
        </ul>

        {data && data.invites.length > 0 && (
          <>
            <h3 className="sub-head">Invitații în așteptare</h3>
            <ul className="people">
              {data.invites.map((i) => (
                <li key={i.id} className="person invite">
                  <div className="pn">
                    <span className="name-btn static">{i.email}</span>
                    <small className="sub">trimisă {clock(i.created_at)} · expiră {clock(i.expires_at)}</small>
                  </div>
                  <button
                    className="textbtn"
                    onClick={async () => {
                      try {
                        await api.cancelInvite(i.id)
                        load()
                      } catch (err) {
                        toast(`Nu s-a anulat: ${err instanceof Error ? err.message : err}`, { tone: 'error' })
                      }
                    }}
                  >
                    Anulează
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Panel>
  )
}

/** No mail server: the link, ready to copy and send on WhatsApp. It is shown once (the server keeps only its hash). */
function InviteLink({ email, url, onDone }: { email: string; url: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="invite-link" role="status">
      <p>
        Nu e configurat un server de email, așa că trimite-i tu linkul lui <b>{email}</b>. Îl vezi doar acum.
      </p>
      <div className="copy-row">
        <input className="input" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Linkul de invitație" />
        <button
          className="btn primary"
          onClick={async () => {
            await navigator.clipboard.writeText(url)
            setCopied(true)
          }}
        >
          {copied ? <Check size={16} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={16} strokeWidth={1.75} aria-hidden="true" />} {copied ? 'Copiat' : 'Copiază'}
        </button>
      </div>
      <button className="textbtn" onClick={onDone}>
        Am trimis linkul
      </button>
    </div>
  )
}
