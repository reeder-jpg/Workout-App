import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { useHoldTimer } from '../lib/holdTimer'

const COUNTDOWN = 3

/**
 * Full-width timer panel for timed sets: a 3-second "get set" countdown, then
 * a count-up with beeps at the bottom and top of the target range. Stop saves
 * the time into the set. Time comes from the clock, not from ticks, so a phone
 * that sleeps mid-hold still records the right number.
 *
 * Sound uses Web Audio, created on the tap that opens the timer, because iOS
 * blocks audio that a gesture didn't start and has no vibration API.
 */
export function HoldTimer() {
  const active = useHoldTimer((s) => s.active)
  const close = useHoldTimer((s) => s.close)
  const [startedAt, setStartedAt] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  const [stoppedAt, setStoppedAt] = useState<number | null>(null)
  const audio = useRef<AudioContext | null>(null)
  const fired = useRef<Set<string>>(new Set())

  // Reset for each new timer.
  useEffect(() => {
    if (!active) return
    setStartedAt(Date.now())
    setNow(Date.now())
    setStoppedAt(null)
    fired.current = new Set()
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctx && !audio.current) audio.current = new Ctx()
      void audio.current?.resume()
    } catch {
      audio.current = null
    }
  }, [active])

  useEffect(() => {
    if (!active || stoppedAt) return
    const t = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(t)
  }, [active, stoppedAt])

  // A plain stopwatch starts straight away; a timed set gets the get-set count.
  const lead = active?.onSave ? COUNTDOWN : 0
  const raw = ((stoppedAt ?? now) - startedAt) / 1000
  const counting = raw >= lead
  const elapsedSec = Math.max(0, Math.floor(raw - lead))
  const scale = active?.unit === 'min' ? 60 : 1
  const minSec = (active?.min ?? 0) * scale
  const maxSec = (active?.max ?? 0) * scale

  function beep(times: number, freq = 880) {
    const ctx = audio.current
    if (!ctx) return
    for (let i = 0; i < times; i++) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.frequency.value = freq
      o.connect(g)
      g.connect(ctx.destination)
      const t0 = ctx.currentTime + i * 0.25
      g.gain.setValueAtTime(0.0001, t0)
      g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18)
      o.start(t0)
      o.stop(t0 + 0.2)
    }
    if (navigator.vibrate) navigator.vibrate(times > 1 ? [120, 80, 120] : 120)
  }

  // Countdown ticks, then a beep at the bottom and two at the top of the range.
  useEffect(() => {
    if (!active || stoppedAt) return
    const once = (key: string, fn: () => void) => {
      if (fired.current.has(key)) return
      fired.current.add(key)
      fn()
    }
    if (!counting) {
      const left = lead - Math.floor(raw)
      once(`cd${left}`, () => beep(1, 660))
      return
    }
    if (lead) once('go', () => beep(1, 990))
    if (minSec > 0 && elapsedSec >= minSec) once('min', () => beep(1))
    if (maxSec > 0 && maxSec !== minSec && elapsedSec >= maxSec) once('max', () => beep(2))
  })

  if (!active) return null

  const value = active.unit === 'min' ? Math.max(1, Math.round(elapsedSec / 60)) : elapsedSec
  const mm = Math.floor(elapsedSec / 60)
  const ss = (elapsedSec % 60).toString().padStart(2, '0')
  const pct = maxSec > 0 ? Math.min(1, elapsedSec / maxSec) : 0
  const inRange = minSec > 0 && elapsedSec >= minSec
  const target =
    maxSec === 0
      ? stoppedAt
        ? 'Stopped'
        : 'Stopwatch'
      : active.unit === 'min'
        ? `Target ${active.min}–${active.max} min`
        : active.min === active.max
          ? `Target ${active.min} s`
          : `Target ${active.min}–${active.max} s`

  return (
    <div className="hold-timer" role="dialog" aria-label={`Timer: ${active.label}`}>
      <div className="hold-timer-inner">
        <div className="hold-timer-label truncate">{active.label}</div>
        <div className={`hold-timer-time${inRange ? ' in-range' : ''}`} aria-live="polite">
          {counting ? `${mm}:${ss}` : lead - Math.floor(raw)}
        </div>
        <div className="hold-timer-sub">{counting ? target : 'Get set…'}</div>
        <div className="hold-timer-track" aria-hidden="true">
          <div className="hold-timer-fill" style={{ width: `${pct * 100}%` }} />
          {maxSec > 0 && minSec > 0 && minSec < maxSec && (
            <div className="hold-timer-mark" style={{ left: `${(minSec / maxSec) * 100}%` }} />
          )}
        </div>
        <div className="hold-timer-actions">
          <button className="btn btn-ghost" onClick={close}>
            Cancel
          </button>
          {active.onSave ? (
            <button
              className="btn btn-primary grow"
              disabled={!counting}
              onClick={() => {
                active.onSave?.(value)
                close()
              }}
            >
              <Icon name="check" size={16} /> Save {active.unit === 'min' ? `${value} min` : `${value} s`}
              {active.saveTo ? ` ${active.saveTo}` : ''}
            </button>
          ) : stoppedAt ? (
            <button className="btn btn-primary grow" onClick={close}>
              Done
            </button>
          ) : (
            <button className="btn btn-primary grow" onClick={() => setStoppedAt(Date.now())}>
              Stop
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
