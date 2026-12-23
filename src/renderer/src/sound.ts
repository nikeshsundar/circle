let audio: AudioContext | null = null
let resting: number | undefined

/**
 * Gets the sound going before anybody needs it.
 *
 * The first sound starts a whole program inside Windows, and the page stands
 * still until that is up: seconds, with a slow virus scanner. Better now than
 * in the middle of a rope being tied.
 */
export function wakeSound(): void {
  audio ??= new AudioContext()
  rest(200)
}

/** A sound system that is on but silent still keeps the PC from resting. */
function rest(after: number): void {
  clearTimeout(resting)
  resting = window.setTimeout(() => void audio?.suspend(), after)
}

function tone(pitch: number, at: number, seconds: number, loud: number, type: OscillatorType = 'sine'): void {
  audio ??= new AudioContext()
  if (audio.state === 'suspended') void audio.resume()
  rest(5000)
  const start = audio.currentTime + at
  const [voice, volume] = [audio.createOscillator(), audio.createGain()]
  voice.type = type
  voice.frequency.value = pitch
  volume.gain.setValueAtTime(0, start)
  volume.gain.linearRampToValueAtTime(loud, start + 0.006)
  volume.gain.exponentialRampToValueAtTime(0.0001, start + seconds)
  voice.connect(volume).connect(audio.destination)
  voice.start(start)
  voice.stop(start + seconds)
}

/** Three strokes of a small bell. A bell is a few tones that do not quite agree. */
export function bell(): void {
  for (const at of [0, 0.7, 1.4]) {
    for (const [times, loud] of [[1, 0.2], [2.76, 0.09], [5.4, 0.04]] as const) tone(660 * times, at, 1.6 / times ** 0.4, loud)
  }
}

export const pluck = (): void => tone(196, 0, 0.35, 0.1, 'triangle')
export const snip = (): void => tone(1400, 0, 0.07, 0.05, 'square')
