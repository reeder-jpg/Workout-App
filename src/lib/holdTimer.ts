import { create } from 'zustand'

/**
 * One timer at a time for timed sets (isometric holds, the logged warm-up walk).
 * Not persisted: a timer is a moment in the gym, not data. When it stops, the
 * elapsed time is handed back to whoever started it, which writes it into the
 * set — seconds for a hold, whole minutes for a walk.
 */
export interface HoldTimerRequest {
  /** What's being timed, e.g. "Spanish Squat · set 2". */
  label: string
  /** Target range in the unit below, used for the beeps and the progress bar. */
  min: number
  max: number
  unit: 'sec' | 'min'
  /**
   * Where the time goes when it stops. Left out for a plain stopwatch (the
   * exercise-level Timer button on a lift that doesn't log time): it just
   * stops and shows the time, and nothing is written.
   */
  onSave?: (value: number) => void
  /** Text after "Stop & save", e.g. "to set 2". */
  saveTo?: string
}

interface HoldTimerState {
  active: HoldTimerRequest | null
  start: (req: HoldTimerRequest) => void
  close: () => void
}

export const useHoldTimer = create<HoldTimerState>((set) => ({
  active: null,
  start: (req) => set({ active: req }),
  close: () => set({ active: null }),
}))
