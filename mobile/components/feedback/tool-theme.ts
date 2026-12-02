// Eigene Optik des Feedback-Werkzeugs, bewusst NICHT das App-Theme (Wunsch Hannes, 02.12.):
// helle Flächen, knallpinker Akzent, Systemschrift und kleinere Radien, damit auf einen Blick klar ist,
// was zur App gehört und was zum Test-Werkzeug. Gleiche Schlüssel wie die App-Palette.
import type { Palette } from '@/theme/use-palette'

export const TOOL_PINK = '#FF1F8F'

export const TOOL: Palette = {
  background: '#F4F4F6',
  surface: '#FFFFFF',
  surfaceElevated: '#F1F1F4',
  border: '#E2E2E8',
  borderStrong: '#C9C9D2',
  textPrimary: '#111114',
  textSecondary: '#5B5B66',
  accent: TOOL_PINK,
  accentSoft: 'rgba(255, 31, 143, 0.10)',
  accentText: '#C2006A',
  textOnAccent: '#FFFFFF',
  success: '#0F8A4B',
  successSoft: 'rgba(15, 138, 75, 0.12)',
  warning: '#B25E00',
  warningSoft: 'rgba(178, 94, 0, 0.12)',
  critical: TOOL_PINK,
  criticalSoft: 'rgba(255, 31, 143, 0.10)',
  criticalText: '#C2006A',
  overlay: 'rgba(0, 0, 0, 0.35)',
}

export const TOOL_FONT = 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
export const TOOL_FONT_BOLD = TOOL_FONT
export const TOOL_RADIUS = 8
