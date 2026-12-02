// „Alle Rückmeldungen“ für Tester: alle Tickets aller Nutzer mit Verlauf, Antworten und Variantenwahl.
// Teil des Feedback-Overlays (DOM, Theme-Farben über die Palette).
// Nur Web: wird ausschließlich von feedback-overlay.web.tsx importiert.

import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react'
import type { Palette } from '@/theme/use-palette'
import { TOOL_FONT, TOOL_FONT_BOLD, TOOL_RADIUS } from './tool-theme'
import {
  feedbackApi,
  feedbackFileUrl,
  getTeamToken,
  type FeedbackStatus,
  type FeedbackThreadMessage,
  type FeedbackTicket,
  hasUnread,
  isMine,
  markSeen,
  STATUS_LABEL,
  ticketScreen,
  ticketSubject,
} from './feedback-api'

// Bewusst Systemschrift statt der App-Schrift (Space Grotesk): das Werkzeug soll sich klar abheben.
const FONT = TOOL_FONT
const FONT_BOLD = TOOL_FONT_BOLD

function formatTime(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === new Date().toDateString()) return `Heute, ${time}`
  return `${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}, ${time}`
}

// Was als Nächstes passiert, aus Sicht des Testers.
function stage(t: FeedbackTicket): { label: string; tone: 'accent' | 'warning' | 'success' | 'neutral' } {
  const last = [...t.thread].reverse().find((m) => m.kind !== 'text')
  const running = (s?: string) => s === 'läuft' || s === 'wartet'
  if (t.status === 'verworfen') return { label: 'Verworfen', tone: 'neutral' }
  if (running(t.jobs?.implement?.status)) return { label: 'Wird gerade eingebaut …', tone: 'warning' }
  if (running(t.jobs?.variants?.status)) return { label: 'Vorschläge werden gebaut …', tone: 'warning' }
  if (last?.kind === 'done' || t.status === 'erledigt') return { label: 'Eingebaut', tone: 'success' }
  if (last?.kind === 'choice') return { label: 'Wird eingebaut', tone: 'warning' }
  if (last?.kind === 'variants') return { label: 'Wähl eine Variante', tone: 'accent' }
  if (t.status === 'in_arbeit') return { label: 'In Arbeit', tone: 'warning' }
  return { label: STATUS_LABEL[t.status as FeedbackStatus], tone: 'accent' }
}

// Einmalig die Dreh-Animation für den Fortschrittskreis anlegen.
function ensureKeyframes() {
  if (typeof document === 'undefined' || document.getElementById('cgfb-keyframes')) return
  const style = document.createElement('style')
  style.id = 'cgfb-keyframes'
  style.textContent = '@keyframes cgfb-spin { to { transform: rotate(360deg) } }'
  document.head.appendChild(style)
}

export function FeedbackBrowser({ palette: p, author, onAuthorChange, onClose }: { palette: Palette; author: string; onAuthorChange: (name: string) => void; onClose: () => void }) {
  const [tickets, setTickets] = useState<FeedbackTicket[] | null>(null)
  const [error, setError] = useState('')
  useEffect(ensureKeyframes, [])
  const [openId, setOpenId] = useState<string | null>(null)
  const [mine, setMine] = useState(false)
  const s = useMemo(() => styles(p), [p])

  const load = useCallback(async () => {
    try {
      setTickets(await feedbackApi.list())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void load()
    return undefined
  }, [load])

  // Solange Claude an einem Ticket arbeitet, öfter nachladen.
  const working = tickets?.some((t) => ['läuft', 'wartet'].includes(t.jobs?.variants?.status ?? '') || ['läuft', 'wartet'].includes(t.jobs?.implement?.status ?? '')) ?? false
  useEffect(() => {
    const timer = setInterval(() => void load(), working ? 4000 : 15000)
    return () => clearInterval(timer)
  }, [load, working])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (openId) setOpenId(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId, onClose])

  const name = author.trim()
  const visible = (tickets ?? []).filter((t) => !mine || isMine(t, name))
  const open = tickets?.find((t) => t.id === openId)
  // Geöffnetes Ticket gilt als gelesen (auch wenn währenddessen eine Antwort kommt).
  useEffect(() => {
    if (open) markSeen(open)
  }, [open])

  const replace = (next: FeedbackTicket) => setTickets((prev) => prev?.map((t) => (t.id === next.id ? next : t)) ?? prev)

  return (
    <div style={s.sheet} role="dialog" aria-label="Alle Rückmeldungen">
      <div style={s.head}>
        {open ? (
          <button type="button" style={s.iconButton} onClick={() => setOpenId(null)} aria-label="Zurück zur Liste">
            <Chevron color={p.textPrimary} />
          </button>
        ) : null}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={s.eyebrow}>Feedback</div>
          <div style={s.title}>{open ? ticketSubject(open) : 'Alle Rückmeldungen'}</div>
        </div>
        {getTeamToken() && !open ? (
          <button
            type="button"
            style={s.closeButton}
            onClick={() => {
              const target = window.top ?? window
              target.location.href = '/preview/feedback'
            }}
            title="Team-Inbox mit Analyse und Aufträgen"
          >
            Inbox
          </button>
        ) : null}
        <button type="button" style={s.closeButton} onClick={onClose}>
          Schließen
        </button>
      </div>

      <div style={s.body}>
        {error ? <div style={s.error}>Server nicht erreichbar: {error}</div> : null}
        {!tickets && !error ? <div style={s.muted}>Lädt …</div> : null}

        {open ? (
          <TicketView ticket={open} palette={p} s={s} author={author} onAuthorChange={onAuthorChange} onChange={replace} />
        ) : (
          <>
            <div style={s.filterRow}>
              <button type="button" style={!mine ? s.chipActive : s.chip} onClick={() => setMine(false)}>
                Alle ({tickets?.length ?? 0})
              </button>
              <button type="button" style={mine ? s.chipActive : s.chip} onClick={() => setMine(true)}>
                Meine
              </button>
            </div>
            {tickets && !visible.length ? <div style={s.muted}>{mine ? 'Du hast noch nichts geschickt.' : 'Noch kein Feedback. Sei die erste Person!'}</div> : null}
            {visible.map((t) => {
              const st = stage(t)
              const unread = hasUnread(t)
              return (
                <button key={t.id} type="button" style={{ ...s.row, ...(unread ? { borderColor: p.accent, boxShadow: `inset 3px 0 0 ${p.accent}` } : null) }} onClick={() => setOpenId(t.id)}>
                  <img src={feedbackApi.imageUrl(t.id, t.hasAnnotated ? 'annotated' : 'shot')} alt="" style={s.thumb} />
                  <div style={s.rowText}>
                    <div style={s.rowTitle}>{ticketSubject(t)}</div>
                    <div style={s.rowMeta}>
                      {t.author} · {formatTime(t.createdAt)}
                    </div>
                    <div style={s.rowMeta}>{ticketScreen(t)}</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {unread ? <span style={{ ...s.pill, background: p.accent, color: p.textOnAccent }}>Neue Antwort</span> : null}
                      <span style={{ ...s.pill, ...toneStyle(p, st.tone) }}>{st.label}</span>
                    </div>
                  </div>
                  {t.thread.length ? <span style={s.count}>{t.thread.length}</span> : null}
                </button>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}

function TicketView({
  ticket: t,
  palette: p,
  s,
  author,
  onAuthorChange,
  onChange,
}: {
  ticket: FeedbackTicket
  palette: Palette
  s: ReturnType<typeof styles>
  author: string
  onAuthorChange: (name: string) => void
  onChange: (t: FeedbackTicket) => void
}) {
  const [text, setText] = useState('')
  const [choice, setChoice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const st = stage(t)
  const lastVariants = [...t.thread].reverse().find((m) => m.kind === 'variants')
  const alreadyChosen = lastVariants ? t.thread.slice(t.thread.indexOf(lastVariants)).some((m) => m.kind === 'choice') : true

  const send = async () => {
    if (!text.trim() && !choice) return
    setBusy(true)
    setError('')
    try {
      onChange(await feedbackApi.reply(t.id, { author: author.trim(), text: text.trim() || undefined, choice: choice ?? undefined }))
      setText('')
      setChoice(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={s.rowMeta}>
        {t.author} · {formatTime(t.createdAt)} · {ticketScreen(t)}
      </div>
      <span style={{ ...s.pill, ...toneStyle(p, st.tone), alignSelf: 'flex-start' }}>{st.label}</span>
      <img src={feedbackApi.imageUrl(t.id, t.hasAnnotated ? 'annotated' : 'shot')} alt="Screenshot mit Markierungen" style={s.shot} />

      {t.comment ? <Bubble s={s} who={t.author} when={t.createdAt} text={t.comment} /> : null}
      {t.markers.filter((m) => m.note).map((m) => (
        <div key={m.n} style={s.markerLine}>
          <span style={s.markerNumber}>{m.n}</span>
          <span>{m.note}</span>
        </div>
      ))}

      {t.thread.map((m) => (
        <ThreadItem key={m.id} m={m} ticketId={t.id} s={s} p={p} selectable={m === lastVariants && !alreadyChosen} choice={choice} onChoose={setChoice} variantsOf={lastVariants} />
      ))}

      {stage(t).label.endsWith('…') ? (
        <div style={{ ...s.teamBlock, flexDirection: 'row', alignItems: 'center' }}>
          <span style={s.spinner} />
          <span style={s.bubbleText}>
            {t.jobs?.implement?.status === 'läuft' || t.jobs?.implement?.status === 'wartet'
              ? 'Deine Auswahl wird gerade in die App eingebaut. Das dauert ein paar Minuten, du bekommst hier Bescheid.'
              : 'Claude baut gerade drei Vorschläge für dich. Das dauert meist 2 bis 3 Minuten, die Antwort erscheint hier.'}
          </span>
        </div>
      ) : null}

      <div style={s.replyBox}>
        {choice && lastVariants ? (
          <div style={s.rowMeta}>Ausgewählt: {lastVariants.variants?.find((v) => v.id === choice)?.label}</div>
        ) : null}
        <textarea style={s.textarea} rows={2} placeholder={lastVariants && !alreadyChosen ? 'Warum diese Variante? (optional)' : 'Antworten …'} value={text} onChange={(e) => setText(e.target.value)} />
        {!author.trim() ? <input style={s.input} placeholder="Dein Name" value={author} onChange={(e) => onAuthorChange(e.target.value)} /> : null}
        {error ? <div style={s.error}>{error}</div> : null}
        <button type="button" style={s.primary} onClick={send} disabled={busy || (!text.trim() && !choice)}>
          {busy ? 'Sendet …' : choice ? 'Auswahl senden' : 'Antworten'}
        </button>
      </div>
    </div>
  )
}

function ThreadItem({
  m,
  ticketId,
  s,
  p,
  selectable,
  choice,
  onChoose,
  variantsOf,
}: {
  m: FeedbackThreadMessage
  ticketId: string
  s: ReturnType<typeof styles>
  p: Palette
  selectable: boolean
  choice: string | null
  onChoose: (id: string) => void
  variantsOf?: FeedbackThreadMessage
}) {
  if (m.kind === 'variants') {
    return (
      <div style={s.teamBlock}>
        <div style={s.bubbleHead}>
          {m.author} · {formatTime(m.at)}
        </div>
        {m.text ? <div style={s.bubbleText}>{m.text}</div> : null}
        <div style={s.variantGrid}>
          {m.variants?.map((v) => {
            const active = choice === v.id
            return (
              <button key={v.id} type="button" disabled={!selectable} onClick={() => onChoose(v.id)} style={{ ...s.variant, borderColor: active ? p.accent : p.border, cursor: selectable ? 'pointer' : 'default' }}>
                <img src={feedbackFileUrl(ticketId, v.image)} alt={v.label} style={s.variantImg} />
                <span style={{ ...s.variantLabel, color: active ? p.accentText : p.textPrimary }}>{v.label}</span>
              </button>
            )
          })}
        </div>
        {selectable ? <div style={s.rowMeta}>Tipp eine Variante an und sende deine Auswahl, gern mit Kommentar. Gefällt dir keine? Schreib nur einen Kommentar, dann kommen neue Vorschläge.</div> : null}
      </div>
    )
  }
  if (m.kind === 'choice') {
    const label = variantsOf?.variants?.find((v) => v.id === m.choice)?.label ?? m.choice
    return <Bubble s={s} who={m.author} when={m.at} text={`Gewählt: ${label}${m.text ? `\n${m.text}` : ''}`} mine />
  }
  if (m.kind === 'done') {
    return (
      <div style={{ ...s.teamBlock, borderColor: p.success }}>
        <div style={s.bubbleHead}>
          {m.author} · {formatTime(m.at)}
        </div>
        <div style={{ ...s.bubbleText, color: p.success, fontFamily: FONT_BOLD, fontWeight: 700 }}>Eingebaut</div>
        {m.text ? <div style={s.bubbleText}>{m.text}</div> : null}
        {m.image ? <img src={feedbackFileUrl(ticketId, m.image)} alt="So sieht es jetzt aus" style={s.shot} /> : null}
      </div>
    )
  }
  return <Bubble s={s} who={m.author} when={m.at} text={m.text ?? ''} mine={m.from === 'tester'} />
}

function Bubble({ s, who, when, text, mine }: { s: ReturnType<typeof styles>; who: string; when: string; text: string; mine?: boolean }) {
  return (
    <div style={mine === false ? s.teamBlock : s.bubble}>
      <div style={s.bubbleHead}>
        {who} · {formatTime(when)}
      </div>
      <div style={s.bubbleText}>{text}</div>
    </div>
  )
}

function Chevron({ color }: { color: string }) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden>
      <path d="M15 5l-7 7 7 7" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function toneStyle(p: Palette, tone: 'accent' | 'warning' | 'success' | 'neutral'): CSSProperties {
  if (tone === 'success') return { background: p.successSoft, color: p.success }
  if (tone === 'warning') return { background: p.warningSoft, color: p.warning }
  if (tone === 'neutral') return { background: p.surfaceElevated, color: p.textSecondary }
  return { background: p.accentSoft, color: p.accentText }
}

function styles(p: Palette) {
  const button: CSSProperties = { fontFamily: FONT, border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }
  return {
    sheet: { position: 'fixed', inset: 0, zIndex: 2147483001, display: 'flex', flexDirection: 'column', background: p.background, color: p.textPrimary, fontFamily: FONT } as CSSProperties,
    head: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: `1px solid ${p.border}` } as CSSProperties,
    eyebrow: { fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase', color: p.accentText, fontFamily: FONT_BOLD, fontWeight: 700 } as CSSProperties,
    title: { fontSize: 20, fontFamily: FONT_BOLD, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
    iconButton: { ...button, width: 36, height: 36, borderRadius: 18, background: p.surfaceElevated, padding: 0, flexShrink: 0 } as CSSProperties,
    closeButton: { ...button, height: 36, padding: '0 14px', borderRadius: TOOL_RADIUS, background: 'transparent', color: p.textPrimary, border: `1px solid ${p.borderStrong}`, fontSize: 13 } as CSSProperties,
    body: { flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 720, width: '100%', margin: '0 auto', boxSizing: 'border-box' } as CSSProperties,
    filterRow: { display: 'flex', gap: 8, marginBottom: 4 } as CSSProperties,
    chip: { ...button, height: 32, padding: '0 14px', borderRadius: TOOL_RADIUS, background: p.surfaceElevated, color: p.textSecondary, fontSize: 13 } as CSSProperties,
    chipActive: { ...button, height: 32, padding: '0 14px', borderRadius: TOOL_RADIUS, background: p.accentSoft, color: p.accentText, fontSize: 13, boxShadow: `inset 0 0 0 1px ${p.accent}` } as CSSProperties,
    row: { ...button, justifyContent: 'flex-start', alignItems: 'stretch', gap: 12, padding: 10, borderRadius: TOOL_RADIUS, background: p.surface, border: `1px solid ${p.border}`, color: p.textPrimary, textAlign: 'left', position: 'relative' } as CSSProperties,
    thumb: { width: 54, height: 96, objectFit: 'cover', objectPosition: 'top', borderRadius: 8, background: p.surfaceElevated, flexShrink: 0 } as CSSProperties,
    rowText: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 } as CSSProperties,
    rowTitle: { fontFamily: FONT_BOLD, fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
    rowMeta: { fontSize: 12, color: p.textSecondary } as CSSProperties,
    pill: { display: 'inline-block', alignSelf: 'flex-start', marginTop: 4, padding: '3px 9px', borderRadius: TOOL_RADIUS, fontSize: 11, fontFamily: FONT_BOLD, fontWeight: 700 } as CSSProperties,
    count: { position: 'absolute', top: 10, right: 12, minWidth: 20, height: 20, borderRadius: 10, background: p.surfaceElevated, color: p.textSecondary, fontSize: 11, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 6px' } as CSSProperties,
    muted: { fontSize: 14, color: p.textSecondary, padding: '8px 2px' } as CSSProperties,
    error: { fontSize: 13, color: p.criticalText, background: p.criticalSoft, padding: '8px 10px', borderRadius: 10 } as CSSProperties,
    shot: { width: '100%', maxWidth: 360, borderRadius: TOOL_RADIUS, border: `1px solid ${p.border}`, alignSelf: 'center' } as CSSProperties,
    markerLine: { display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, lineHeight: '20px' } as CSSProperties,
    markerNumber: { width: 20, height: 20, borderRadius: 10, background: p.critical, color: p.textOnAccent, fontFamily: FONT_BOLD, fontWeight: 700, fontSize: 11, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } as CSSProperties,
    bubble: { alignSelf: 'flex-end', maxWidth: '85%', padding: '10px 12px', borderRadius: TOOL_RADIUS, background: p.surfaceElevated } as CSSProperties,
    teamBlock: { display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderRadius: TOOL_RADIUS, background: p.surface, border: `1px solid ${p.borderStrong}` } as CSSProperties,
    bubbleHead: { fontSize: 11, color: p.textSecondary, marginBottom: 2 } as CSSProperties,
    bubbleText: { fontSize: 14, lineHeight: '20px', whiteSpace: 'pre-wrap' } as CSSProperties,
    variantGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 8 } as CSSProperties,
    variant: { ...button, flexDirection: 'column', gap: 6, padding: 6, borderRadius: 12, background: p.background, border: '2px solid', color: p.textPrimary } as CSSProperties,
    variantImg: { width: '100%', borderRadius: 8, background: p.surfaceElevated } as CSSProperties,
    variantLabel: { fontSize: 12, fontFamily: FONT_BOLD, fontWeight: 700 } as CSSProperties,
    replyBox: { display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: `1px solid ${p.border}`, marginTop: 4 } as CSSProperties,
    textarea: { fontFamily: FONT, fontSize: 14, color: p.textPrimary, background: p.surface, border: `1px solid ${p.borderStrong}`, borderRadius: 10, padding: '8px 10px', resize: 'vertical', outlineColor: p.accent } as CSSProperties,
    input: { fontFamily: FONT, fontSize: 14, color: p.textPrimary, background: p.surface, border: `1px solid ${p.borderStrong}`, borderRadius: 10, padding: '8px 10px', outlineColor: p.accent } as CSSProperties,
    spinner: { width: 16, height: 16, borderRadius: 8, border: `2px solid ${p.border}`, borderTopColor: p.accent, animation: 'cgfb-spin 0.8s linear infinite', flexShrink: 0 } as CSSProperties,
    primary: { ...button, height: 44, borderRadius: TOOL_RADIUS, background: p.accent, color: p.textOnAccent, fontFamily: FONT_BOLD, fontWeight: 700, fontSize: 14 } as CSSProperties,
  }
}
