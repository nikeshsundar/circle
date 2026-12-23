import type { Note } from './world'

export interface Settings {
  hotkey: string
}

export const DEFAULTS: Settings = { hotkey: 'Control+Alt+Z' }

/** The key to watch for being let go, in Windows' own numbering. Null: only tapping works. */
export function lastKey(hotkey: string): number | null {
  const key = hotkey.split('+').pop()!.trim().toUpperCase()
  if (/^[A-Z0-9]$/.test(key)) return key.charCodeAt(0)
  const f = /^F([1-9]|1\d|2[0-4])$/.exec(key)
  if (f) return 0x6f + Number(f[1])
  return key === 'SPACE' ? 0x20 : null
}

/** What was on disk, as far as it makes sense. A damaged file must not stop the app. */
export function settingsFrom(text: string): Settings {
  const value = parse(text) as Partial<Settings> | null
  const hotkey = value?.hotkey
  return { hotkey: typeof hotkey === 'string' && /^[\x20-\x7e]{1,60}$/.test(hotkey) ? hotkey : DEFAULTS.hotkey }
}

export function notesFrom(text: string): Note[] {
  const value = parse(text)
  if (!Array.isArray(value)) return []
  return value.flatMap((one: unknown): Note[] => {
    const note = (one ?? {}) as Partial<Note>
    const numbers = [note.width, note.height, note.at?.x, note.at?.y]
    if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n)) || typeof note.text !== 'string') return []
    const home = typeof note.home === 'string' ? note.home : null
    return [{ kind: 'note', id: '', window: null, home, at: { x: note.at!.x, y: note.at!.y }, width: note.width!, height: note.height!, text: note.text }]
  })
}

/** Whether a file is whole. One that is not should be kept, not written over. */
export const isWhole = (text: string): boolean => parse(text) !== null

function parse(text: string): unknown {
  try {
    // Some editors put an invisible mark in front.
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}
