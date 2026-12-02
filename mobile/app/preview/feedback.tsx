import { feedbackApi, feedbackFileUrl, type FeedbackJob, type FeedbackStatus, type FeedbackTicket, getTeamToken, setTeamToken, STATUS_LABEL, ticketScreen, ticketSubject } from '@/components/feedback/feedback-api'
import { HeaderIconButton } from '@/components/screens/detail-header'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { ScreenHeader } from '@/components/ui/screen-header'
import { SectionLabel } from '@/components/ui/section-label'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { TextField } from '@/components/ui/text-field'
import { Ionicons } from '@expo/vector-icons'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Image, Platform, ScrollView, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Spinner, Text, useTheme, XStack, YStack } from 'tamagui'

// Feedback-Inbox: alle Tickets aus dem Feedback-Overlay der Vorschau.
// Liste links (bzw. oben), Detail mit Screenshot, Markierungen, Status und Claude-Analyse.

type Filter = 'offen' | 'erledigt' | 'alle'

const STATUS_TONE: Record<FeedbackStatus, BadgeTone> = {
  neu: 'accent',
  in_arbeit: 'warning',
  erledigt: 'success',
  verworfen: 'neutral',
}

const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as FeedbackStatus[]).map((value) => ({ value, label: STATUS_LABEL[value] }))

function formatTime(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return `Heute, ${time}`
  return `${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}, ${time}`
}

// Nur App-interne Pfade öffnen (Schutz gegen manipulierte Tickets).
function isAppPath(route: string) {
  return route.startsWith('/') && !route.startsWith('//') && !route.startsWith('/\\')
}

// Festbreitenschrift für Code und Tabellen in der Analyse.
const MONO = Platform.select({ web: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', ios: 'Menlo', default: 'monospace' })

// Titel des Testers, sonst „Ohne Titel“; der Screen steht darunter.
const ticketTitle = ticketSubject

export default function FeedbackInbox() {
  const params = useLocalSearchParams<{ id?: string; token?: string }>()
  const router = useRouter()
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const wide = width >= 980
  const [tickets, setTickets] = useState<FeedbackTicket[] | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('offen')
  const selectedId = typeof params.id === 'string' && params.id ? params.id : undefined
  const [hasToken, setHasToken] = useState(false)
  const [tokenInput, setTokenInput] = useState('')

  // Team-Schlüssel einmalig per ?token=… übernehmen und aus der Adresse entfernen.
  useEffect(() => {
    if (typeof params.token === 'string' && params.token) {
      setTeamToken(params.token)
      if (Platform.OS === 'web') {
        const url = new URL(window.location.href)
        url.searchParams.delete('token')
        window.history.replaceState(null, '', url.toString())
      }
    }
    setHasToken(!!getTeamToken())
  }, [params.token])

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
  }, [load])

  // Solange eine Analyse läuft, regelmäßig nachladen; sonst alle 30 s für neue Tickets.
  const busy = (s?: string) => s === 'läuft' || s === 'wartet'
  const anyRunning = tickets?.some((t) => busy(t.analysis?.status) || busy(t.jobs?.variants?.status) || busy(t.jobs?.implement?.status)) ?? false
  useEffect(() => {
    const timer = setInterval(() => void load(), anyRunning ? 3000 : 30000)
    return () => clearInterval(timer)
  }, [anyRunning, load])

  const visible = useMemo(() => {
    if (!tickets) return []
    if (filter === 'alle') return tickets
    if (filter === 'erledigt') return tickets.filter((t) => t.status === 'erledigt' || t.status === 'verworfen')
    return tickets.filter((t) => t.status === 'neu' || t.status === 'in_arbeit')
  }, [tickets, filter])

  const openCount = tickets?.filter((t) => t.status === 'neu' || t.status === 'in_arbeit').length ?? 0
  const selected = tickets?.find((t) => t.id === selectedId)

  const select = (id?: string) => router.setParams({ id: id ?? '' })

  const patchLocal = (next: FeedbackTicket) => setTickets((prev) => prev?.map((t) => (t.id === next.id ? next : t)) ?? prev)

  const list = (
    <YStack gap="$12">
      <ScreenHeader
        eyebrow="Vorschau"
        title="Feedback"
        subtitle={tickets ? `${openCount} offen · ${tickets.length} gesamt` : 'Lädt …'}
        withMenu={false}
        onBack={() => router.push('/preview' as Href)}
      />
      {!hasToken ? (
        <Card>
          <Text fontFamily="$body" fontSize={14} lineHeight="$4" color="$textSecondary">
            Ohne Team-Schlüssel kannst du nur lesen. Den Schlüssel findest du auf dem Server in ~/planty-feedback-data/team-token.
          </Text>
          <TextField label="Team-Schlüssel" value={tokenInput} onChangeText={setTokenInput} placeholder="Schlüssel einfügen" autoCapitalize="none" />
          <Button
            variant="secondary"
            disabled={tokenInput.trim().length < 32}
            onPress={() => {
              setTeamToken(tokenInput)
              setHasToken(true)
              setTokenInput('')
            }}
          >
            Speichern
          </Button>
        </Card>
      ) : null}
      <SegmentedControl<Filter>
        options={[
          { value: 'offen', label: 'Offen' },
          { value: 'erledigt', label: 'Erledigt' },
          { value: 'alle', label: 'Alle' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {error ? (
        <Card>
          <Text fontFamily="$body" fontSize={14} color="$criticalText">
            Feedback-Server nicht erreichbar: {error}
          </Text>
          <Button variant="secondary" onPress={() => void load()}>
            Erneut versuchen
          </Button>
        </Card>
      ) : null}
      {!tickets && !error ? <Spinner color="$accentText" /> : null}
      {tickets && !visible.length ? (
        <EmptyState
          icon="chatbubbles-outline"
          title={filter === 'offen' ? 'Nichts offen' : 'Noch kein Feedback'}
          text="Feedback entsteht über den Knopf „Feedback“ unten rechts auf jedem Vorschau-Screen."
        />
      ) : null}
      {visible.map((t) => (
        <TicketRow key={t.id} ticket={t} active={t.id === selectedId} onPress={() => select(t.id)} />
      ))}
    </YStack>
  )

  const detail = selected ? (
    <TicketDetail ticket={selected} onBack={wide ? undefined : () => select(undefined)} onChange={patchLocal} wide={wide} />
  ) : wide ? (
    <YStack alignItems="center" paddingTop={120} paddingHorizontal="$32">
      <EmptyState icon="images-outline" title="Ticket auswählen" text="Links ein Feedback antippen, um Screenshot, Markierungen und Analyse zu sehen." />
    </YStack>
  ) : null

  return (
    <YStack flex={1} backgroundColor="$background" paddingTop={insets.top}>
      {wide ? (
        <XStack flex={1}>
          <ScrollView style={{ width: 400, flexGrow: 0 }} contentContainerStyle={{ padding: 16 }}>
            {list}
          </ScrollView>
          <YStack width={1} backgroundColor="$border" />
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24 }}>
            {detail}
          </ScrollView>
        </XStack>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16 }}>{selected ? detail : list}</ScrollView>
      )}
    </YStack>
  )
}

function TicketRow({ ticket: t, active, onPress }: { ticket: FeedbackTicket; active: boolean; onPress: () => void }) {
  const theme = useTheme()
  return (
    <XStack
      role="button"
      onPress={onPress}
      gap="$12"
      padding="$12"
      borderRadius="$16"
      borderWidth={1}
      borderColor={active ? '$accent' : '$border'}
      backgroundColor={active ? '$accentSoft' : '$surface hover:$surfaceElevated press:$surfaceElevated'}
    >
      <YStack width={56} height={96} borderRadius="$8" overflow="hidden" backgroundColor="$surfaceElevated">
        <Image source={{ uri: feedbackApi.imageUrl(t.id, t.hasAnnotated ? 'annotated' : 'shot') }} style={{ width: 56, height: 96 }} resizeMode="cover" />
      </YStack>
      <YStack flex={1} gap="$4" minWidth={0}>
        <XStack alignItems="center" gap="$8">
          <Text flex={1} fontFamily="$body" fontWeight="700" fontSize={15} color="$textPrimary" numberOfLines={1}>
            {ticketTitle(t)}
          </Text>
          <Badge tone={STATUS_TONE[t.status]} label={STATUS_LABEL[t.status]} />
        </XStack>
        <Text fontFamily="$body" fontSize={12} color="$textSecondary" numberOfLines={1}>
          {t.author} · {formatTime(t.createdAt)} · {ticketScreen(t)}
        </Text>
        <Text fontFamily="$body" fontSize={13} color="$textPrimary" numberOfLines={2}>
          {t.comment || t.markers.find((m) => m.note)?.note || 'Ohne Text'}
        </Text>
        <XStack gap="$12" alignItems="center" marginTop="$4">
          <XStack gap="$4" alignItems="center">
            <Ionicons name="locate-outline" size={13} color={theme.textSecondary?.val} />
            <Text fontFamily="$body" fontSize={12} color="$textSecondary">
              {t.markers.length}
            </Text>
          </XStack>
          {t.analysis ? (
            <XStack gap="$4" alignItems="center">
              <Ionicons name="sparkles-outline" size={13} color={t.analysis.status === 'fehler' ? theme.critical?.val : theme.accentText?.val} />
              <Text fontFamily="$body" fontSize={12} color={t.analysis.status === 'fehler' ? '$critical' : '$accentText'}>
                {t.analysis.status === 'wartet' ? 'Analyse wartet' : t.analysis.status === 'läuft' ? 'Analyse läuft' : t.analysis.status === 'fertig' ? 'Analysiert' : 'Analyse fehlgeschlagen'}
              </Text>
            </XStack>
          ) : null}
        </XStack>
      </YStack>
    </XStack>
  )
}

function TicketDetail({ ticket: t, onBack, onChange, wide }: { ticket: FeedbackTicket; onBack?: () => void; onChange: (t: FeedbackTicket) => void; wide: boolean }) {
  const router = useRouter()
  const theme = useTheme()
  const [showAnnotated, setShowAnnotated] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setShowAnnotated(true)
    setError('')
  }, [t.id])

  const ratio = t.viewport.w && t.viewport.h ? t.viewport.h / t.viewport.w : 2
  const imageWidth = Math.min(wide ? 380 : 340, t.viewport.w || 380)

  const setStatus = async (status: FeedbackStatus) => {
    try {
      onChange(await feedbackApi.setStatus(t.id, status))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const analyze = async () => {
    setBusy(true)
    setError('')
    try {
      await feedbackApi.analyze(t.id)
      onChange({ ...t, analysis: { status: 'läuft', startedAt: new Date().toISOString() } })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const image = (
    <YStack gap="$8" alignItems={wide ? 'flex-start' : 'center'}>
      <YStack width={imageWidth} height={imageWidth * ratio} borderRadius="$16" overflow="hidden" borderWidth={1} borderColor="$border" backgroundColor="$surfaceElevated">
        <Image
          source={{ uri: feedbackApi.imageUrl(t.id, showAnnotated && t.hasAnnotated ? 'annotated' : 'shot') }}
          style={{ width: imageWidth, height: imageWidth * ratio }}
          resizeMode="contain"
          accessibilityLabel="Screenshot zum Feedback"
        />
      </YStack>
      {t.hasAnnotated ? (
        <XStack width={imageWidth}>
          <SegmentedControl<'mit' | 'ohne'>
            options={[
              { value: 'mit', label: 'Markiert' },
              { value: 'ohne', label: 'Original' },
            ]}
            value={showAnnotated ? 'mit' : 'ohne'}
            onChange={(v) => setShowAnnotated(v === 'mit')}
          />
        </XStack>
      ) : null}
    </YStack>
  )

  const head = (
    <YStack gap="$8">
      <XStack alignItems="center" gap="$12">
        {onBack ? <HeaderIconButton icon="chevron-back" label="Zurück zur Liste" onPress={onBack} /> : null}
        <YStack flex={1} minWidth={0}>
          <Text fontFamily="$body" fontWeight="700" fontSize={22} color="$textPrimary" numberOfLines={2}>
            {ticketTitle(t)}
          </Text>
          <Text fontFamily="$body" fontSize={13} color="$textSecondary">
            {t.author} · {formatTime(t.createdAt)} · {ticketScreen(t)} · {t.viewport.w}×{t.viewport.h} · {t.scheme === 'light' ? 'Hell' : 'Dunkel'}
          </Text>
        </YStack>
      </XStack>
      <XStack
        role="link"
        onPress={() => router.push((isAppPath(t.route) ? t.route : '/preview') as Href)}
        alignSelf="flex-start"
        gap="$6"
        alignItems="center"
        paddingVertical="$4"
      >
        <Text fontFamily="$body" fontSize={13} color="$accentText">
          {t.route}
        </Text>
        <Ionicons name="open-outline" size={13} color={theme.accentText?.val} />
      </XStack>
    </YStack>
  )

  const info = (
    <YStack flex={wide ? 1 : undefined} gap="$16" minWidth={0}>
      <YStack gap="$8">
        <SectionLabel>Status</SectionLabel>
        <SegmentedControl<FeedbackStatus> options={STATUS_OPTIONS} value={t.status} onChange={(s) => void setStatus(s)} />
      </YStack>

      {t.comment ? (
        <YStack gap="$8">
          <SectionLabel>Kommentar</SectionLabel>
          <Card>
            <Text fontFamily="$body" fontSize={15} lineHeight="$5" color="$textPrimary">
              {t.comment}
            </Text>
          </Card>
        </YStack>
      ) : null}

      {t.markers.length ? (
        <YStack gap="$8">
          <SectionLabel>Markierungen</SectionLabel>
          {t.markers.map((m) => (
            <Card key={m.n}>
              <XStack gap="$12" alignItems="flex-start">
                <YStack width={24} height={24} borderRadius="$999" backgroundColor="$critical" alignItems="center" justifyContent="center">
                  <Text fontFamily="$body" fontWeight="700" fontSize={12} color="$textOnAccent">
                    {m.n}
                  </Text>
                </YStack>
                <YStack flex={1} gap="$6" minWidth={0}>
                  <Text fontFamily="$body" fontSize={15} lineHeight="$5" color={m.note ? '$textPrimary' : '$textSecondary'}>
                    {m.note || 'Ohne Notiz'}
                  </Text>
                  {m.element ? (
                    <YStack gap="$4">
                      {m.element.components.length ? (
                        <Text fontFamily="$body" fontSize={12} color="$accentText">
                          {m.element.components.slice(0, 5).join(' ‹ ')}
                        </Text>
                      ) : null}
                      {m.element.text ? (
                        <Text fontFamily="$body" fontSize={12} color="$textSecondary" numberOfLines={2}>
                          {m.element.text}
                        </Text>
                      ) : null}
                      <Text fontFamily="$body" fontSize={11} color="$textSecondary" numberOfLines={2}>
                        {m.element.selector}
                      </Text>
                    </YStack>
                  ) : (
                    <Text fontFamily="$body" fontSize={12} color="$textSecondary">
                      {m.kind === 'pen' ? 'Zeichnung' : 'Kreis'} bei {Math.round(m.rect.x)}, {Math.round(m.rect.y)}
                    </Text>
                  )}
                </YStack>
              </XStack>
            </Card>
          ))}
        </YStack>
      ) : null}

      {t.thread?.length ? (
        <YStack gap="$8">
          <SectionLabel>Verlauf</SectionLabel>
          {t.thread.map((m) => (
            <Card key={m.id}>
              <Text fontFamily="$body" fontSize={12} color="$textSecondary">
                {m.author} · {formatTime(m.at)} · {m.kind === 'variants' ? 'Varianten' : m.kind === 'choice' ? 'Auswahl' : m.kind === 'done' ? 'Eingebaut' : 'Nachricht'}
              </Text>
              {m.kind === 'choice' ? (
                <Text fontFamily="$body" fontWeight="700" fontSize={15} color="$accentText">
                  Gewählt: {[...t.thread].reverse().find((x) => x.kind === 'variants')?.variants?.find((v) => v.id === m.choice)?.label ?? m.choice}
                </Text>
              ) : null}
              {m.text ? (
                <Text fontFamily="$body" fontSize={15} lineHeight="$5" color="$textPrimary">
                  {m.text}
                </Text>
              ) : null}
              {m.variants?.length ? (
                <Text fontFamily="$body" fontSize={13} color="$textSecondary">
                  {m.variants.map((v) => v.label).join(' · ')}
                </Text>
              ) : null}
            </Card>
          ))}
        </YStack>
      ) : null}

      <WorkflowBlock ticket={t} onChange={onChange} />

      <YStack gap="$8">
        <SectionLabel>Claude-Analyse</SectionLabel>
        <AnalysisBlock ticket={t} busy={busy} onAnalyze={() => void analyze()} />
        {error ? (
          <Text fontFamily="$body" fontSize={13} color="$criticalText">
            {error}
          </Text>
        ) : null}
      </YStack>
    </YStack>
  )

  return wide ? (
    <XStack gap="$24" alignItems="flex-start" maxWidth={1100}>
      {image}
      <YStack flex={1} gap="$16" minWidth={0}>
        {head}
        {info}
      </YStack>
    </XStack>
  ) : (
    <YStack gap="$16">
      {head}
      {image}
      {info}
    </YStack>
  )
}

function AnalysisBlock({ ticket: t, busy, onAnalyze }: { ticket: FeedbackTicket; busy: boolean; onAnalyze: () => void }) {
  const a = t.analysis
  if (a?.status === 'läuft' || a?.status === 'wartet') {
    return (
      <Card>
        <XStack gap="$12" alignItems="center">
          <Spinner color="$accentText" />
          <Text flex={1} fontFamily="$body" fontSize={14} color="$textSecondary">
            {a.status === 'wartet'
              ? 'Wartet, bis eine andere Analyse fertig ist.'
              : 'Claude sucht die passenden Stellen im Code. Das dauert meist ein bis drei Minuten.'}
          </Text>
        </XStack>
      </Card>
    )
  }
  return (
    <YStack gap="$12">
      {a?.status === 'fertig' && a.text ? (
        <Card>
          <Markdown text={a.text} />
        </Card>
      ) : null}
      {a?.status === 'fehler' ? (
        <Card>
          <Text fontFamily="$body" fontSize={13} color="$criticalText">
            {a.error ?? 'Analyse fehlgeschlagen.'}
          </Text>
        </Card>
      ) : null}
      <XStack alignSelf="flex-start">
        <Button variant={a ? 'secondary' : 'primary'} onPress={onAnalyze} loading={busy}>
          {a ? 'Neu analysieren' : 'Mit Claude analysieren'}
        </Button>
      </XStack>
    </YStack>
  )
}

// Schlichte Markdown-Darstellung für die Analyse: Überschriften, Listen, Fettdruck, Code.
function Markdown({ text }: { text: string }) {
  // Codeblöcke (```) zu einem Block zusammenfassen.
  const blocks: { code: boolean; table?: boolean; lines: string[] }[] = []
  let inCode = false
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('```')) {
      inCode = !inCode
      if (inCode) blocks.push({ code: true, lines: [] })
      continue
    }
    const last = blocks[blocks.length - 1]
    if (inCode && last?.code) {
      last.lines.push(line)
      continue
    }
    // Tabellenzeilen (| a | b |) als Festbreitenblock, Trennzeile (|---|) weglassen.
    if (line.trim().startsWith('|')) {
      if (/^\|[\s:|-]+\|?$/.test(line.trim())) continue
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/\*\*|`/g, ''))
      if (last?.table) last.lines.push(cells.join('  ·  '))
      else blocks.push({ code: true, table: true, lines: [cells.join('  ·  ')] })
      continue
    }
    blocks.push({ code: false, lines: [line] })
  }
  return (
    <YStack gap="$6">
      {blocks.map(({ code, lines }, i) => {
        if (code) {
          return (
            <YStack key={i} backgroundColor="$surfaceElevated" borderRadius="$8" padding="$12">
              <Text fontFamily={MONO} fontSize={12} lineHeight="$3" color="$accentText">
                {lines.join('\n')}
              </Text>
            </YStack>
          )
        }
        const line = lines[0]
        const trimmed = line.trim()
        if (!trimmed) return <YStack key={i} height={4} />
        const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed)
        if (heading) {
          const level = heading[1].length
          return (
            <Text key={i} fontFamily="$body" fontWeight="700" fontSize={level <= 1 ? 18 : level === 2 ? 16 : 14} color="$textPrimary" marginTop={i ? '$8' : 0}>
              {inline(heading[2])}
            </Text>
          )
        }
        const bullet = /^[-*]\s+(.*)$/.exec(trimmed)
        const indent = line.length - line.trimStart().length
        if (bullet) {
          return (
            <XStack key={i} gap="$8" paddingLeft={indent ? 16 : 0}>
              <Text fontFamily="$body" fontSize={14} color="$textSecondary">
                •
              </Text>
              <Text flex={1} fontFamily="$body" fontSize={14} lineHeight="$4" color="$textPrimary">
                {inline(bullet[1])}
              </Text>
            </XStack>
          )
        }
        return (
          <Text key={i} fontFamily="$body" fontSize={14} lineHeight="$4" color="$textPrimary">
            {inline(trimmed)}
          </Text>
        )
      })}
    </YStack>
  )
}

function inline(text: string) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean)
  return parts.map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <Text key={i} fontFamily={MONO} fontSize={12} color="$accentText" backgroundColor="$surfaceElevated">
          {part.slice(1, -1)}
        </Text>
      )
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <Text key={i} fontWeight="700" color="$textPrimary">
          {part.slice(2, -2)}
        </Text>
      )
    }
    return part
  })
}

// Ablauf nach dem Feedback: Varianten bauen → an Tester senden → Auswahl → Einbauen → Tester benachrichtigen.
function WorkflowBlock({ ticket: t, onChange }: { ticket: FeedbackTicket; onChange: (t: FeedbackTicket) => void }) {
  const [note, setNote] = useState('')
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const variantsJob = t.jobs?.variants
  const implementJob = t.jobs?.implement
  const lastVariants = [...t.thread].reverse().find((m) => m.kind === 'variants')
  const choice = lastVariants ? t.thread.slice(t.thread.indexOf(lastVariants)).find((m) => m.kind === 'choice') : undefined
  const chosen = lastVariants?.variants?.find((v) => v.id === choice?.choice)
  const done = t.thread.some((m) => m.kind === 'done')
  const variantsPublished = !!variantsJob?.variants && !!lastVariants && lastVariants.variants?.[0]?.image === variantsJob.variants[0]?.image

  useEffect(() => {
    setNote('')
    setReply('')
    setError('')
  }, [t.id])

  const act = async (name: string, fn: () => Promise<FeedbackTicket | { ok: boolean }>, after?: (r: FeedbackTicket) => void) => {
    setBusy(name)
    setError('')
    try {
      const result = await fn()
      if ('id' in result) (after ?? onChange)(result)
      else onChange(await feedbackApi.get(t.id))
      setNote('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <YStack gap="$8">
      <SectionLabel>Antwort an den Tester</SectionLabel>

      <Card>
        <StepTitle n={1} title="Varianten bauen" done={variantsPublished} />
        <JobStatus job={variantsJob} />
        {variantsJob?.status === 'fertig' && variantsJob.variants?.length ? (
          <YStack gap="$8">
            <XStack gap="$8" flexWrap="wrap">
              {variantsJob.variants.map((v) => (
                <YStack key={v.image} width={260} gap="$4">
                  <Image source={{ uri: feedbackFileUrl(t.id, v.image) }} style={{ width: 260, height: 110, borderRadius: 8 }} resizeMode="contain" />
                  <Text fontFamily="$body" fontWeight="700" fontSize={13} color="$textPrimary">
                    {v.id.toUpperCase()} · {v.label}
                  </Text>
                  {v.description ? (
                    <Text fontFamily="$body" fontSize={12} color="$textSecondary">
                      {v.description}
                    </Text>
                  ) : null}
                </YStack>
              ))}
            </XStack>
            {variantsJob.summary ? (
              <Text fontFamily="$body" fontSize={13} lineHeight="$4" color="$textSecondary">
                {variantsJob.summary}
              </Text>
            ) : null}
            {!variantsPublished ? (
              <Button loading={busy === 'publish'} onPress={() => void act('publish', () => feedbackApi.publishVariants(t.id, reply.trim() || undefined))}>
                An Tester senden
              </Button>
            ) : (
              <Text fontFamily="$body" fontSize={13} color="$success">
                Gesendet. {chosen ? `Gewählt: ${chosen.label}` : 'Wartet auf die Auswahl des Testers.'}
              </Text>
            )}
          </YStack>
        ) : null}
        <TextField label="Hinweis für Claude (optional)" value={note} onChangeText={setNote} placeholder="z. B. nur Icons, keine Texte" />
        <XStack alignSelf="flex-start">
          <Button variant={variantsJob ? 'secondary' : 'primary'} disabled={variantsJob?.status === 'läuft' || variantsJob?.status === 'wartet'} loading={busy === 'variants'} onPress={() => void act('variants', () => feedbackApi.buildVariants(t.id, note.trim() || undefined))}>
            {variantsJob ? 'Neu bauen' : 'Varianten bauen'}
          </Button>
        </XStack>
      </Card>

      <Card>
        <StepTitle n={2} title={chosen ? `Einbauen: ${chosen.label}` : 'Einbauen'} done={done} />
        {!chosen && !implementJob ? (
          <Text fontFamily="$body" fontSize={13} color="$textSecondary">
            Sobald der Tester eine Variante gewählt hat, kannst du sie hier einbauen lassen. Ohne Auswahl wird das Feedback direkt umgesetzt.
          </Text>
        ) : null}
        <JobStatus job={implementJob} />
        {implementJob?.status === 'fertig' ? (
          <YStack gap="$8">
            {implementJob.image ? <Image source={{ uri: feedbackFileUrl(t.id, implementJob.image) }} style={{ width: 206, height: 446, borderRadius: 12 }} resizeMode="contain" /> : null}
            {implementJob.summary ? (
              <Text fontFamily="$body" fontSize={13} lineHeight="$4" color="$textSecondary">
                {implementJob.summary}
              </Text>
            ) : null}
            {implementJob.diffStat ? (
              <Text fontFamily={MONO} fontSize={11} color="$textSecondary">
                {implementJob.diffStat}
              </Text>
            ) : null}
            <Text fontFamily="$body" fontSize={12} color="$warning">
              Nicht committet. Prüf die Änderung in der Vorschau, bevor du den Tester benachrichtigst.
            </Text>
            {!done ? (
              <Button loading={busy === 'done'} onPress={() => void act('done', () => feedbackApi.markDone(t.id, reply.trim() || undefined))}>
                Tester benachrichtigen
              </Button>
            ) : (
              <Text fontFamily="$body" fontSize={13} color="$success">
                Tester ist benachrichtigt.
              </Text>
            )}
          </YStack>
        ) : null}
        <XStack alignSelf="flex-start">
          <Button variant={implementJob ? 'secondary' : chosen ? 'primary' : 'secondary'} disabled={implementJob?.status === 'läuft' || implementJob?.status === 'wartet'} loading={busy === 'implement'} onPress={() => void act('implement', () => feedbackApi.implement(t.id, note.trim() || undefined))}>
            {implementJob ? 'Neu einbauen' : 'Einbauen lassen'}
          </Button>
        </XStack>
      </Card>

      <Card>
        <StepTitle n={3} title="Nachricht an den Tester" />
        <TextField label="Text (wird auch beim Senden der Varianten bzw. „Eingebaut“ verwendet)" value={reply} onChangeText={setReply} placeholder="Optional" />
        <XStack alignSelf="flex-start">
          <Button variant="secondary" disabled={!reply.trim()} loading={busy === 'reply'} onPress={() => void act('reply', () => feedbackApi.teamMessage(t.id, reply.trim()), (r) => { onChange(r); setReply('') })}>
            Nur Nachricht senden
          </Button>
        </XStack>
      </Card>
      {error ? (
        <Text fontFamily="$body" fontSize={13} color="$criticalText">
          {error}
        </Text>
      ) : null}
    </YStack>
  )
}

function StepTitle({ n, title, done }: { n: number; title: string; done?: boolean }) {
  return (
    <XStack gap="$8" alignItems="center">
      <YStack width={22} height={22} borderRadius="$999" backgroundColor={done ? '$successSoft' : '$accentSoft'} alignItems="center" justifyContent="center">
        <Text fontFamily="$body" fontWeight="700" fontSize={12} color={done ? '$success' : '$accentText'}>
          {done ? '✓' : n}
        </Text>
      </YStack>
      <Text flex={1} fontFamily="$body" fontWeight="700" fontSize={15} color="$textPrimary">
        {title}
      </Text>
    </XStack>
  )
}

function JobStatus({ job }: { job?: FeedbackJob }) {
  if (!job) return null
  if (job.status === 'läuft' || job.status === 'wartet') {
    return (
      <XStack gap="$8" alignItems="center">
        <Spinner color="$accentText" />
        <Text flex={1} fontFamily="$body" fontSize={13} color="$textSecondary">
          {job.status === 'wartet' ? 'Wartet auf einen anderen Auftrag …' : `${job.step ?? 'Läuft'} … (dauert einige Minuten)`}
        </Text>
      </XStack>
    )
  }
  if (job.status === 'fehler') {
    return (
      <Text fontFamily="$body" fontSize={12} color="$criticalText">
        {job.error ?? 'Fehlgeschlagen.'}
      </Text>
    )
  }
  return null
}
