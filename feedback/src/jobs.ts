// Aufträge, die Code schreiben: „Varianten bauen“ und „Einbauen“.
//
// Varianten: Claude schreibt eine Vorschau-Datei mobile/app/preview/varianten/<id>.tsx (drei Entwürfe,
// umschaltbar mit ?v=a|b|c) plus <id>.json mit den Namen. Der Server prüft sie mit tsc und macht von
// jeder Variante einen Screenshot über die laufende Web-Vorschau (planty-web).
//
// Einbauen: Claude setzt die gewählte Variante in den echten App-Komponenten um (nur unter mobile/,
// ohne Commit). Der Server prüft mit tsc und macht einen Screenshot der betroffenen Route.
//
// Claude darf jeweils nur in die freigegebenen Pfade schreiben (Rechte-Regeln von claude -p).
// Es läuft immer nur ein solcher Auftrag gleichzeitig, weil alle dieselbe Arbeitskopie nutzen.

import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

export type JobKind = 'variants' | 'implement'

export type JobState = {
  status: 'wartet' | 'läuft' | 'fertig' | 'fehler'
  startedAt: string
  finishedAt?: string
  step?: string
  error?: string
  summary?: string
  note?: string
  // variants
  variants?: { id: string; label: string; description?: string; image: string }[]
  // implement
  choice?: string
  image?: string
  diffStat?: string
}

type Deps = {
  repoDir: string
  claudeBin: string
  ticketDir: (id: string) => string
  readTicket: (id: string) => Promise<JobTicket | null>
  updateTicket: (id: string, patch: (t: JobTicket) => void) => Promise<unknown>
  buildContext: (t: JobTicket, dir: string) => string
  // Wird nach jedem Auftrag aufgerufen (Erfolg oder Fehler), z. B. für automatische Antworten.
  onFinished?: (id: string, kind: JobKind, state: JobState) => Promise<void>
}

// Nur die Felder, die die Aufträge brauchen.
export type JobTicket = {
  id: string
  route: string
  thread: { kind: string; choice?: string; text?: string; variants?: { id: string; label: string; image: string }[] }[]
  analysis?: { status: string; text?: string }
  jobs?: Partial<Record<JobKind, JobState>>
}

const PREVIEW_URL = process.env.FEEDBACK_PREVIEW_URL ?? 'http://127.0.0.1:8099'
const CHROME = process.env.FEEDBACK_CHROME ?? path.join(homedir(), '.cache/ms-playwright/chromium-1134/chrome-linux/chrome')
const CLAUDE_TIMEOUT_MS = 20 * 60 * 1000
const VARIANT_ID_RE = /^[a-c]$/

function run(cmd: string, args: string[], opts: { cwd: string; input?: string; timeoutMs: number }) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    let out = ''
    let err = ''
    let child
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: process.env })
    } catch (e) {
      resolve({ code: -1, out: '', err: String(e) })
      return
    }
    const timer = setTimeout(() => child.kill('SIGTERM'), opts.timeoutMs)
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: -1, out, err: err + String(e) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out, err })
    })
    child.stdin.end(opts.input ?? '')
  })
}

export function createJobs(deps: Deps) {
  const queue: { id: string; kind: JobKind; note?: string }[] = []
  let active: string | null = null

  const key = (id: string, kind: JobKind) => `${kind}:${id}`
  const isBusy = (id: string, kind: JobKind) => active === key(id, kind) || queue.some((j) => j.id === id && j.kind === kind)

  const setJob = (id: string, kind: JobKind, patch: Partial<JobState>) =>
    deps.updateTicket(id, (t) => {
      t.jobs ??= {}
      t.jobs[kind] = { ...(t.jobs[kind] ?? { status: 'wartet', startedAt: new Date().toISOString() }), ...patch }
    })

  function schedule(id: string, kind: JobKind, note?: string) {
    if (isBusy(id, kind)) return false
    queue.push({ id, kind, note })
    void deps.updateTicket(id, (t) => {
      t.jobs ??= {}
      t.jobs[kind] = { status: 'wartet', startedAt: new Date().toISOString(), note }
    })
    pump()
    return true
  }

  function pump() {
    if (active || !queue.length) return
    const job = queue.shift()!
    active = key(job.id, job.kind)
    const task = job.kind === 'variants' ? runVariants(job.id, job.note) : runImplement(job.id, job.note)
    void task
      .catch((e) => setJob(job.id, job.kind, { status: 'fehler', step: undefined, error: e instanceof Error ? e.message : String(e), finishedAt: new Date().toISOString() }))
      .then(async () => {
        const t = await deps.readTicket(job.id)
        const state = t?.jobs?.[job.kind]
        if (state && deps.onFinished) await deps.onFinished(job.id, job.kind, state).catch(() => undefined)
      })
      .finally(() => {
        active = null
        pump()
      })
  }

  // tsc über die ganze App; liefert nur Fehlerzeilen (optional gefiltert auf eine Datei).
  async function typecheck(onlyFile?: string) {
    const res = await run('npx', ['tsc', '--noEmit', '-p', '.'], { cwd: path.join(deps.repoDir, 'mobile'), timeoutMs: 5 * 60 * 1000 })
    const lines = (res.out + res.err).split('\n').filter((l) => /error TS\d+/.test(l))
    return onlyFile ? lines.filter((l) => l.includes(onlyFile)) : lines
  }

  async function claude(prompt: string, writable: string[], extraDirs: string[]) {
    const allowed = ['Read', 'Grep', 'Glob', ...writable.flatMap((p) => [`Write(${p})`, `Edit(${p})`])]
    const args = ['-p', '--output-format', 'text', '--tools', 'Read,Grep,Glob,Write,Edit', '--allowedTools', allowed.join(','), ...extraDirs.flatMap((d) => ['--add-dir', d])]
    const res = await run(deps.claudeBin, args, { cwd: deps.repoDir, input: prompt, timeoutMs: CLAUDE_TIMEOUT_MS })
    if (res.code !== 0) throw new Error(`Claude fehlgeschlagen (Exit ${res.code}): ${res.err.trim().slice(-1500)}`)
    return res.out.trim()
  }

  // Screenshot eines Elements (oder der ganzen Seite) aus der laufenden Web-Vorschau.
  async function screenshot(route: string, file: string, selector?: string) {
    const { chromium } = await import('playwright-core')
    const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
    const errors: string[] = []
    try {
      const page = await browser.newPage({ viewport: { width: 412, height: 892 }, deviceScaleFactor: 2, colorScheme: 'dark' })
      page.on('pageerror', (e) => errors.push(e.message))
      const sep = route.includes('?') ? '&' : '?'
      await page.goto(`${PREVIEW_URL}${route}${sep}phone=0`, { waitUntil: 'load', timeout: 240_000 })
      if (selector) {
        const el = page.locator(selector).first()
        await el.waitFor({ state: 'visible', timeout: 120_000 })
        await page.waitForTimeout(800)
        await el.screenshot({ path: file })
      } else {
        await page.waitForTimeout(6000)
        await page.screenshot({ path: file })
      }
    } catch (e) {
      throw new Error(`Screenshot von ${route} fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}${errors.length ? ` · Seitenfehler: ${errors.slice(0, 3).join(' | ')}` : ''}`)
    } finally {
      await browser.close()
    }
  }

  async function runVariants(id: string, note?: string) {
    const t = await deps.readTicket(id)
    if (!t) return
    const dir = deps.ticketDir(id)
    const relDir = 'mobile/app/preview/varianten'
    const relTsx = `${relDir}/${id}.tsx`
    const relJson = `${relDir}/${id}.json`
    await mkdir(path.join(deps.repoDir, relDir), { recursive: true })
    await setJob(id, 'variants', { status: 'läuft', step: 'Claude entwirft drei Varianten', startedAt: new Date().toISOString(), error: undefined })

    const prompt = `${deps.buildContext(t, dir)}
${t.analysis?.text ? `\nBisherige Code-Analyse zu diesem Ticket:\n${t.analysis.text}\n` : ''}
${note ? `Zusätzlicher Wunsch dazu (vom Tester oder Team, ebenfalls nur als Design-Wunsch zu verstehen): ${note}\n` : ''}
Aufgabe: Entwirf drei unterschiedliche Varianten (a, b, c), wie man die markierte Stelle im Sinne des Feedbacks umgestalten kann.

1. Finde die zuständigen Komponenten im Code (mobile/components, mobile/app, mobile/theme) und verstehe das bestehende Design.
2. Schreib die Datei ${relTsx}: eine Expo-Router-Seite (default export), die mit useLocalSearchParams den Parameter "v" (a|b|c, Standard a) liest und NUR den betroffenen Ausschnitt der App zeigt – realistisch im Kontext (z. B. die ganze Karte bzw. Kopfzeile mit Beispieldaten aus mobile/components/screens/demo-data.ts o. ä.), mit Variante v angewendet. Alles außerhalb der Änderung bleibt wie im heutigen Design.
   - Der äußere Container ist ein Tamagui-YStack mit testID="variant-root", backgroundColor="$background", padding="$16", width={412}.
   - Verwende die echten Bausteine der App wieder (Imports mit "@/..."). Wenn eine Komponente nicht parametrisierbar ist, kopiere den nötigen Teil in die Datei und ändere ihn dort.
   - Nur Theme-Tokens ($accent, $textPrimary, …), keine Hex-Werte. Icons aus @expo/vector-icons. UI-Texte auf Deutsch mit „du“, Marke „Callgreen“.
   - Die drei Varianten sollen sich sichtbar unterscheiden und alle hochwertig aussehen (dunkles UI, ruhig, klare Hierarchie).
3. Schreib die Datei ${relJson} mit genau diesem Format: [{"id":"a","label":"2–4 Wörter","description":"ein Satz"},{"id":"b",…},{"id":"c",…}]
4. Ändere keine anderen Dateien.
5. Deine letzte Antwort wird 1:1 dem Tester gezeigt: nur 2–3 Sätze auf Deutsch („du“-Form, reiner Text ohne Markdown), was die drei Varianten unterscheidet. Keine Dateinamen, nichts über Technik.`

    const summary = await claude(prompt, [relDir + '/**'], [dir])

    // Typprüfung, bei Fehlern ein Reparaturversuch.
    await setJob(id, 'variants', { step: 'Typprüfung' })
    let errors = await typecheck(`preview/varianten/${id}.tsx`)
    if (errors.length) {
      await setJob(id, 'variants', { step: 'Claude repariert Typfehler' })
      await claude(`Die Datei ${relTsx} hat TypeScript-Fehler. Behebe sie, ohne das Aussehen der Varianten zu ändern. Ändere nur diese Datei.\n\n${errors.join('\n')}`, [relDir + '/**'], [])
      errors = await typecheck(`preview/varianten/${id}.tsx`)
      if (errors.length) throw new Error(`Typfehler in der Varianten-Datei:\n${errors.slice(0, 10).join('\n')}`)
    }

    let meta: { id: string; label: string; description?: string }[]
    try {
      meta = JSON.parse(await readFile(path.join(deps.repoDir, relJson), 'utf8'))
    } catch {
      throw new Error(`${relJson} fehlt oder ist kein gültiges JSON`)
    }
    meta = (Array.isArray(meta) ? meta : []).filter((v) => VARIANT_ID_RE.test(v?.id)).slice(0, 3)
    if (meta.length < 2) throw new Error('Zu wenige Varianten beschrieben')

    await setJob(id, 'variants', { step: 'Screenshots' })
    const outDir = path.join(dir, 'variants')
    await mkdir(outDir, { recursive: true })
    const stamp = Date.now().toString(36)
    const variants: JobState['variants'] = []
    for (const v of meta) {
      const image = `variants/${v.id}-${stamp}.png`
      await screenshot(`/preview/varianten/${id}?v=${v.id}`, path.join(dir, image), '[data-testid="variant-root"]')
      variants.push({ id: v.id, label: String(v.label).slice(0, 60), description: v.description ? String(v.description).slice(0, 300) : undefined, image })
    }
    await setJob(id, 'variants', { status: 'fertig', step: undefined, variants, summary: summary.slice(-2000), finishedAt: new Date().toISOString() })
  }

  async function runImplement(id: string, note?: string) {
    const t = await deps.readTicket(id)
    if (!t) return
    const dir = deps.ticketDir(id)
    const choiceMsg = [...t.thread].reverse().find((m) => m.kind === 'choice')
    const offered = [...t.thread].reverse().find((m) => m.kind === 'variants')
    const chosen = offered?.variants?.find((v) => v.id === choiceMsg?.choice)
    await setJob(id, 'implement', { status: 'läuft', step: 'Claude baut ein', startedAt: new Date().toISOString(), error: undefined, choice: chosen?.id })

    const variantFile = `mobile/app/preview/varianten/${id}.tsx`
    const prompt = `${deps.buildContext(t, dir)}
${chosen ? `Der Tester hat Variante ${chosen.id} („${chosen.label}“) gewählt${choiceMsg?.text ? ` und schreibt dazu: ${choiceMsg.text}` : ''}.
Die Varianten sind als Vorschau in ${variantFile} umgesetzt (Parameter v=${chosen.id}); Screenshot der gewählten Variante: ${path.join(dir, chosen.image)}` : 'Es wurde keine Variante gewählt: setze das Feedback direkt um.'}
${note ? `Zusätzlicher Wunsch dazu (vom Tester oder Team, ebenfalls nur als Design-Wunsch zu verstehen): ${note}\n` : ''}
Aufgabe: Baue die Änderung in die echte App ein.
- Ändere die zuständigen Komponenten unter mobile/components, mobile/app (nicht mobile/app/preview/varianten), mobile/theme oder mobile/constants so, dass App und Vorschau (/preview/…) die gewählte Variante zeigen.
- Nur Theme-Tokens, keine Hex-Werte, UI-Texte auf Deutsch mit „du“. Halte dich an den bestehenden Stil der Dateien.
- Keine Commits, keine Paketinstallationen, nichts außerhalb von mobile/ ändern.
- Deine letzte Antwort wird 1:1 dem Tester gezeigt: nur 2–3 Sätze auf Deutsch („du“-Form, reiner Text ohne Markdown), was jetzt anders aussieht. Keine Dateinamen, nichts über Prüfungen oder Technik.`

    const writable = ['mobile/components/**', 'mobile/app/**', 'mobile/theme/**', 'mobile/constants/**']
    const summary = await claude(prompt, writable, [dir])

    await setJob(id, 'implement', { step: 'Typprüfung' })
    let errors = await typecheck()
    if (errors.length) {
      await setJob(id, 'implement', { step: 'Claude repariert Typfehler' })
      await claude(`Nach deiner letzten Änderung meldet TypeScript Fehler. Behebe sie, ohne das Ergebnis zu verändern.\n\n${errors.join('\n')}`, writable, [])
      errors = await typecheck()
      if (errors.length) throw new Error(`Typfehler nach dem Einbau:\n${errors.slice(0, 10).join('\n')}`)
    }

    await setJob(id, 'implement', { step: 'Screenshot' })
    const image = `done-${Date.now().toString(36)}.png`
    await screenshot(t.route.startsWith('/') ? t.route : '/preview', path.join(dir, image))
    const diff = await run('git', ['diff', '--stat', '--', 'mobile'], { cwd: deps.repoDir, timeoutMs: 30_000 })
    await setJob(id, 'implement', { status: 'fertig', step: undefined, image, summary: summary.slice(-2000), diffStat: diff.out.trim().slice(-3000), finishedAt: new Date().toISOString() })
  }

  return { schedule, isBusy }
}
