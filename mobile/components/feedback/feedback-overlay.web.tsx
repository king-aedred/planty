// Feedback-Overlay für die Web-Vorschau.
//
// Ablauf: Knopf „Feedback“ → aktueller Screen wird eingefroren (Screenshot + Route) →
// Markieren: echte DOM-Elemente anklicken, mit dem Stift zeichnen oder einen Kreis ziehen,
// je Markierung eine Notiz → Speichern legt ein Ticket auf dem Feedback-Server an.
//
// Läuft komplett im DOM (Portal an document.body), damit es außerhalb der App liegt,
// die App-Interaktion beim Markieren blockiert und selbst nicht im Screenshot landet.
// Farben kommen aus dem Theme (usePalette), keine eigenen Hex-Werte.

import { usePathname } from 'expo-router'
import { domToPng } from 'modern-screenshot'
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useColorScheme } from 'react-native'
import { type Palette, usePalette } from '@/theme/use-palette'
import { FeedbackBrowser } from './feedback-browser'
import { TOOL, TOOL_FONT, TOOL_FONT_BOLD, TOOL_PINK, TOOL_RADIUS } from './tool-theme'
import { feedbackApi, getTeamToken, hasUnread, isMine, rememberMine, type FeedbackElementInfo, type FeedbackMarker, type MarkerKind } from './feedback-api'

type Tool = MarkerKind
type Phase = 'idle' | 'capturing' | 'annotate' | 'saving' | 'done' | 'error'
type Rect = { x: number; y: number; w: number; h: number }
type Hover = { el: Element; rect: Rect; label: string }

type Snapshot = {
  image: string
  route: string
  url: string
  title: string
  viewport: { w: number; h: number; dpr: number }
  screenHint: string[]
}

const AUTHOR_KEY = 'callgreen-feedback-author'
// Bewusst Systemschrift statt der App-Schrift (Space Grotesk): das Werkzeug soll sich klar abheben.
const FONT = TOOL_FONT
const FONT_BOLD = TOOL_FONT_BOLD
// Bewusst außerhalb des App-Themes (Wunsch Hannes): knallpink, damit der Knopf nicht wie ein Teil der App wirkt.
const FEEDBACK_PINK = TOOL_PINK
const FEEDBACK_ON_PINK = '#FFFFFF'

// ---------- React-Komponenten zu einem DOM-Element ----------

// Namen, die nur Infrastruktur sind und bei der Zuordnung zum Code nicht helfen.
const IGNORED_NAMES = new Set([
  'View', 'Text', 'Image', 'ScrollView', 'Stack', 'XStack', 'YStack', 'ZStack', 'Theme', 'Component',
  'Pressable', 'TouchableOpacity', 'TouchableHighlight', 'TextInput', 'Animated', 'AnimatedComponent',
  'Icon', 'Ionicons', 'Svg', 'G', 'Path', 'Circle', 'Rect', 'SafeAreaView', 'Fragment', 'Suspense',
  'Unknown', 'Anonymous', 'ForwardRef', 'Memo', 'StyledText', 'Paragraph', 'SizableText', 'Spacer',
  'FeedbackOverlay', 'ExpoRoot', 'App',
])
const IGNORED_PATTERN = /Provider|Context|Consumer|Boundary|Navigator|Navigation|Router|Portal|Primitive|Wrapper|Slot|Gesture|Keyboard|Insets|Frame|Debug|Fallback|Sitemap|^Route$|^Screen$|^Stack|^Native|^RN|^Tamagui|^Themed|^AnimatedComponent|^_|^[a-z]/

function displayName(type: unknown): string | undefined {
  if (!type) return undefined
  if (typeof type === 'function') {
    const fn = type as { displayName?: string; name?: string }
    return fn.displayName || fn.name || undefined
  }
  if (typeof type === 'object') {
    const obj = type as { displayName?: string; render?: unknown; type?: unknown }
    return obj.displayName || displayName(obj.render) || displayName(obj.type)
  }
  return undefined
}

function fiberOf(el: Element | null): { type: unknown; return: unknown } | null {
  let node: Element | null = el
  while (node) {
    const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'))
    if (key) return (node as unknown as Record<string, { type: unknown; return: unknown }>)[key]
    node = node.parentElement
  }
  return null
}

// React-Komponenten vom Element nach außen, z. B. ["StatTile", "PlantDetailScreen", "AppPreview"].
function componentChain(el: Element, max = 10): string[] {
  const names: string[] = []
  let fiber = fiberOf(el) as { type: unknown; return: unknown } | null
  let guard = 0
  while (fiber && names.length < max && guard < 400) {
    guard++
    const name = displayName(fiber.type)
    if (name && !IGNORED_NAMES.has(name) && !IGNORED_PATTERN.test(name) && names[names.length - 1] !== name && !names.includes(name)) {
      names.push(name)
    }
    fiber = fiber.return as typeof fiber
  }
  return names
}

function cssPath(el: Element): string {
  const parts: string[] = []
  let node: Element | null = el
  while (node && node !== document.body && parts.length < 7) {
    const testId = node.getAttribute('data-testid')
    if (testId) {
      parts.unshift(`[data-testid="${testId}"]`)
      break
    }
    let part = node.tagName.toLowerCase()
    const label = node.getAttribute('aria-label')
    if (label) part += `[aria-label="${label.replace(/"/g, '\\"').slice(0, 60)}"]`
    else if (node.parentElement) {
      const same = Array.from(node.parentElement.children).filter((c) => c.tagName === node!.tagName)
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`
    }
    parts.unshift(part)
    node = node.parentElement
  }
  return parts.join(' > ')
}

function elementInfo(el: Element): FeedbackElementInfo {
  const text = (el as HTMLElement).innerText?.replace(/\s+/g, ' ').trim().slice(0, 200)
  return {
    selector: cssPath(el),
    tag: el.tagName.toLowerCase(),
    text: text || el.getAttribute('aria-label') || undefined,
    testId: el.getAttribute('data-testid') ?? undefined,
    role: el.getAttribute('role') ?? undefined,
    components: componentChain(el),
  }
}

function toRect(r: DOMRect): Rect {
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

// Komponenten, die am ehesten den ganzen Screen beschreiben (für die Inbox und die Analyse).
function screenHint(): string[] {
  const center = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)
  if (!center) return []
  return componentChain(center, 20)
    .filter((n) => /(Screen|Page|Flow|Dashboard|DashboardContent|Sheet|Settings|Detail|Overview|Index|Inbox)$|^Preview|Preview$/.test(n))
    .slice(0, 4)
}

function boundsOf(points: [number, number][]): Rect {
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

// ---------- Bild mit Markierungen ----------

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new window.Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Screenshot konnte nicht geladen werden'))
    img.src = src
  })
}

async function composeAnnotated(snapshot: Snapshot, markers: FeedbackMarker[], palette: Palette): Promise<string> {
  const img = await loadImage(snapshot.image)
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas nicht verfügbar')
  const s = img.naturalWidth / snapshot.viewport.w
  ctx.drawImage(img, 0, 0)
  ctx.lineWidth = 3 * s
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const m of markers) {
    ctx.strokeStyle = palette.critical
    if (m.kind === 'pen' && m.points?.length) {
      ctx.beginPath()
      m.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s)))
      ctx.stroke()
    } else if (m.kind === 'circle') {
      ctx.beginPath()
      ctx.ellipse((m.rect.x + m.rect.w / 2) * s, (m.rect.y + m.rect.h / 2) * s, (m.rect.w / 2) * s, (m.rect.h / 2) * s, 0, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      ctx.strokeRect(m.rect.x * s, m.rect.y * s, m.rect.w * s, m.rect.h * s)
    }
    // Nummer
    const r = 11 * s
    // Außen links oben an der Markierung, damit die Nummer nichts verdeckt.
    const cx = Math.max(r, m.rect.x * s - r + 2 * s)
    const cy = Math.max(r, m.rect.y * s - r + 2 * s)
    ctx.fillStyle = palette.critical
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = palette.textOnAccent
    ctx.font = `700 ${12 * s}px ${FONT_BOLD}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(m.n), cx, cy + 0.5 * s)
  }
  return canvas.toDataURL('image/png')
}

// ---------- Komponente ----------

export function FeedbackOverlay() {
  const pathname = usePathname()
  // App-Farben nur für den Screenshot-Hintergrund; das Werkzeug selbst nutzt seine eigene Optik.
  const appPalette = usePalette()
  const palette = TOOL
  const scheme = useColorScheme() === 'light' ? 'light' : 'dark'
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [tool, setTool] = useState<Tool>('element')
  const [markers, setMarkers] = useState<FeedbackMarker[]>([])
  const [hover, setHover] = useState<Hover | null>(null)
  const [hoverDepth, setHoverDepth] = useState(0)
  const [draft, setDraft] = useState<{ kind: 'pen' | 'circle'; points: [number, number][] } | null>(null)
  const [comment, setComment] = useState('')
  const [subject, setSubject] = useState('')
  const [browserOpen, setBrowserOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [author, setAuthor] = useState('')
  const [analyze, setAnalyze] = useState(false)
  const [message, setMessage] = useState('')
  const [panelOpen, setPanelOpen] = useState(true)
  const [viewportW, setViewportW] = useState(() => (typeof window === 'undefined' ? 1024 : window.innerWidth))
  const leafRef = useRef<Element | null>(null)
  const noteRefs = useRef<Map<number, HTMLTextAreaElement>>(new Map())
  const focusNewest = useRef(false)

  const wide = viewportW >= 760
  const hidden = pathname?.startsWith('/preview/feedback') || pathname?.startsWith('/preview/varianten')

  useEffect(() => {
    const el = document.createElement('div')
    el.setAttribute('data-feedback-overlay', '')
    document.body.appendChild(el)
    setHost(el)
    try {
      setAuthor(window.localStorage.getItem(AUTHOR_KEY) ?? '')
    } catch {
      // Speicher gesperrt (privater Modus)
    }
    const onResize = () => setViewportW(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      el.remove()
    }
  }, [])

  // Neue Antworten auf eigene Tickets: Zahl am Listen-Knopf (alle 20 s geprüft).
  useEffect(() => {
    if (hidden || browserOpen) return
    let alive = true
    const check = async () => {
      try {
        const list = await feedbackApi.list()
        if (alive) setUnreadCount(list.filter((t) => isMine(t, author) && hasUnread(t)).length)
      } catch {
        // Server gerade nicht erreichbar
      }
    }
    void check()
    const timer = setInterval(check, 20000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [hidden, browserOpen, author])

  const reset = useCallback(() => {
    setPhase('idle')
    setSnapshot(null)
    setMarkers([])
    setHover(null)
    setDraft(null)
    setComment('')
    setSubject('')
    setMessage('')
    setTool('element')
    setPanelOpen(true)
  }, [])

  // Esc bricht ab, Pfeil hoch/runter wählt beim Element-Werkzeug das Eltern-/Kindelement.
  useEffect(() => {
    if (phase !== 'annotate') return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return
      if (e.key === 'Escape') reset()
      if (tool === 'element' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        setHoverDepth((d) => Math.max(0, d + (e.key === 'ArrowUp' ? 1 : -1)))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, tool, reset])

  // Hover-Element nach Tiefe neu bestimmen (Pfeiltasten).
  useEffect(() => {
    const leaf = leafRef.current
    if (!leaf || tool !== 'element') return
    let el: Element = leaf
    for (let i = 0; i < hoverDepth && el.parentElement && el.parentElement !== document.body; i++) el = el.parentElement
    setHover({ el, rect: toRect(el.getBoundingClientRect()), label: componentChain(el, 1)[0] ?? el.tagName.toLowerCase() })
  }, [hoverDepth, tool])

  // Liste aller Rückmeldungen mit Verlauf und Variantenwahl (für alle; das Team hat dort einen Link zur Inbox).
  const openList = useCallback(() => setBrowserOpen(true), [])

  const start = useCallback(async () => {
    setPhase('capturing')
    setMessage('')
    try {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const image = await domToPng(document.body, {
        width: window.innerWidth,
        height: window.innerHeight,
        scale: dpr,
        backgroundColor: appPalette.background,
        filter: (node) => !(node instanceof Element && node.hasAttribute('data-feedback-overlay')),
        timeout: 15000,
        // Gescrollte Listen (RN-ScrollViews) so abbilden, wie sie gerade zu sehen sind,
        // sonst passen die Markierungen (Viewport-Koordinaten) nicht zum Bild.
        features: { restoreScrollPosition: true },
        // Falls die Seite selbst gescrollt ist (selten bei RN-Web), den Ausschnitt mitverschieben.
        // margin 0: sonst setzt der Klon den Standardrand des Browsers (8 px) und alles verrutscht.
        style: {
          margin: '0',
          ...(window.scrollX || window.scrollY ? { transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)` } : {}),
        },
      })
      setSnapshot({
        image,
        route: `${window.location.pathname}${window.location.search}`,
        url: window.location.href,
        title: document.title,
        viewport: { w: window.innerWidth, h: window.innerHeight, dpr },
        screenHint: screenHint(),
      })
      setPhase('annotate')
    } catch (e) {
      setMessage(`Screenshot fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`)
      setPhase('error')
    }
  }, [appPalette.background])

  const pickAt = useCallback((x: number, y: number): Element | null => {
    const stack = document.elementsFromPoint(x, y)
    return stack.find((el) => !el.closest('[data-feedback-overlay]') && el !== document.documentElement && el !== document.body) ?? null
  }, [])

  const addMarker = useCallback((m: Omit<FeedbackMarker, 'n'>) => {
    setMarkers((prev) => [...prev, { ...m, n: prev.length + 1 }])
    setPanelOpen(true)
    focusNewest.current = true
  }, [])

  // Nach einer neuen Markierung direkt ins Notizfeld springen.
  useLayoutEffect(() => {
    if (!focusNewest.current) return
    focusNewest.current = false
    noteRefs.current.get(markers.length)?.focus()
  }, [markers.length])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    // Kein Fokuswechsel/Maus-Ersatzereignis: sonst verliert das neue Notizfeld sofort den Fokus (Touch).
    e.preventDefault()
    const p: [number, number] = [e.clientX, e.clientY]
    if (tool === 'element') {
      const leaf = pickAt(e.clientX, e.clientY)
      if (!leaf) return
      let el: Element = leaf
      // Bei Touch gibt es kein Hover: dann zählt das angetippte Element mit der aktuellen Tiefe.
      for (let i = 0; i < hoverDepth && el.parentElement && el.parentElement !== document.body; i++) el = el.parentElement
      const target = hover && e.pointerType === 'mouse' ? hover.el : el
      addMarker({ kind: 'element', note: '', rect: toRect(target.getBoundingClientRect()), element: elementInfo(target) })
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDraft({ kind: tool, points: [p] })
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (tool === 'element') {
      if (e.pointerType !== 'mouse') return
      const leaf = pickAt(e.clientX, e.clientY)
      if (leaf !== leafRef.current) {
        leafRef.current = leaf
        if (hoverDepth !== 0) setHoverDepth(0)
        if (leaf) setHover({ el: leaf, rect: toRect(leaf.getBoundingClientRect()), label: componentChain(leaf, 1)[0] ?? leaf.tagName.toLowerCase() })
        else setHover(null)
      }
      return
    }
    if (!draft) return
    const p: [number, number] = [e.clientX, e.clientY]
    setDraft((d) => (d ? { ...d, points: d.kind === 'circle' ? [d.points[0], p] : [...d.points, p] } : d))
  }

  const onPointerUp = () => {
    if (!draft) return
    const rect = boundsOf(draft.points)
    if (rect.w > 6 || rect.h > 6) {
      if (draft.kind === 'pen') {
        // Punkte ausdünnen, damit das Ticket klein bleibt.
        const pts = draft.points.filter((_, i) => i % 2 === 0 || i === draft.points.length - 1)
        addMarker({ kind: 'pen', note: '', rect, points: pts })
      } else {
        addMarker({ kind: 'circle', note: '', rect })
      }
    }
    setDraft(null)
  }

  const removeMarker = (n: number) => {
    setMarkers((prev) => prev.filter((m) => m.n !== n).map((m, i) => ({ ...m, n: i + 1 })))
  }

  const save = async () => {
    if (!snapshot) return
    if (!markers.length && !comment.trim()) {
      setMessage('Markiere etwas oder schreib einen Kommentar.')
      return
    }
    setPhase('saving')
    setMessage('')
    try {
      const name = author.trim()
      try {
        window.localStorage.setItem(AUTHOR_KEY, name)
      } catch {
        // egal
      }
      const annotated = markers.length ? await composeAnnotated(snapshot, markers, palette) : undefined
      const hint = snapshot.screenHint.length ? `Screen: ${snapshot.screenHint.join(' › ')}` : ''
      const created = await feedbackApi.create({
        screenshot: snapshot.image,
        annotated,
        author: name,
        comment: comment.trim(),
        subject: subject.trim(),
        route: snapshot.route,
        url: snapshot.url,
        title: hint || snapshot.title,
        viewport: snapshot.viewport,
        scheme,
        markers,
        analyze,
      })
      rememberMine(created.id)
      setPhase('done')
      setTimeout(reset, 2200)
    } catch (e) {
      setMessage(`Speichern fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`)
      setPhase('annotate')
    }
  }

  const s = useMemo(() => styles(palette, wide, panelOpen), [palette, wide, panelOpen])

  if (!host || hidden) return null

  const overlay = (
    <>
      {(phase === 'idle' || phase === 'capturing' || phase === 'error') && (
        <div style={s.fabWrap}>
          {phase === 'error' && (
            <div style={s.toastError} role="alert">
              {message}
              <button type="button" style={s.linkButton} onClick={reset}>
                OK
              </button>
            </div>
          )}
          <div style={s.fabRow}>
            <button type="button" style={s.fabSecondary} onClick={openList} aria-label="Alle Rückmeldungen ansehen" title="Alle Rückmeldungen">
              <Icon name="list" color={FEEDBACK_PINK} />
              {unreadCount ? <span style={s.unreadDot}>{unreadCount}</span> : null}
            </button>
            <button type="button" style={s.fab} onClick={start} disabled={phase === 'capturing'} aria-label="Feedback geben" title="Feedback zu diesem Screen geben">
              <Icon name="chat" color={FEEDBACK_ON_PINK} />
              <span>{phase === 'capturing' ? 'Einfrieren …' : 'Feedback'}</span>
            </button>
          </div>
        </div>
      )}

      {(phase === 'annotate' || phase === 'saving') && snapshot && (
        <div style={s.layer}>
          {/* Fangfläche: blockiert die App und nimmt Klicks/Zeichnen entgegen */}
          <div
            style={{ ...s.capture, cursor: tool === 'element' ? 'crosshair' : 'cell' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => tool === 'element' && setHover(null)}
            onWheel={(e) => e.preventDefault()}
          />

          <svg style={s.svg} width="100%" height="100%">
            {tool === 'element' && hover && (
              <rect x={hover.rect.x} y={hover.rect.y} width={hover.rect.w} height={hover.rect.h} fill={palette.accentSoft} stroke={palette.accentText} strokeWidth={1.5} strokeDasharray="4 3" rx={4} />
            )}
            {markers.map((m) => (
              <MarkerShape key={m.n} marker={m} color={palette.critical} />
            ))}
            {draft?.kind === 'pen' && (
              <polyline points={draft.points.map((p) => p.join(',')).join(' ')} fill="none" stroke={palette.critical} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            )}
            {draft?.kind === 'circle' && draft.points.length > 1 && <MarkerShape marker={{ n: 0, kind: 'circle', note: '', rect: boundsOf(draft.points) }} color={palette.critical} />}
          </svg>

          {markers.map((m) => (
            <button
              key={m.n}
              type="button"
              style={{ ...s.badge, left: Math.max(0, m.rect.x - 20), top: Math.max(0, m.rect.y - 20) }}
              onClick={() => {
                setPanelOpen(true)
                setTimeout(() => noteRefs.current.get(m.n)?.focus(), 30)
              }}
              aria-label={`Markierung ${m.n}`}
            >
              {m.n}
            </button>
          ))}

          {tool === 'element' && hover && (
            <div style={{ ...s.hoverLabel, left: Math.min(hover.rect.x, viewportW - 220), top: hover.rect.y > 30 ? hover.rect.y - 26 : hover.rect.y + hover.rect.h + 4 }}>
              {hover.label}
              {wide && <span style={s.hoverHint}> · ↑ ↓ Ebene</span>}
            </div>
          )}

          <div style={s.frame} />

          {/* Werkzeugleiste */}
          <div style={s.toolbar}>
            <span style={s.toolbarTitle}>Feedback</span>
            <div style={s.segment}>
              {(
                [
                  ['element', 'Element', 'target'],
                  ['pen', 'Stift', 'pen'],
                  ['circle', 'Kreis', 'circle'],
                ] as const
              ).map(([value, label, icon]) => (
                <button key={value} type="button" style={tool === value ? s.segmentActive : s.segmentButton} onClick={() => setTool(value)} aria-pressed={tool === value}>
                  <Icon name={icon} color={tool === value ? palette.textOnAccent : palette.textSecondary} />
                  {wide && <span>{label}</span>}
                </button>
              ))}
            </div>
            <button type="button" style={s.iconButton} onClick={() => removeMarker(markers.length)} disabled={!markers.length} aria-label="Letzte Markierung entfernen" title="Rückgängig">
              <Icon name="undo" color={markers.length ? palette.textPrimary : palette.borderStrong} />
            </button>
            <button type="button" style={s.iconButton} onClick={() => setPanelOpen((o) => !o)} aria-label="Notizen ein- oder ausblenden" title="Notizen ein-/ausblenden">
              <Icon name="list" color={panelOpen ? palette.accentText : palette.textPrimary} />
            </button>
            <button type="button" style={s.iconButton} onClick={reset} aria-label="Abbrechen" title="Abbrechen (Esc)">
              <Icon name="close" color={palette.textPrimary} />
            </button>
          </div>

          {/* Notizen */}
          {panelOpen && (
            <div style={s.panel}>
              <div style={s.panelHead}>
                <div>
                  <div style={s.eyebrow}>{snapshot.screenHint[0] ?? 'Screen'}</div>
                  <div style={s.route}>{snapshot.route}</div>
                </div>
                <button type="button" style={s.linkButton} onClick={() => setPanelOpen(false)}>
                  Ausblenden
                </button>
              </div>

              <div style={s.panelBody}>
                {!markers.length && (
                  <div style={s.empty}>
                    {tool === 'element'
                      ? 'Klick auf ein Element im Screen, um es zu markieren.'
                      : tool === 'pen'
                        ? 'Zeichne mit gedrückter Maus oder dem Finger.'
                        : 'Zieh einen Kreis um die Stelle.'}
                  </div>
                )}
                {markers.map((m) => (
                  <div key={m.n} style={s.markerCard}>
                    <div style={s.markerHead}>
                      <span style={s.markerNumber}>{m.n}</span>
                      <span style={s.markerTitle}>
                        {m.kind === 'element' ? m.element?.components[0] ?? `<${m.element?.tag}>` : m.kind === 'pen' ? 'Zeichnung' : 'Kreis'}
                      </span>
                      <button type="button" style={s.iconButtonSmall} onClick={() => removeMarker(m.n)} aria-label={`Markierung ${m.n} entfernen`}>
                        <Icon name="close" size={14} color={palette.textSecondary} />
                      </button>
                    </div>
                    {m.element?.text && <div style={s.markerMeta}>{m.element.text.slice(0, 80)}</div>}
                    <textarea
                      ref={(el) => {
                        if (el) noteRefs.current.set(m.n, el)
                        else noteRefs.current.delete(m.n)
                      }}
                      style={s.textarea}
                      rows={2}
                      placeholder="Was fällt dir hier auf?"
                      value={m.note}
                      onChange={(e) => {
                        const value = e.target.value
                        setMarkers((prev) => prev.map((x) => (x.n === m.n ? { ...x, note: value } : x)))
                      }}
                    />
                  </div>
                ))}

                <label style={s.label}>
                  Titel (optional)
                  <input style={s.input} value={subject} maxLength={120} placeholder="z. B. Sonnen-Icon statt „Licht“" onChange={(e) => setSubject(e.target.value)} />
                </label>
                <label style={s.label}>
                  Allgemeiner Kommentar
                  <textarea style={s.textarea} rows={3} placeholder="Gesamteindruck, Ideen, …" value={comment} onChange={(e) => setComment(e.target.value)} />
                </label>
                <label style={s.label}>
                  Dein Name
                  <input style={s.input} value={author} placeholder="z. B. Alex" onChange={(e) => setAuthor(e.target.value)} />
                </label>
                {getTeamToken() ? (
                <label style={s.checkRow}>
                  <input type="checkbox" checked={analyze} onChange={(e) => setAnalyze(e.target.checked)} style={{ accentColor: palette.accent }} />
                  Direkt von Claude dem Code zuordnen lassen
                </label>
                ) : null}
                {message && <div style={s.error}>{message}</div>}
              </div>

              <div style={s.panelFoot}>
                <button type="button" style={s.secondaryButton} onClick={reset}>
                  Abbrechen
                </button>
                <button type="button" style={s.primaryButton} onClick={save} disabled={phase === 'saving'}>
                  {phase === 'saving' ? 'Speichert …' : `Senden${markers.length ? ` (${markers.length})` : ''}`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {browserOpen && (
        <FeedbackBrowser
          palette={palette}
          author={author}
          onAuthorChange={(name) => {
            setAuthor(name)
            try {
              window.localStorage.setItem(AUTHOR_KEY, name.trim())
            } catch {
              // egal
            }
          }}
          onClose={() => setBrowserOpen(false)}
        />
      )}

      {phase === 'done' && (
        <div style={s.fabWrap}>
          <div style={s.toastSuccess} role="status">
            <Icon name="check" color={palette.success} />
            Danke! Dein Feedback ist gespeichert.
          </div>
        </div>
      )}
    </>
  )

  return createPortal(overlay, host)
}

// ---------- Teile ----------

function MarkerShape({ marker: m, color }: { marker: FeedbackMarker; color: string }) {
  if (m.kind === 'pen' && m.points) {
    return <polyline points={m.points.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
  }
  if (m.kind === 'circle') {
    return <ellipse cx={m.rect.x + m.rect.w / 2} cy={m.rect.y + m.rect.h / 2} rx={m.rect.w / 2} ry={m.rect.h / 2} fill="none" stroke={color} strokeWidth={3} />
  }
  return <rect x={m.rect.x} y={m.rect.y} width={m.rect.w} height={m.rect.h} fill="none" stroke={color} strokeWidth={2.5} rx={4} />
}

type IconName = 'chat' | 'target' | 'pen' | 'circle' | 'undo' | 'close' | 'list' | 'check'

function Icon({ name, color, size = 18 }: { name: IconName; color: string; size?: number }) {
  const common = { fill: 'none', stroke: color, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden style={{ flexShrink: 0 }}>
      {name === 'chat' && <path {...common} d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />}
      {name === 'target' && (
        <>
          <rect {...common} x="4" y="4" width="16" height="16" rx="3" strokeDasharray="3 3" />
          <path {...common} d="M12 9v6M9 12h6" />
        </>
      )}
      {name === 'pen' && <path {...common} d="M4 20l4-1 11-11-3-3L5 16l-1 4ZM14 6l3 3" />}
      {name === 'circle' && <ellipse {...common} cx="12" cy="12" rx="8.5" ry="7" />}
      {name === 'undo' && <path {...common} d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2" />}
      {name === 'close' && <path {...common} d="M6 6l12 12M18 6 6 18" />}
      {name === 'list' && <path {...common} d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />}
      {name === 'check' && <path {...common} d="m5 12 5 5 9-10" />}
    </svg>
  )
}

// ---------- Stile (nur Theme-Farben) ----------

function styles(p: Palette, wide: boolean, panelOpen: boolean) {
  const button: CSSProperties = {
    fontFamily: FONT,
    fontSize: 14,
    border: 'none',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  }
  const panelW = 340
  return {
    fabRow: { display: 'flex', gap: 8, alignItems: 'center' } as CSSProperties,
    unreadDot: { position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px', background: FEEDBACK_PINK, color: FEEDBACK_ON_PINK, fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', boxShadow: `0 0 0 2px ${FEEDBACK_ON_PINK}` } as CSSProperties,
    fabSecondary: { ...button, position: 'relative', width: 40, height: 40, borderRadius: TOOL_RADIUS, padding: 0, background: p.surfaceElevated, boxShadow: `0 6px 20px ${p.overlay}, 0 0 0 2px ${FEEDBACK_PINK}` } as CSSProperties,
    fabWrap: { position: 'fixed', right: 16, bottom: 104, zIndex: 2147483000, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, fontFamily: FONT } as CSSProperties,
    fab: { ...button, height: 40, padding: '0 14px 0 12px', borderRadius: TOOL_RADIUS, background: FEEDBACK_PINK, color: FEEDBACK_ON_PINK, fontFamily: FONT_BOLD, fontWeight: 700, boxShadow: `0 6px 20px ${p.overlay}, 0 0 0 2px ${FEEDBACK_ON_PINK}` } as CSSProperties,
    toastSuccess: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: TOOL_RADIUS, background: p.surfaceElevated, color: p.textPrimary, border: `1px solid ${p.border}`, fontSize: 14, boxShadow: `0 6px 20px ${p.overlay}` } as CSSProperties,
    toastError: { display: 'flex', alignItems: 'center', gap: 10, maxWidth: 320, padding: '10px 14px', borderRadius: TOOL_RADIUS, background: p.criticalSoft, color: p.criticalText, border: `1px solid ${p.critical}`, fontSize: 13 } as CSSProperties,
    layer: { position: 'fixed', inset: 0, zIndex: 2147483000, fontFamily: FONT, color: p.textPrimary } as CSSProperties,
    capture: { position: 'absolute', inset: 0, touchAction: 'none', background: 'transparent' } as CSSProperties,
    svg: { position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible' } as CSSProperties,
    frame: { position: 'absolute', inset: 0, pointerEvents: 'none', boxShadow: `inset 0 0 0 3px ${p.accent}` } as CSSProperties,
    badge: { ...button, position: 'absolute', width: 22, height: 22, borderRadius: 11, background: p.critical, color: p.textOnAccent, fontFamily: FONT_BOLD, fontWeight: 700, fontSize: 12, padding: 0 } as CSSProperties,
    hoverLabel: { position: 'absolute', pointerEvents: 'none', padding: '3px 8px', borderRadius: 6, background: p.surfaceElevated, border: `1px solid ${p.borderStrong}`, color: p.accentText, fontSize: 12, whiteSpace: 'nowrap', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' } as CSSProperties,
    hoverHint: { color: p.textSecondary } as CSSProperties,
    toolbar: {
      position: 'absolute',
      top: 12,
      left: wide && panelOpen ? `calc(50% - ${panelW / 2}px)` : '50%',
      transform: 'translateX(-50%)',
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      padding: 6,
      paddingLeft: 14,
      borderRadius: TOOL_RADIUS,
      background: p.surfaceElevated,
      border: `1px solid ${p.borderStrong}`,
      boxShadow: `0 10px 30px ${p.overlay}`,
      whiteSpace: 'nowrap',
    } as CSSProperties,
    toolbarTitle: { fontFamily: FONT_BOLD, fontWeight: 700, fontSize: 14, marginRight: 4, display: wide ? 'inline' : 'none' } as CSSProperties,
    segment: { display: 'flex', gap: 2, padding: 3, borderRadius: TOOL_RADIUS, background: p.surface } as CSSProperties,
    segmentButton: { ...button, height: 32, padding: wide ? '0 12px' : '0 10px', borderRadius: TOOL_RADIUS, background: 'transparent', color: p.textSecondary } as CSSProperties,
    segmentActive: { ...button, height: 32, padding: wide ? '0 12px' : '0 10px', borderRadius: TOOL_RADIUS, background: p.accent, color: p.textOnAccent } as CSSProperties,
    iconButton: { ...button, width: 36, height: 36, borderRadius: 18, background: 'transparent', padding: 0 } as CSSProperties,
    iconButtonSmall: { ...button, width: 24, height: 24, borderRadius: 12, background: 'transparent', padding: 0, marginLeft: 'auto' } as CSSProperties,
    panel: {
      position: 'absolute',
      display: 'flex',
      flexDirection: 'column',
      background: p.surface,
      border: `1px solid ${p.borderStrong}`,
      boxShadow: `0 10px 40px ${p.overlay}`,
      ...(wide
        ? { top: 12, right: 12, bottom: 12, width: panelW, borderRadius: TOOL_RADIUS }
        : { left: 8, right: 8, bottom: 8, maxHeight: '55vh', borderRadius: TOOL_RADIUS }),
    } as CSSProperties,
    panelHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, padding: '16px 16px 10px', borderBottom: `1px solid ${p.border}` } as CSSProperties,
    eyebrow: { fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase', color: p.accentText, fontFamily: FONT_BOLD, fontWeight: 700 } as CSSProperties,
    route: { fontSize: 13, color: p.textSecondary, marginTop: 2, wordBreak: 'break-all' } as CSSProperties,
    panelBody: { flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } as CSSProperties,
    empty: { fontSize: 14, color: p.textSecondary, padding: '12px 14px', borderRadius: TOOL_RADIUS, border: `1px dashed ${p.borderStrong}` } as CSSProperties,
    markerCard: { display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderRadius: TOOL_RADIUS, background: p.surfaceElevated } as CSSProperties,
    markerHead: { display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
    markerNumber: { width: 22, height: 22, borderRadius: 11, background: p.critical, color: p.textOnAccent, fontFamily: FONT_BOLD, fontWeight: 700, fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } as CSSProperties,
    markerTitle: { fontFamily: FONT_BOLD, fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
    markerMeta: { fontSize: 12, color: p.textSecondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
    label: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: p.textSecondary } as CSSProperties,
    textarea: { fontFamily: FONT, fontSize: 14, color: p.textPrimary, background: p.background, border: `1px solid ${p.borderStrong}`, borderRadius: 10, padding: '8px 10px', resize: 'vertical', outlineColor: p.accent } as CSSProperties,
    input: { fontFamily: FONT, fontSize: 14, color: p.textPrimary, background: p.background, border: `1px solid ${p.borderStrong}`, borderRadius: 10, padding: '8px 10px', outlineColor: p.accent } as CSSProperties,
    checkRow: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: p.textSecondary, cursor: 'pointer' } as CSSProperties,
    error: { fontSize: 13, color: p.criticalText, background: p.criticalSoft, padding: '8px 10px', borderRadius: 10 } as CSSProperties,
    panelFoot: { display: 'flex', gap: 8, padding: 12, borderTop: `1px solid ${p.border}` } as CSSProperties,
    primaryButton: { ...button, flex: 1, height: 44, borderRadius: TOOL_RADIUS, background: p.accent, color: p.textOnAccent, fontFamily: FONT_BOLD, fontWeight: 700 } as CSSProperties,
    secondaryButton: { ...button, height: 44, padding: '0 16px', borderRadius: TOOL_RADIUS, background: 'transparent', color: p.textPrimary, border: `1px solid ${p.borderStrong}` } as CSSProperties,
    linkButton: { ...button, background: 'transparent', color: p.accentText, padding: 0, fontSize: 13 } as CSSProperties,
  }
}
