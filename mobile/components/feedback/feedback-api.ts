// Gemeinsame Typen und Adresse des Feedback-Servers (feedback/, pm2 planty-feedback).
// Nur in der Web-Vorschau im Einsatz.

export type FeedbackStatus = 'neu' | 'in_arbeit' | 'erledigt' | 'verworfen'
export type MarkerKind = 'element' | 'pen' | 'circle'

export type FeedbackElementInfo = {
  selector: string
  tag: string
  text?: string
  testId?: string
  role?: string
  components: string[]
}

export type FeedbackMarker = {
  n: number
  kind: MarkerKind
  note: string
  rect: { x: number; y: number; w: number; h: number }
  points?: [number, number][]
  element?: FeedbackElementInfo
}

export type FeedbackAnalysis = {
  status: 'wartet' | 'läuft' | 'fertig' | 'fehler'
  text?: string
  error?: string
  startedAt: string
  finishedAt?: string
}

export type FeedbackThreadMessage = {
  id: string
  at: string
  from: 'tester' | 'team'
  author: string
  kind: 'text' | 'variants' | 'choice' | 'done'
  text?: string
  variants?: { id: string; label: string; image: string }[]
  choice?: string
  image?: string
}

export type FeedbackJob = {
  status: 'wartet' | 'läuft' | 'fertig' | 'fehler'
  startedAt: string
  finishedAt?: string
  step?: string
  error?: string
  summary?: string
  note?: string
  variants?: { id: string; label: string; description?: string; image: string }[]
  choice?: string
  image?: string
  diffStat?: string
}

export type FeedbackTicket = {
  id: string
  createdAt: string
  updatedAt: string
  status: FeedbackStatus
  author: string
  comment: string
  route: string
  url: string
  title?: string
  subject?: string
  viewport: { w: number; h: number; dpr: number }
  scheme?: string
  markers: FeedbackMarker[]
  hasAnnotated: boolean
  analysis?: FeedbackAnalysis
  thread: FeedbackThreadMessage[]
  jobs?: { variants?: FeedbackJob; implement?: FeedbackJob }
}

// Team-Schlüssel (nur Hannes' Inbox): erlaubt Claude-Aufträge, Status und Team-Antworten.
const TEAM_KEY = 'callgreen-feedback-team-token'

export function getTeamToken(): string {
  try {
    return typeof window === 'undefined' ? '' : (window.localStorage.getItem(TEAM_KEY) ?? '')
  } catch {
    return ''
  }
}

export function setTeamToken(token: string) {
  try {
    window.localStorage.setItem(TEAM_KEY, token.trim())
  } catch {
    // Speicher gesperrt
  }
}

// Über `tailscale serve` (https) liegt der Server unter /fb-api am selben Ursprung.
// Beim direkten Aufruf über http://<host>:8099 läuft er auf Port 8098 desselben Hosts.
export function feedbackApiBase(): string {
  if (typeof window === 'undefined') return '/fb-api'
  const { protocol, hostname, port } = window.location
  if (port && port !== '443' && port !== '80') return `${protocol}//${hostname}:8098/fb-api`
  return '/fb-api'
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${feedbackApiBase()}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(getTeamToken() ? { 'x-team-token': getTeamToken() } : {}), ...(init?.headers ?? {}) },
  })
  if (!res.ok) {
    let message = `Fehler ${res.status}`
    try {
      const body = (await res.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // Antwort ohne JSON
    }
    throw new Error(message)
  }
  return (await res.json()) as T
}

export const feedbackApi = {
  list: () => request<{ tickets: FeedbackTicket[] }>('/tickets').then((r) => r.tickets),
  get: (id: string) => request<FeedbackTicket>(`/tickets/${id}`),
  create: (payload: Record<string, unknown>) =>
    request<{ id: string }>('/tickets', { method: 'POST', body: JSON.stringify(payload) }),
  setStatus: (id: string, status: FeedbackStatus) =>
    request<FeedbackTicket>(`/tickets/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  reply: (id: string, payload: { author: string; text?: string; choice?: string }) =>
    request<FeedbackTicket>(`/tickets/${id}/messages`, { method: 'POST', body: JSON.stringify(payload) }),
  buildVariants: (id: string, note?: string) => request<{ ok: boolean }>(`/tickets/${id}/variants`, { method: 'POST', body: JSON.stringify({ note }) }),
  publishVariants: (id: string, text?: string) => request<FeedbackTicket>(`/tickets/${id}/variants/publish`, { method: 'POST', body: JSON.stringify({ text }) }),
  implement: (id: string, note?: string) => request<{ ok: boolean }>(`/tickets/${id}/implement`, { method: 'POST', body: JSON.stringify({ note }) }),
  markDone: (id: string, text?: string) => request<FeedbackTicket>(`/tickets/${id}/done`, { method: 'POST', body: JSON.stringify({ text }) }),
  teamMessage: (id: string, text: string) => request<FeedbackTicket>(`/tickets/${id}/team-message`, { method: 'POST', body: JSON.stringify({ text }) }),
  analyze: (id: string) => request<{ ok: boolean }>(`/tickets/${id}/analyze`, { method: 'POST' }),
  imageUrl: (id: string, kind: 'shot' | 'annotated') => `${feedbackApiBase()}/tickets/${id}/${kind}.png`,
}

// Bild aus dem Ticketordner (z. B. Varianten-Screenshots), Pfad relativ zum Ticket.
export function feedbackFileUrl(id: string, file: string) {
  return `${feedbackApiBase()}/tickets/${id}/files/${file.split('/').map(encodeURIComponent).join('/')}`
}

// Anzeigename eines Tickets: Titel des Testers, sonst „Ohne Titel“.
export function ticketSubject(t: Pick<FeedbackTicket, 'subject'>) {
  return t.subject?.trim() || 'Ohne Titel'
}

// Screen, auf dem das Feedback entstand („Screen: A › B“ → „A“, ohne Dateizusatz).
export function ticketScreen(t: Pick<FeedbackTicket, 'title' | 'route'>) {
  return t.title?.replace(/^Screen: /, '').split(' › ')[0].replace(/\(.*\)$/, '') || t.route
}

// --- Pro Browser: eigene Tickets und gelesene Antworten (nur Komfort, kein Login) ---
const MINE_KEY = 'callgreen-feedback-mine'
const SEEN_KEY = 'callgreen-feedback-seen'

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Speicher gesperrt
  }
}

export function rememberMine(id: string) {
  const ids = readJson<string[]>(MINE_KEY, [])
  if (!ids.includes(id)) writeJson(MINE_KEY, [...ids, id].slice(-200))
}

export function isMine(t: Pick<FeedbackTicket, 'id' | 'author'>, author: string) {
  return readJson<string[]>(MINE_KEY, []).includes(t.id) || (!!author.trim() && t.author === author.trim())
}

// Zeitpunkt der neuesten Team-Antwort.
export function lastTeamAt(t: FeedbackTicket) {
  return [...t.thread].reverse().find((m) => m.from === 'team')?.at
}

export function hasUnread(t: FeedbackTicket) {
  const last = lastTeamAt(t)
  if (!last) return false
  const seen = readJson<Record<string, string>>(SEEN_KEY, {})[t.id]
  return !seen || seen < last
}

export function markSeen(t: FeedbackTicket) {
  const last = lastTeamAt(t)
  if (!last) return
  const seen = readJson<Record<string, string>>(SEEN_KEY, {})
  if (seen[t.id] === last) return
  writeJson(SEEN_KEY, { ...seen, [t.id]: last })
}

export const STATUS_LABEL: Record<FeedbackStatus, string> = {
  neu: 'Neu',
  in_arbeit: 'In Arbeit',
  erledigt: 'Erledigt',
  verworfen: 'Verworfen',
}
