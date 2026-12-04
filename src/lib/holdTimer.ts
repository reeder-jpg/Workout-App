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
  onSave: (value: number) => void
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
