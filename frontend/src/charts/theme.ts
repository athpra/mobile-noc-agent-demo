import type { CellStatus } from '../types.ts'

// Chart palette: white surface, Cloudera orange for annotations. Status
// colours are reserved for status and never reused for a series; text stays
// in ink tones.
export const SURFACE = '#ffffff'
export const INK = '#1b2733'
export const INK_MUTED = '#5c6b7a'
export const GRID = '#e6e9ee'
export const SERIES = '#2a78d6' // light-surface step of the series blue
// CM change markers: Cloudera orange, darkened to 4.8:1 so the thin line and
// its label read on white.
export const CHANGE = '#c24e00'

export const STATUS_COLORS: Record<CellStatus, string> = {
  Healthy: '#0ca30c',
  Degraded: '#fab219',
  Critical: '#d03b3b',
  'No data': '#5b6b76',
}

/**
 * Second cue next to colour: critical red and healthy green are only
 * ΔE 4.1 apart for deuteranopes, so degraded and critical sectors also
 * carry a glyph. `ink` is the glyph colour that reads on that fill.
 */
export const STATUS_GLYPHS: Partial<Record<CellStatus, { glyph: string; ink: string }>> = {
  Degraded: { glyph: '!', ink: '#1b1405' },
  Critical: { glyph: '!!', ink: '#ffffff' },
}

/**
 * Map fills. Normal recedes and only abnormal is loud: healthy sectors are a
 * 40% tint of the status green, problems keep the full status colour. That
 * also separates critical from healthy by lightness, so they stay apart for
 * deuteranopes (ΔE 11 instead of 4.8).
 */
export const MAP_FILLS: Record<CellStatus, string> = {
  ...STATUS_COLORS,
  Healthy: '#9eda9e',
  'No data': '#d5dbe1',
}

export const LEGEND_STATUSES: CellStatus[] = ['Healthy', 'Degraded', 'Critical']
