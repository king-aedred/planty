// Web-Vorschau am Rechner: Die App läuft in einem Handyrahmen (iframe im Hochformat), damit sie wie
// auf dem Handy aussieht, ohne DevTools. Im iframe ist die App ganz normal (echte Fensterbreite 412 px),
// deshalb greifen alle Layout-Entscheidungen und das Feedback-Overlay wie auf dem Handy.
//
// Kein Rahmen: auf Touch-Geräten/schmalen Fenstern, innerhalb des iframes, in der Feedback-Inbox
// (die nutzt die Desktopbreite) und mit ?phone=0.

import { usePathname } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { usePalette } from '@/theme/use-palette'

export type PreviewFrameMode = 'pending' | 'frame' | 'app'

const PHONE_W = 412
const PHONE_H = 892

function wantsFrame(pathname: string) {
  if (typeof window === 'undefined') return false
  if (window.top !== window.self) return false
  if (new URLSearchParams(window.location.search).get('phone') === '0') return false
  if (pathname.startsWith('/preview/feedback')) return false
  const desktop = window.matchMedia?.('(pointer: fine)').matches ?? true
  return desktop && window.innerWidth >= 700
}

export function usePreviewFrameMode(): PreviewFrameMode {
  const pathname = usePathname() ?? '/'
  // Erst nach dem Mounten entscheiden (statisches Rendering kennt kein window).
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!__DEV__) return 'app'
  if (!mounted) return 'pending'
  return wantsFrame(pathname) ? 'frame' : 'app'
}

export function PhoneFrame() {
  const palette = usePalette()
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [src] = useState(() => `${window.location.pathname}${window.location.search}`)
  const [path, setPath] = useState(src)
  const [height, setHeight] = useState(() => Math.min(PHONE_H, window.innerHeight - 72))

  useEffect(() => {
    const onResize = () => setHeight(Math.min(PHONE_H, window.innerHeight - 72))
    window.addEventListener('resize', onResize)
    // Adresse des Rahmens mit der Navigation im iframe mitführen (Neuladen landet auf demselben Screen).
    const timer = setInterval(() => {
      try {
        const loc = iframeRef.current?.contentWindow?.location
        if (!loc) return
        const next = `${loc.pathname}${loc.search}`
        if (next !== `${window.location.pathname}${window.location.search}`) {
          window.history.replaceState(null, '', next)
          setPath(next)
        }
        const title = iframeRef.current?.contentDocument?.title
        if (title && title !== document.title) document.title = title
      } catch {
        // anderer Ursprung: ignorieren
      }
    }, 400)
    return () => {
      window.removeEventListener('resize', onResize)
      clearInterval(timer)
    }
  }, [])

  const desktopUrl = `${path}${path.includes('?') ? '&' : '?'}phone=0`

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        background: `radial-gradient(ellipse at 50% 35%, ${palette.surfaceElevated} 0%, ${palette.background} 70%)`,
        fontFamily: '"SpaceGrotesk_500Medium", "Space Grotesk", system-ui, sans-serif',
      }}
    >
      <div
        style={{
          width: PHONE_W + 20,
          height: height + 20,
          padding: 10,
          borderRadius: 52,
          background: palette.surface,
          border: `1px solid ${palette.borderStrong}`,
          boxShadow: `0 30px 80px ${palette.overlay}, inset 0 0 0 2px ${palette.border}`,
          boxSizing: 'border-box',
          flexShrink: 0,
        }}
      >
        <iframe
          ref={iframeRef}
          src={src}
          title="Callgreen-Vorschau"
          style={{ width: PHONE_W, height, border: 'none', borderRadius: 42, display: 'block', background: palette.background }}
        />
      </div>
      <div style={{ display: 'flex', gap: 16, fontSize: 12, color: palette.textSecondary }}>
        <span>{path}</span>
        <a href={desktopUrl} style={{ color: palette.accentText, textDecoration: 'none' }}>
          Desktop-Ansicht
        </a>
        <a href="/preview/feedback" style={{ color: palette.accentText, textDecoration: 'none' }}>
          Feedback-Inbox
        </a>
      </div>
    </div>
  )
}
