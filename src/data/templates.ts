import type { Plan, PlanDay, PlanExercise, PrescribedSet } from '../types'

let seq = 0

/** One prescribed set. */
function s(
  repMin: number,
  repMax: number,
  rir: number,
  restSec: number,
  extra: Partial<PrescribedSet> = {},
): PrescribedSet {
  return { repMin, repMax, rir, restSec, ...extra }
}

/**
 * Build a plan exercise from an explicit per-set scheme. The flat
 * sets/repMin/repMax/rir/restSec fields mirror set 1 so older UI and any
 * scheme-unaware code still reads something sensible.
 */
function mk(exerciseId: string, scheme: PrescribedSet[], role?: string): PlanExercise {
  const first = scheme[0]
  return {
    id: `tpl-${seq++}`,
    exerciseId,
    sets: scheme.length,
    repMin: first.repMin,
    repMax: first.repMax,
    rir: first.rir,
    restSec: first.restSec,
    scheme,
    role,
  }
}

/** Interpolate RIR from `from` down to `to` across `count` sets. */
function rirRamp(count: number, from: number, to: number): number[] {
  if (count <= 1) return [to]
  return Array.from({ length: count }, (_, i) =>
    Math.round(from + ((to - from) * i) / (count - 1)),
  )
}

interface Opts {
  rir?: [number, number]
  rest?: number
  tempo?: string
  role?: string
  /** Reps to use on the final set (e.g. a higher-rep back-off). */
  lastReps?: [number, number]
}

/**
 * Compound prescription: spec defaults are 6–10 reps, RIR 2–3, ~150 s rest.
 * RIR ramps down across sets so the last set is the hardest.
 */
function comp(
  exerciseId: string,
  count: number,
  reps: [number, number],
  o: Opts = {},
): PlanExercise {
  const [from, to] = o.rir ?? [3, 1]
  const rest = o.rest ?? 150
  const ramp = rirRamp(count, from, to)
  const scheme = ramp.map((rir, i) => {
    const r = i === count - 1 && o.lastReps ? o.lastReps : reps
    return s(r[0], r[1], rir, rest, o.tempo ? { tempo: o.tempo } : {})
  })
  return mk(exerciseId, scheme, o.role)
}

/**
 * Isolation prescription: spec defaults are 10–15 reps (8–20 range) with the
 * last set taken closest to failure (0–2 RIR), ~90 s rest.
 */
function iso(
  exerciseId: string,
  count: number,
  reps: [number, number],
  o: Opts = {},
): PlanExercise {
  const [from, to] = o.rir ?? [2, 0]
  const rest = o.rest ?? 90
  const ramp = rirRamp(count, from, to)
  const scheme = ramp.map((rir, i) => {
    const r = i === count - 1 && o.lastReps ? o.lastReps : reps
    return s(r[0], r[1], rir, rest, o.tempo ? { tempo: o.tempo } : {})
  })
  return mk(exerciseId, scheme, o.role)
}

/** A heavy top set followed by lighter, higher-rep back-off sets. */
function topSet(
  exerciseId: string,
  topReps: [number, number],
  backoffCount: number,
  backoffReps: [number, number],
  o: Opts = {},
): PlanExercise {
  const rest = o.rest ?? 180
  const scheme = [
    s(topReps[0], topReps[1], o.rir?.[0] ?? 1, rest, { label: 'Top set' }),
    ...Array.from({ length: backoffCount }, () =>
      s(backoffReps[0], backoffReps[1], o.rir?.[1] ?? 2, rest, { label: 'Back-off' }),
    ),
  ]
  return mk(exerciseId, scheme, o.role ?? 'Primary strength')
}

/** Timed isometric holds — reps fields carry seconds. */
function hold(
  exerciseId: string,
  count: number,
  seconds: [number, number],
  o: Opts = {},
): PlanExercise {
  const rest = o.rest ?? 120
  const scheme = Array.from({ length: count }, () =>
    s(seconds[0], seconds[1], 0, rest, { isHold: true, label: 'Hold' }),
  )
  return mk(exerciseId, scheme, o.role ?? 'Isometric primer')
}

/** Put a slot in a superset: consecutive slots with the same key alternate sets. */
function ss(key: string, pe: PlanExercise): PlanExercise {
  return { ...pe, superset: key }
}

/**
 * Lead a slot with one lighter warm-up set: about half the working load, well
 * short of failure. It is logged, so the ramp is visible, but it never counts
 * toward volume or progression. The flat fields keep mirroring the first
 * working set, so scheme-unaware code still reads the real prescription.
 */
function withWarmup(pe: PlanExercise, reps: [number, number]): PlanExercise {
  const first = pe.scheme?.[0]
  const warm = s(reps[0], reps[1], 5, 60, {
    label: 'Warm-up',
    warmup: true,
    ...(first?.tempo ? { tempo: first.tempo } : {}),
  })
  const scheme = [warm, ...(pe.scheme ?? [])]
  return { ...pe, scheme, sets: scheme.length }
}

/**
 * A logged warm-up: minutes until the knee feels ready, not a fixed dose. The
 * log is the point — it shows how long the knee actually needs, and whether
 * that shrinks as the tendon settles.
 */
function warmUp(exerciseId: string, minutes: [number, number]): PlanExercise {
  return mk(exerciseId, [s(minutes[0], minutes[1], 0, 60, { label: 'Min' })], 'Warm-up — log minutes until the knee feels ready')
}

/** Mark a slot as logged one leg at a time, so the app can track symmetry. */
function perLeg(pe: PlanExercise): PlanExercise {
  return { ...pe, perLeg: true }
}

function day(name: string, exercises: PlanExercise[]): PlanDay {
  return { id: `tpl-day-${seq++}`, name, exercises }
}

const STRETCH_TEMPO = '3-1-1-0'

/**
 * Built-in programs. Every exercise carries a real per-set prescription —
 * rep target, RIR, rest and (where useful) tempo for each individual set —
 * following the project's evidence spec: compounds ~5–10 reps at 2–3 RIR with
 * ~150 s rest, isolations ~8–20 reps with the last set closest to failure and
 * ~90 s rest, compounds ordered before isolations, and at least one
 * stretch-biased (long-muscle-length) movement per muscle.
 */
export const TEMPLATES: Plan[] = [
  // ---------------------------------------------------------------- 3-Day Full Body
  {
    id: 'tpl-full-body-3',
    name: 'Full Body — 3 Day',
    description:
      'Every muscle trained 3× per week at low per-session volume — strong frequency with almost no junk volume. Ideal for beginners or busy schedules. Focus on beating your logbook by a rep or a little load each session.',
    daysPerWeek: 3,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Full Body A', [
        comp('back-squat', 3, [6, 8], { rir: [3, 1], rest: 180, role: 'Primary squat' }),
        comp('bench-press', 3, [6, 8], { rir: [3, 1], rest: 180, role: 'Primary press' }),
        comp('chest-supported-row', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Horizontal pull' }),
        iso('cable-lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('overhead-triceps-ext', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
      day('Full Body B', [
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('ohp', 3, [6, 8], { rir: [3, 1], rest: 150, role: 'Vertical press' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Vertical pull' }),
        comp('leg-press', 2, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('incline-db-curl', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
        iso('standing-calf-raise', 3, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
      ]),
      day('Full Body C', [
        comp('hack-squat', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Quad-biased squat' }),
        comp('incline-db-press', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Upper chest' }),
        comp('seated-cable-row', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('reverse-pec-deck', 3, [12, 20], { role: 'Rear delts' }),
        iso('leg-extension', 2, [12, 20], { role: 'Quad isolation' }),
        iso('cable-crunch', 3, [10, 20], { role: 'Abs (loaded)' }),
      ]),
    ],
  },

  // ------------------------------------------------- Lean & Strong (balanced, 4-day)
  {
    id: 'tpl-lean-strong',
    name: 'Lean & Strong — 4 Day',
    description:
      'A balanced 4-day Upper/Lower for building shape while leaning out. Run it on a ROLLING schedule: if you only train 3 times some weeks, just pick up at the next day instead of always skipping the same one — everything still gets hit roughly 2× per week.\n\nThe look people call "toned" is muscle plus lower body fat. Leanness comes from the diet side; this plan\'s job is to build and keep the muscle that creates the shape — glutes, hamstrings, back and shoulders — while training everything else properly. Reps sit mostly in the 8–15 range with higher-rep 15–25 work on the small muscles: that builds just as well as very high reps and keeps sessions efficient. Training in this range will not make you bulky; noticeable muscle gain is slow and needs a deliberate calorie surplus.\n\nEASING BACK INTO LEGS: volume starts at the low end on purpose. For the first 1–2 weeks do one fewer set on each leg exercise, keep loads light enough that the last rep still feels controlled, and stop 2–3 reps short of failure. Some soreness in the first couple of weeks is normal; it fades fast. Add load or a rep once a session feels comfortably repeatable.\n\nEATING AT MAINTENANCE OR IN A SLIGHT DEFICIT: keep volume where it is rather than ramping it up — recovery is reduced when you under-eat. Aim for roughly 1.6–2.2 g of protein per kg of bodyweight, and treat holding or slowly improving your strength as the win. Nutrition is outside what this app tracks; this is general guidance, not a diet plan.',
    daysPerWeek: 4,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Lower A', [
        comp('leg-press', 3, [10, 15], { rir: [3, 2], rest: 150, role: 'Quads — stable start' }),
        comp('romanian-deadlift', 3, [8, 12], {
          rir: [3, 2],
          rest: 150,
          tempo: STRETCH_TEMPO,
          role: 'Hamstrings (stretch)',
        }),
        comp('hip-thrust', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Glutes' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (direct)' }),
        iso('hip-abduction', 2, [15, 25], { role: 'Glute medius' }),
        iso('standing-calf-raise', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Calves' }),
        iso('cable-crunch', 3, [10, 20], { role: 'Abs (loaded)' }),
      ]),
      day('Upper A', [
        comp('incline-db-press', 3, [8, 12], { rir: [3, 2], rest: 150, role: 'Upper chest' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        comp('chest-supported-row', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('cable-lateral-raise', 3, [12, 20], { role: 'Side delts — shoulder shape' }),
        iso('reverse-pec-deck', 2, [15, 20], { role: 'Rear delts / posture' }),
        iso('triceps-pushdown', 2, [12, 20], { role: 'Triceps' }),
        iso('ez-bar-curl', 2, [10, 15], { role: 'Biceps' }),
      ]),
      day('Lower B', [
        comp('heels-elevated-squat', 3, [8, 12], {
          rir: [3, 2],
          rest: 150,
          role: 'Quads — squat pattern',
        }),
        comp('bulgarian-split-squat', 3, [8, 12], {
          rir: [3, 2],
          rest: 120,
          role: 'Single leg — hold a rail',
        }),
        comp('back-extension-45', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Glutes/hamstrings' }),
        iso('lying-leg-curl', 3, [10, 15], { role: 'Hamstrings' }),
        iso('leg-extension', 2, [12, 20], { role: 'Quads (direct)' }),
        iso('seated-calf-raise', 3, [12, 20], { role: 'Calves — soleus' }),
        iso('cable-crunch', 3, [10, 20], { role: 'Abs (loaded)' }),
      ]),
      day('Upper B', [
        comp('machine-shoulder-press', 3, [8, 12], { rir: [3, 2], rest: 150, role: 'Shoulders' }),
        comp('seated-cable-row', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        comp('neutral-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        comp('machine-chest-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Chest' }),
        iso('lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('face-pull', 2, [15, 20], { role: 'Rear delts / rotators' }),
        iso('incline-db-curl', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
      ]),
    ],
  },

  // ---------------------------------------------------------------- 4-Day Upper/Lower
  {
    id: 'tpl-upper-lower',
    name: 'Upper / Lower — 4 Day',
    description:
      'The classic 4-day split: every muscle 2× per week with excellent volume distribution. One strength-leaning and one hypertrophy-leaning session per half — heavy top sets early in the week, higher-rep stretch-biased work later.',
    daysPerWeek: 4,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Upper (Strength)', [
        topSet('bench-press', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 210 }),
        comp('barbell-row', 4, [6, 10], { rir: [3, 1], rest: 150, role: 'Horizontal pull' }),
        comp('ohp', 3, [6, 8], { rir: [2, 1], rest: 150, role: 'Vertical press' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Vertical pull' }),
        iso('cable-lateral-raise', 4, [12, 20], { role: 'Side delts' }),
        iso('ez-bar-curl', 3, [8, 12], { role: 'Biceps' }),
        iso('triceps-pushdown', 3, [10, 15], { lastReps: [12, 20], role: 'Triceps' }),
      ]),
      day('Lower (Squat focus)', [
        topSet('back-squat', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 210 }),
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('leg-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('standing-calf-raise', 4, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
        iso('hanging-leg-raise', 3, [8, 15], { role: 'Abs' }),
      ]),
      day('Upper (Hypertrophy)', [
        comp('incline-db-press', 4, [8, 12], { rir: [2, 1], rest: 150, role: 'Upper chest' }),
        comp('chest-supported-row', 4, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Front delts' }),
        comp('pullup', 3, [6, 10], { rir: [2, 1], rest: 150, role: 'Vertical pull' }),
        iso('incline-cable-fly', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Chest (stretch)' }),
        iso('cable-rear-delt-fly', 3, [12, 20], { role: 'Rear delts' }),
        iso('incline-db-curl', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
      day('Lower (Hinge focus)', [
        topSet('romanian-deadlift', [5, 7], 2, [8, 10], { rir: [1, 2], rest: 210 }),
        comp('hack-squat', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Quad-biased squat' }),
        comp('bulgarian-split-squat', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Single-leg' }),
        iso('lying-leg-curl', 3, [10, 15], { role: 'Hamstrings' }),
        iso('leg-extension', 3, [12, 20], { role: 'Quad isolation' }),
        iso('seated-calf-raise', 4, [10, 20], { tempo: STRETCH_TEMPO, role: 'Soleus' }),
        iso('cable-crunch', 3, [10, 20], { role: 'Abs (loaded)' }),
      ]),
    ],
  },

  // ---------------------------------------------------------------- 6-Day PPL
  {
    id: 'tpl-ppl',
    name: 'Push / Pull / Legs — 6 Day',
    description:
      'The classic 6-day intermediate–advanced split: each muscle 2× per week with room for full MAV-range volume and lots of exercise variety. Sessions run ~60–90 min. Demands good recovery.',
    daysPerWeek: 6,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Push A', [
        comp('incline-barbell-press', 4, [6, 10], { rir: [3, 1], rest: 180, role: 'Upper chest' }),
        comp('flat-db-press', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Mid chest' }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Front delts' }),
        iso('cable-lateral-raise', 4, [12, 20], { role: 'Side delts' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
        iso('triceps-pushdown', 2, [12, 20], { role: 'Triceps lateral' }),
      ]),
      day('Pull A', [
        comp('barbell-row', 3, [6, 10], { rir: [3, 1], rest: 180, role: 'Horizontal pull' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        comp('seated-cable-row', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('db-pullover', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Lats (stretch)' }),
        iso('reverse-pec-deck', 3, [12, 20], { role: 'Rear delts' }),
        iso('incline-db-curl', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
        iso('hammer-curl', 2, [10, 15], { role: 'Brachialis' }),
      ]),
      day('Legs A', [
        topSet('back-squat', [5, 7], 2, [8, 10], { rir: [1, 2], rest: 210 }),
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('leg-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('standing-calf-raise', 4, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
      ]),
      day('Push B', [
        comp('ohp', 4, [5, 8], { rir: [3, 1], rest: 180, role: 'Vertical press' }),
        comp('machine-chest-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid chest' }),
        iso('high-low-cable-fly', 3, [12, 15], { tempo: STRETCH_TEMPO, role: 'Chest (stretch)' }),
        iso('lateral-raise', 4, [12, 20], { role: 'Side delts' }),
        comp('close-grip-bench', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Triceps compound' }),
        iso('katana-extension', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
      day('Pull B', [
        comp('pullup', 3, [6, 10], { rir: [2, 1], rest: 150, role: 'Vertical pull' }),
        comp('chest-supported-row', 2, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('straight-arm-pulldown', 2, [12, 20], { tempo: STRETCH_TEMPO, role: 'Lats (isolation)' }),
        iso('cable-rear-delt-fly', 3, [12, 20], { role: 'Rear delts' }),
        iso('bayesian-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Biceps long head' }),
        iso('barbell-shrug', 3, [10, 15], { role: 'Traps' }),
      ]),
      day('Legs B', [
        comp('hack-squat', 4, [8, 12], { rir: [3, 1], rest: 180, role: 'Quad-biased squat' }),
        comp('hip-thrust', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Glutes' }),
        comp('bulgarian-split-squat', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Single-leg' }),
        iso('lying-leg-curl', 3, [10, 15], { role: 'Hamstrings' }),
        iso('leg-extension', 3, [12, 20], { role: 'Quad isolation' }),
        iso('seated-calf-raise', 4, [10, 20], { tempo: STRETCH_TEMPO, role: 'Soleus' }),
      ]),
    ],
  },

  // ------------------------------------------------- PPL + Knee-Resilient legs
  {
    id: 'tpl-ppl-knee',
    // Bumped when the programming changes, so saved copies can offer an update:
    // 2 — three-set cap, direct calf work, wrist curls, spider curl,
    //     single-leg RDL in place of the barbell RDL, and ab work.
    // 3 — Push A, Pull A, Legs A and Push B rebuilt around what is actually
    //     being trained, checked against logged loads and the volume landmarks.
    // 4 — all six days done. Pull B and Legs B trimmed, a third side-delt
    //     exposure added, the barbell RDL restored, and step-downs on both leg
    //     days for a second weekly quad exposure.
    // 5 — unilateral lifts log both legs, for symmetry tracking.
    revision: 5,
    name: 'Push · Pull · Legs (Knee-Resilient) — 6 Day',
    description:
      'A full 6-day Push/Pull/Legs where the leg days are knee-conscious: an isometric primer, quad AND hamstring priority, hip/glute work for valgus control, knee-friendly tempo and single-leg work, and low-impact sled finishers — no jumping or impact. Every exercise is capped at three working sets, and every one has its own set-by-set prescription. Load the legs pain-guided: keep knee pain ≤3/10 and settling by the next morning. Not medical advice — clear your loading with your PT/surgeon.',
    daysPerWeek: 6,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Push A', [
        // Rebuilt around what's actually being trained and progressing. The
        // barbell bench and incline dumbbell press replaced the Smith incline
        // and flat dumbbell press: a heavy free-weight press plus a genuine
        // upper-chest press, rather than two machine presses.
        comp('bench-press', 3, [5, 8], { rir: [2, 1], rest: 210, role: 'Heavy press' }),
        comp('incline-db-press', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Upper chest' }),
        comp('machine-shoulder-press', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Front delts' }),
        iso('lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        // The only triceps isolation on this day, and deliberately the overhead
        // one. Nine heavy pressing sets already cover the lateral and medial
        // heads; the long head crosses the shoulder and is never stretched by
        // pressing, so overhead work is the one stimulus this day can't get for
        // free. Pushdown volume lives on Push B, where there's less pressing
        // fatigue to do it under.
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
        // Abs go on the push days: both leg days are already the longest
        // sessions, and trunk work there would compete with the hinge.
        // Seated, not the kneeling cable crunch — nothing on the knees.
        iso('machine-crunch', 3, [10, 15], { role: 'Abs (loaded flexion)' }),
      ]),
      day('Pull A', [
        comp('barbell-row', 3, [6, 10], { rir: [3, 1], rest: 180, role: 'Horizontal pull' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        // Widened from 10-12: the top set of the ramp lands around 8 reps, and a
        // range the work never enters just reads as a permanent miss.
        comp('seated-cable-row', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('reverse-pec-deck', 3, [12, 20], { role: 'Rear delts' }),
        // A third weekly side-delt exposure, on a day that has none. Laterals
        // don't compete with rowing, so this is stimulus a pull day gets for
        // free — and side delts are the only delt head pressing barely touches.
        // Behind the body rather than at the side: peak tension lands in the
        // stretched position, which the dumbbell version on Push A doesn't give.
        iso('behind-body-cable-lateral', 3, [12, 20], { role: 'Side delts (stretch)' }),
        // Preacher curl replaces the incline curl, matching what's actually
        // trained. It shortens the long head rather than stretching it, so the
        // week's long-head stretch work rests on the Bayesian curl in Pull B —
        // that slot is load-bearing, not optional.
        iso('preacher-curl', 3, [8, 12], { role: 'Biceps (short head)' }),
        iso('hammer-curl', 3, [10, 15], { role: 'Brachialis' }),
      ]),
      day('Legs A — Quad focus', [
        // Isometrics have a real analgesic effect on patellar tendon pain, so a
        // knee that feels better going into the squat is worth some fatigue.
        // The range is wide on purpose: ~45s is the sustained pain-relief hold,
        // ~75s is a genuine quad set. Both are useful; they aren't the same buy.
        hold('wall-sit', 3, [45, 75], { role: 'Isometric primer' }),
        // Eccentric stays slow — that is the knee-protective half. The three
        // second concentric came off: it caps the load without protecting
        // anything, and load is exactly what this lift has been missing.
        comp('heels-elevated-squat', 3, [8, 12], {
          rir: [3, 1],
          rest: 150,
          tempo: STRETCH_TEMPO,
          role: 'Primary quad (tempo)',
        }),
        // Ahead of the leg extension on purpose. Single-leg work needs balance
        // and control, so it goes while there is still some left; an isolation
        // machine is the right thing to do fatigued, and this is not that.
        perLeg(iso('step-down', 3, [8, 12], { rir: [2, 1], rest: 90, role: 'Single-leg eccentric' })),
        // Run one leg at a time: reps are per leg, and each quad gets the full
        // three sets. Unilateral loading is what exposes a side-to-side gap,
        // which bilateral work hides — the deficit that persists after ACLR.
        perLeg(iso('leg-extension', 3, [10, 15], { tempo: '3-0-1-0', role: 'Quad isolation (per leg)' })),
        iso('banded-lateral-walk', 2, [12, 20], { rir: [1, 0], rest: 60, role: 'Glute med / valgus' }),
        iso('standing-calf-raise', 3, [8, 15], {
          tempo: STRETCH_TEMPO,
          role: 'Gastrocnemius (knee straight)',
        }),
        mk(
          'backward-sled-drag',
          [
            s(3, 5, 1, 90, { label: 'Trip' }),
            s(3, 5, 1, 90, { label: 'Trip' }),
            s(3, 5, 0, 90, { label: 'Trip' }),
          ],
          'Low-impact capacity',
        ),
      ]),
      day('Push B', [
        comp('ohp', 3, [5, 8], { rir: [3, 1], rest: 180, role: 'Vertical press' }),
        comp('smith-incline-press', 3, [6, 10], { rir: [3, 1], rest: 180, role: 'Upper chest' }),
        iso('pec-deck', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Chest (stretch)' }),
        // Four sets, and the cable version gets them: constant tension holds the
        // side delt loaded at the bottom, where a dumbbell gives it nothing.
        // Shoulders are the one muscle sitting under its MAV band, and this is
        // the cheapest place to buy the volume back.
        iso('cable-lateral-raise', 4, [12, 20], { role: 'Side delts' }),
        // Back to the skullcrusher after trying the JM press: the stretch was
        // the thing, and it was felt. Arced behind the head rather than lowered
        // to the forehead, this is the week's second long-head stretch exposure
        // — the JM press keeps the shoulder neutral and never lengthens it.
        iso('skullcrusher', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
        iso('triceps-pushdown', 3, [12, 20], { role: 'Triceps lateral' }),
        // The other half of the ab work, and a different job: curling the
        // pelvis under a long lever rather than loaded spinal flexion. Hanging,
        // so again no knee involvement.
        iso('hanging-leg-raise', 3, [8, 15], { role: 'Abs (pelvis curl)' }),
      ]),
      // Kept short deliberately — this was running 18-21 sets. Shrugs came out:
      // upper-trap work is the least of the priorities here, and it sat last in
      // a long session, which is why it was never once performed.
      day('Pull B', [
        comp('neutral-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Vertical pull' }),
        // Unilateral, unlike the chest-supported row it replaces — worth having
        // given how persistent side-to-side deficits are after ACLR.
        comp('meadows-row', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back (per side)' }),
        iso('straight-arm-pulldown', 2, [12, 20], { tempo: STRETCH_TEMPO, role: 'Lats (isolation)' }),
        iso('cable-rear-delt-fly', 3, [12, 20], { role: 'Rear delts' }),
        // Load-bearing slot: the week's only long-head biceps stretch, since the
        // preacher curl on Pull A shortens it instead. Don't drop this one.
        iso('bayesian-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Biceps long head' }),
        // Paired with the Bayesian curl: shoulder flexed instead of extended, so
        // the short head does the work the long head just did.
        iso('spider-curl', 2, [10, 15], { role: 'Biceps short head' }),
        // Last slot on purpose: grip fatigue here can't compromise the pulls.
        // The roller winds up and unwinds, so it trains flexors and extensors in
        // one movement where a wrist curl only does flexion. Reps are full
        // up-and-down cycles.
        iso('wrist-roller', 2, [2, 5], { rest: 60, role: 'Forearms (both directions)' }),
      ]),
      day('Legs B — Posterior / Hip', [
        // Back to the barbell. On the single-leg version the heavier sets came in
        // at RIR 4-5 — balance ran out before the hamstrings did, so the lift
        // stopped training the muscle it exists for. Unilateral work on this day
        // is carried by the leg curls and calf raises instead.
        comp('romanian-deadlift', 3, [8, 12], { rir: [3, 1], rest: 180, role: 'Hip hinge' }),
        // A second weekly quad exposure, and second on the day so it gets done
        // with control intact — everything after it is posterior work that
        // step-downs don't compromise. Trimming this day had left quads at 10.5
        // sets trained once a week, the thinnest point in a program built around
        // knee resilience. Repeating the step-down rather than adding a machine
        // is the better trade: unilateral weight-bearing work is what exposes
        // and closes a side-to-side gap, and that gap is the deficit that lasts.
        perLeg(iso('step-down', 3, [8, 12], { rir: [2, 1], rest: 90, role: 'Single-leg eccentric' })),
        // One leg at a time: extension ROM differs between the legs, so each
        // side works through the range it actually has. With the hinge bilateral
        // again, this is where the side-to-side gap gets exposed.
        perLeg(iso('seated-leg-curl', 3, [8, 15], {
          tempo: STRETCH_TEMPO,
          role: 'Hamstrings (stretch, per leg)',
        })),
        // Bilateral by choice — eccentric overload is the point, and a single-leg
        // nordic is past what one leg can control. Range raised to match: seven
        // reps were already being done against a 3-6 target. Progress by slowing
        // the descent, not by adding reps.
        iso('nordic-curl', 2, [5, 8], { rir: [2, 1], rest: 120, role: 'Eccentric hamstring' }),
        comp('hip-thrust', 3, [8, 15], { rir: [2, 1], rest: 120, role: 'Glutes' }),
        // Leg press rather than seated: there is no seated machine, and dumbbells
        // cap the load well below what this allows. Knee angle picks the muscle —
        // bend the knee for soleus, straighten it for gastroc. Legs A already runs
        // a straight-knee raise, so bent-knee sets here are the only soleus work
        // in the program, and the soleus resists anterior tibial translation the
        // same way the graft does.
        perLeg(iso('leg-press-calf-raise', 3, [10, 20], { role: 'Calves (per leg, bent knee)' })),
        iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' }),
        mk(
          'sled-push',
          [
            s(3, 5, 1, 120, { label: 'Trip' }),
            s(3, 5, 1, 120, { label: 'Trip' }),
            s(3, 5, 0, 120, { label: 'Trip' }),
          ],
          'Low-impact capacity',
        ),
      ]),
    ],
  },

  // ---------------------------------------------------------------- 5-Day ULPPL
  {
    id: 'tpl-ulppl',
    name: 'Upper·Lower·Push·Pull·Legs — 5 Day',
    description:
      'A popular 5-day hybrid: an Upper and Lower day anchor frequency, then Push / Pull / Legs add volume. Most muscles land ~2× per week with a strong recovery-to-volume ratio.',
    daysPerWeek: 5,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Upper', [
        topSet('bench-press', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 210 }),
        comp('chest-supported-row', 4, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Front delts' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        iso('cable-lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('ez-bar-curl', 3, [8, 12], { role: 'Biceps' }),
        iso('triceps-pushdown', 3, [10, 15], { lastReps: [12, 20], role: 'Triceps' }),
      ]),
      day('Lower', [
        topSet('back-squat', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 210 }),
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('leg-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('standing-calf-raise', 4, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
        iso('cable-crunch', 3, [10, 20], { role: 'Abs (loaded)' }),
      ]),
      day('Push', [
        comp('incline-db-press', 4, [8, 12], { rir: [3, 1], rest: 150, role: 'Upper chest' }),
        comp('machine-chest-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid chest' }),
        iso('incline-cable-fly', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Chest (stretch)' }),
        iso('lateral-raise', 4, [12, 20], { role: 'Side delts' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
      day('Pull', [
        comp('pullup', 3, [6, 10], { rir: [2, 1], rest: 150, role: 'Vertical pull' }),
        comp('seated-cable-row', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('db-pullover', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Lats (stretch)' }),
        iso('reverse-pec-deck', 3, [12, 20], { role: 'Rear delts' }),
        iso('bayesian-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Biceps long head' }),
        iso('hammer-curl', 2, [10, 15], { role: 'Brachialis' }),
      ]),
      day('Legs', [
        comp('hack-squat', 4, [8, 12], { rir: [3, 1], rest: 180, role: 'Quad-biased squat' }),
        comp('bulgarian-split-squat', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Single-leg' }),
        iso('lying-leg-curl', 3, [10, 15], { role: 'Hamstrings' }),
        iso('leg-extension', 3, [12, 20], { role: 'Quad isolation' }),
        iso('seated-calf-raise', 4, [10, 20], { tempo: STRETCH_TEMPO, role: 'Soleus' }),
      ]),
    ],
  },

  // ---------------------------------------------------------------- 5-Day PPLUL
  {
    id: 'tpl-pplul',
    name: 'Push·Pull·Legs·Upper·Lower — 5 Day',
    description:
      'The other 5-day hybrid: front-load Push / Pull / Legs early in the week, then an Upper and Lower day to top frequency up to ~2× per muscle.',
    daysPerWeek: 5,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Push', [
        topSet('bench-press', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 210 }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Front delts' }),
        iso('high-low-cable-fly', 3, [12, 15], { tempo: STRETCH_TEMPO, role: 'Chest (stretch)' }),
        iso('cable-lateral-raise', 4, [12, 20], { role: 'Side delts' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
        iso('triceps-pushdown', 2, [12, 20], { role: 'Triceps lateral' }),
      ]),
      day('Pull', [
        comp('barbell-row', 3, [6, 10], { rir: [3, 1], rest: 180, role: 'Horizontal pull' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        iso('reverse-pec-deck', 3, [12, 20], { role: 'Rear delts' }),
        iso('incline-db-curl', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
        iso('hammer-curl', 2, [10, 15], { role: 'Brachialis' }),
        iso('barbell-shrug', 3, [10, 15], { role: 'Traps' }),
      ]),
      day('Legs', [
        topSet('back-squat', [5, 7], 2, [8, 10], { rir: [1, 2], rest: 210 }),
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('leg-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('standing-calf-raise', 4, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
      ]),
      day('Upper', [
        comp('incline-db-press', 4, [8, 12], { rir: [2, 1], rest: 150, role: 'Upper chest' }),
        comp('chest-supported-row', 4, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('machine-lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('bayesian-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Biceps long head' }),
        comp('close-grip-bench', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Triceps compound' }),
      ]),
      day('Lower', [
        comp('hack-squat', 4, [8, 12], { rir: [3, 1], rest: 180, role: 'Quad-biased squat' }),
        comp('bulgarian-split-squat', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Single-leg' }),
        iso('lying-leg-curl', 3, [10, 15], { role: 'Hamstrings' }),
        iso('leg-extension', 3, [12, 20], { role: 'Quad isolation' }),
        iso('seated-calf-raise', 4, [10, 20], { tempo: STRETCH_TEMPO, role: 'Soleus' }),
        iso('hanging-leg-raise', 3, [8, 15], { role: 'Abs' }),
      ]),
    ],
  },

  // ---------------------------------------------- 4-Day High-Frequency Full Body
  {
    id: 'tpl-hf-full-body',
    name: 'High-Frequency Full Body — 4 Day',
    description:
      'An advanced approach: 4 full-body sessions with most muscles trained 4× per week (1–2 exercises each per day). Each day opens with one heavy primary lift, then accessories. Recovery management is the priority.',
    daysPerWeek: 4,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Day 1 (Squat)', [
        topSet('back-squat', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 210 }),
        comp('incline-db-press', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Upper chest' }),
        comp('chest-supported-row', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('seated-leg-curl', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('cable-lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('overhead-triceps-ext', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
      day('Day 2 (Bench)', [
        topSet('bench-press', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 210 }),
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        iso('leg-extension', 2, [12, 20], { role: 'Quad isolation' }),
        iso('reverse-pec-deck', 3, [12, 20], { role: 'Rear delts' }),
        iso('incline-db-curl', 2, [8, 12], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
      ]),
      day('Day 3 (Hinge)', [
        topSet('romanian-deadlift', [5, 7], 2, [8, 10], { rir: [1, 2], rest: 210 }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Front delts' }),
        comp('seated-cable-row', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        comp('leg-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('triceps-pushdown', 2, [12, 20], { role: 'Triceps' }),
      ]),
      day('Day 4 (Overhead)', [
        topSet('ohp', [4, 6], 2, [6, 8], { rir: [1, 2], rest: 180 }),
        comp('hack-squat', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Quad-biased squat' }),
        comp('pullup', 3, [6, 10], { rir: [2, 1], rest: 150, role: 'Vertical pull' }),
        iso('lying-leg-curl', 2, [10, 15], { role: 'Hamstrings' }),
        iso('bayesian-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Biceps long head' }),
        iso('standing-calf-raise', 3, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
      ]),
    ],
  },

  // ---------------------------------------------------------------- Powerbuilding
  {
    id: 'tpl-powerbuilding',
    name: 'Powerbuilding — 4 Day',
    description:
      'Strength and size together. Each session opens with a heavy low-rep top set and back-offs on a main lift, then bodybuilding accessories in moderate–high reps. Built on an Upper/Lower frame with the main lifts 2× per week.',
    daysPerWeek: 4,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Lower (Squat)', [
        topSet('back-squat', [3, 5], 3, [5, 6], { rir: [1, 2], rest: 240 }),
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('leg-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('standing-calf-raise', 4, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
      ]),
      day('Upper (Bench)', [
        topSet('bench-press', [3, 5], 3, [5, 6], { rir: [1, 2], rest: 240 }),
        comp('barbell-row', 3, [6, 10], { rir: [3, 1], rest: 180, role: 'Horizontal pull' }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Front delts' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        iso('cable-lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('ez-bar-curl', 3, [8, 12], { role: 'Biceps' }),
      ]),
      day('Lower (Deadlift)', [
        topSet('deadlift', [3, 5], 2, [5, 6], { rir: [1, 2], rest: 240 }),
        comp('front-squat', 3, [6, 10], { rir: [2, 1], rest: 180, role: 'Quad compound' }),
        comp('bulgarian-split-squat', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Single-leg' }),
        iso('lying-leg-curl', 3, [10, 15], { role: 'Hamstrings' }),
        iso('seated-calf-raise', 4, [10, 20], { tempo: STRETCH_TEMPO, role: 'Soleus' }),
      ]),
      day('Upper (Press)', [
        topSet('ohp', [3, 5], 3, [5, 7], { rir: [1, 2], rest: 210 }),
        comp('close-grip-bench', 3, [6, 10], { rir: [2, 1], rest: 150, role: 'Triceps compound' }),
        comp('chest-supported-row', 4, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('cable-rear-delt-fly', 3, [12, 20], { role: 'Rear delts' }),
        iso('incline-db-curl', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
    ],
  },

  // ---------------------------------------------------------------- 2-Day Full Body
  {
    id: 'tpl-full-body-2',
    name: 'Full Body — 2 Day',
    description:
      'A minimalist plan for very busy weeks: two efficient full-body sessions covering every major movement pattern, each muscle 2× per week in as little time as possible.',
    daysPerWeek: 2,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Full Body A', [
        comp('back-squat', 3, [6, 10], { rir: [3, 1], rest: 180, role: 'Primary squat' }),
        comp('bench-press', 3, [6, 10], { rir: [3, 1], rest: 180, role: 'Primary press' }),
        comp('chest-supported-row', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Horizontal pull' }),
        iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('cable-lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('standing-calf-raise', 3, [8, 15], { tempo: STRETCH_TEMPO, role: 'Gastrocnemius' }),
      ]),
      day('Full Body B', [
        comp('romanian-deadlift', 3, [8, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Vertical press' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Vertical pull' }),
        comp('leg-press', 3, [10, 15], { rir: [2, 1], rest: 120, role: 'Quad volume' }),
        iso('ez-bar-curl', 3, [8, 12], { role: 'Biceps' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
    ],
  },

  // ---------------------------------------------------------------- Knee-Resilient U/L
  {
    id: 'tpl-knee-resilient',
    name: 'Knee-Resilient Upper / Lower — 4 Day',
    description:
      'A knee-conscious 4-day split for training around chronic knee pain (e.g. post-ACL). Lower days start with an isometric primer, prioritize quads AND hamstrings, add hip/glute work for knee valgus control, use knee-friendly tempo and single-leg work, and finish with low-impact sled work — no jumping or impact. Load pain-guided: keep knee pain ≤3/10 during, settling to baseline by the next morning. Not medical advice — clear your loading with your surgeon/PT.',
    daysPerWeek: 4,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Lower A — Quad focus', [
        hold('wall-sit', 3, [30, 45], { role: 'Isometric primer' }),
        comp('heels-elevated-squat', 4, [8, 12], {
          rir: [3, 1],
          rest: 150,
          tempo: '3-1-3-0',
          role: 'Primary quad (tempo)',
        }),
        iso('leg-extension', 3, [10, 15], { tempo: '3-0-1-0', role: 'Quad isolation' }),
        iso('step-down', 3, [8, 12], { rir: [2, 1], rest: 90, role: 'Single-leg eccentric' }),
        iso('banded-lateral-walk', 2, [12, 20], { rir: [1, 0], rest: 60, role: 'Glute med / valgus' }),
        mk(
          'backward-sled-drag',
          [
            s(3, 5, 1, 90, { label: 'Trip' }),
            s(3, 5, 1, 90, { label: 'Trip' }),
            s(3, 5, 0, 90, { label: 'Trip' }),
          ],
          'Low-impact capacity',
        ),
      ]),
      day('Upper A', [
        comp('incline-db-press', 4, [8, 12], { rir: [2, 1], rest: 150, role: 'Upper chest' }),
        comp('chest-supported-row', 4, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        comp('machine-shoulder-press', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Front delts' }),
        comp('lat-pulldown', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }),
        iso('cable-lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('ez-bar-curl', 3, [8, 12], { role: 'Biceps' }),
        iso('triceps-pushdown', 3, [10, 15], { lastReps: [12, 20], role: 'Triceps' }),
      ]),
      day('Lower B — Posterior / Hip', [
        comp('romanian-deadlift', 4, [6, 10], { rir: [3, 2], rest: 180, role: 'Hip hinge' }),
        iso('seated-leg-curl', 4, [8, 15], { tempo: STRETCH_TEMPO, role: 'Hamstrings (stretch)' }),
        iso('nordic-curl', 3, [3, 6], { rir: [2, 1], rest: 120, role: 'Eccentric hamstring' }),
        comp('hip-thrust', 3, [8, 15], { rir: [2, 1], rest: 120, role: 'Glutes' }),
        iso('back-extension-45', 3, [10, 15], { role: 'Posterior chain' }),
        iso('tke', 3, [12, 20], { rir: [1, 0], rest: 60, role: 'Quad activation' }),
        iso('tibialis-raise', 3, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' }),
        mk(
          'sled-push',
          [
            s(3, 5, 1, 120, { label: 'Trip' }),
            s(3, 5, 1, 120, { label: 'Trip' }),
            s(3, 5, 0, 120, { label: 'Trip' }),
          ],
          'Low-impact capacity',
        ),
      ]),
      day('Upper B', [
        comp('ohp', 4, [6, 10], { rir: [3, 1], rest: 150, role: 'Vertical press' }),
        comp('pullup', 3, [6, 10], { rir: [2, 1], rest: 150, role: 'Vertical pull' }),
        comp('seated-cable-row', 3, [10, 12], { rir: [2, 1], rest: 120, role: 'Mid-back' }),
        iso('db-pullover', 2, [10, 15], { tempo: STRETCH_TEMPO, role: 'Lats (stretch)' }),
        iso('cable-rear-delt-fly', 3, [12, 20], { role: 'Rear delts' }),
        iso('incline-db-curl', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Biceps (stretch)' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
      ]),
    ],
  },
  // ------------------------------------------------ Knee Priority (patellar tendon)
  // Built from three bodies of evidence rather than from the PPL leg days:
  //  - Staged tendon loading (Malliaras 2015): isometrics are the low-irritation
  //    entry point and can run most days; slow isotonic loading is the stage
  //    that actually remodels the tendon, every second day, not daily.
  //  - Isometric joint-angle specificity: strength carries over only ~±20°
  //    from the trained angle, so the holds rotate through 0–30°, 60°, 90° and
  //    long-length split squat instead of repeating one position.
  //  - Neuromuscular exercise (NEMEX / GLA:D) for meniscus- and cartilage-
  //    damaged knees: bodyweight patterns, knee over foot, progressed by level.
  // Isometric pain relief is NOT treated as a given: the replication trials
  // are mixed, so the holds are here for load tolerance and angle coverage.
  {
    id: 'tpl-knee-priority',
    revision: 10,
    name: 'Knee Priority — Phase 1: Settle',
    description:
      'Knee pain relief and even legs first, upper body held at maintenance. Built for patellar-tendon pain below the kneecap, on a knee that tolerates slow load better than impact.\n\nEvery session is built to fit in about an hour. THE WEEK: three knee days (Mon / Wed / Fri) with a day between each, because slow loaded tendon work needs about 48 hours to recover. The days in between carry a short, low-load rehab block — hamstring, hip, balance — instead of more quad work. Every day has an isometric, and no two days use the same one: 60° (leg-extension hold), 0–30° (TKE hold), 90° (Spanish squat) and long-length (split squat). Strength from a hold only carries about 20° either side of the angle you train, so one position every day was covering one slice of the range.\n\nWARM-UP: every day but Saturday opens with a logged warm-up — backward incline walk on knee days, bike on upper days; swap either way. Go until the knee feels ready, then log the minutes it took. Over a few weeks that log tells you whether you need 5 minutes, 10 or more, and whether it is shrinking as the tendon settles.\n\nWARM-UP SETS: the first set of each knee lift and of the first two upper lifts is marked W — about half your working weight (or a higher box on sit-to-stands and a lower step on step-downs), well short of failure. Log it like any set; it never counts toward your weekly sets or the progression advice, so it can go as light as the knee needs that day.\n\nPER LEG: surgical side first, and the good side matches the surgical side’s reps — it does not get to do more. Rest on per-leg lifts is short on purpose: each leg rests while the other works, so the listed rest is the extra pause after both are done. If a lift’s symmetry sits under 80% for two weeks, add one extra set on the surgical side only.\n\nTHE PAIN RULE: ≤3/10 during, back to baseline by the next morning. Morning pain above baseline → drop the next knee day a step (less depth, a lower box, less load). Swelling → drop back a week. Swelling matters more than pain here; it is the warning sign for the cartilage.\n\nPROGRESSION: holds — add load, not time, once 45 s feels easy. Bodyweight lifts — lower box, deeper range, then dumbbells, in that order. If the app ever suggests adding load on a leg exercise on a day your knee check-in reads yellow or red, it holds that advice back and says so — the check-in outranks the numbers.\n\nRUNNING PREP: both calf heads are trained now, not just the tendon-friendly one — bent-knee (soleus) on Saturday alongside a straight-knee (gastrocnemius) set, since the calf as a whole absorbs several times bodyweight per running stride. Hip abduction gets a second, loaded slot on Knee B, on top of Saturday’s banded walk.\n\nPHASE 2 (heavier slow loading, deeper range) WHEN: 6+ weeks in, pain ≤3/10 and settled by morning, no swelling for two weeks, and 10 slow step-downs per leg at ≤2/10.\nPHASE 3 (hops, skipping, walk-jog) WHEN: single-leg press at 1.5× bodyweight for 4–8 reps per leg with pain under 3/10, and leg symmetry at 90%+ on the per-leg lifts.\n\nNot medical advice. Running volume is your surgeon’s call, not this program’s.',
    daysPerWeek: 6,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Knee A — Quad angles & stairs', [
        warmUp('backward-incline-walk', [5, 15]),
        // The 60° hold: the angle that loads the patellar tendon most, done on the
        // machine so each leg's load can be logged and compared.
        perLeg(hold('iso-leg-extension', 4, [30, 45], { rest: 45, role: 'Quad isometric @ 60°, per leg' })),
        // Literally the stairs-down movement, trained deliberately, slow on the
        // way down. Progress box height only while it stays at 3/10 or less.
        withWarmup(perLeg(iso('step-down', 3, [8, 12], { tempo: '3-1-1-0', rir: [3, 2], rest: 45, role: 'Stairs-down control, per leg' })), [8, 10]),
        // The one machine lift kept, for two reasons: slow heavy loading is the
        // best-supported long-term treatment for patellar tendon pain, and
        // single-leg press at 1.5x bodyweight is the Phase 3 gate. Single leg so
        // it measures the gap instead of letting the good leg hide it.
        withWarmup(perLeg(comp('leg-press', 3, [10, 15], { tempo: '3-0-3-0', rir: [3, 2], rest: 60, role: 'Slow single-leg press — the Phase 3 gate lift' })), [10, 12]),
        mk('backward-sled-drag', [
          s(3, 5, 1, 60, { label: 'Trip' }), s(3, 5, 1, 60, { label: 'Trip' }), s(3, 5, 0, 60, { label: 'Trip' }),
        ], 'Concentric-only quad capacity'),
        iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' }),
      ]),
      day('Upper A + hamstring & hip', [
        warmUp('stationary-bike', [5, 10]),
        // Rehab block first: end-of-session slots are the ones that get skipped.
        // Hamstring at both ends of its range — the graft side lags in each.
        perLeg(hold('banded-hamstring-iso', 3, [30, 45], { rest: 30, role: 'Hamstring isometric @ 60–90°, per leg' })),
        perLeg(hold('single-leg-bridge-hold', 2, [20, 45], { rest: 30, role: 'Hamstring isometric, long length, per leg' })),
        withWarmup(comp('bench-press', 3, [5, 8], { rir: [2, 1], rest: 180, role: 'Heavy press' }), [8, 10]),
        withWarmup(comp('barbell-row', 3, [6, 10], { rir: [2, 1], rest: 120, role: 'Horizontal pull' }), [8, 10]),
        comp('smith-incline-press', 2, [6, 10], { rir: [2, 1], rest: 120, role: 'Upper chest' }),
        comp('lat-pulldown', 2, [8, 12], { rir: [2, 1], rest: 90, role: 'Lats' }),
        iso('cable-lateral-raise', 3, [12, 20], { rest: 60, role: 'Side delts' }),
        iso('overhead-triceps-ext', 2, [10, 15], { tempo: STRETCH_TEMPO, rest: 60, role: 'Triceps long head' }),
        iso('bayesian-curl', 2, [10, 15], { tempo: STRETCH_TEMPO, rest: 60, role: 'Biceps long head' }),
      ]),
      day('Knee B — Hamstring & posterior', [
        warmUp('backward-incline-walk', [5, 15]),
        // The 90° hold, once a week rather than every day.
        hold('spanish-squat', 4, [45, 45], { rest: 60, role: 'Quad isometric @ 90°' }),
        withWarmup(perLeg(iso('seated-leg-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, rir: [3, 1], rest: 45, role: 'Hamstrings, per leg (surgical first)' })), [10, 12]),
        withWarmup(comp('romanian-deadlift', 3, [8, 12], { rir: [3, 2], rest: 120, role: 'Hip hinge' }), [8, 10]),
        iso('nordic-curl', 2, [4, 6], { rir: [2, 1], rest: 90, role: 'Eccentric hamstring' }),
        perLeg(comp('single-leg-hip-thrust', 3, [10, 15], { rir: [2, 1], rest: 45, role: 'Glute/hamstring, per leg' })),
        // Second direct hip-abduction slot — the banded walk on Saturday is an
        // activation dose, not the loaded, progressive work the patellofemoral
        // trials actually dosed (2-3 sets, 60-80% effort, 2-3x/week). Starting
        // at 2 sets rather than 3: Glutes already run high from secondary
        // credit on nearly every unilateral leg lift.
        iso('hip-abduction', 2, [12, 20], { rest: 60, role: 'Hip abduction — glute medius, frontal plane' }),
        mk('sled-push', [
          s(3, 5, 1, 60, { label: 'Trip' }), s(3, 5, 1, 60, { label: 'Trip' }), s(3, 5, 0, 60, { label: 'Trip' }),
        ], 'Low-impact capacity'),
      ]),
      day('Upper B + control & balance', [
        warmUp('stationary-bike', [5, 10]),
        // The 0–30° hold: the shallow range none of the other holds reach, and
        // the lowest kneecap pressure of the four — the one to use on a bad day.
        perLeg(hold('banded-tke-hold', 3, [30, 45], { rest: 30, role: 'Quad isometric @ 0–30°, per leg' })),
        perLeg(iso('star-excursion', 2, [3, 5], { rir: [2, 1], rest: 30, role: 'Single-leg control — laps, per leg' })),
        withWarmup(comp('ohp', 3, [5, 8], { rir: [2, 1], rest: 150, role: 'Vertical press' }), [8, 10]),
        withWarmup(comp('neutral-pulldown', 3, [8, 12], { rir: [2, 1], rest: 90, role: 'Vertical pull' }), [10, 12]),
        comp('incline-db-press', 2, [8, 12], { rir: [2, 1], rest: 120, role: 'Upper chest' }),
        comp('meadows-row', 2, [8, 12], { rir: [2, 1], rest: 90, role: 'Mid-back, per side' }),
        iso('behind-body-cable-lateral', 3, [12, 20], { rest: 60, role: 'Side delts' }),
        iso('cable-rear-delt-fly', 2, [12, 20], { rest: 60, role: 'Rear delts' }),
        iso('skullcrusher', 2, [8, 12], { rest: 60, tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
        iso('preacher-curl', 2, [8, 12], { rest: 60, role: 'Biceps' }),
      ]),
      day('Knee C — Functional (bodyweight)', [
        warmUp('backward-incline-walk', [5, 15]),
        // The long-length hold, single leg, so the good side can't take over.
        perLeg(hold('split-squat-iso', 3, [30, 45], { rest: 60, role: 'Quad isometric, long length, per leg' })),
        // The neuromuscular day: bodyweight patterns done for alignment and
        // evenness, not load. Knee over the middle of the foot on every rep.
        withWarmup(iso('sit-to-stand', 3, [8, 12], { tempo: '3-1-1-0', rir: [3, 2], rest: 60, role: 'Even weight, both legs — lower the box to progress' }), [8, 10]),
        perLeg(iso('reverse-lunge', 3, [8, 12], { rir: [3, 2], rest: 60, role: 'Single leg, per leg' })),
        perLeg(iso('step-up', 2, [8, 12], { rir: [3, 2], rest: 60, role: 'Drive with the top leg, per leg' })),
        perLeg(iso('lateral-lunge', 2, [6, 10], { rir: [3, 2], rest: 60, role: 'Side-to-side control, per leg' })),
        mk('backward-sled-drag', [
          s(3, 5, 1, 90, { label: 'Trip' }), s(3, 5, 1, 90, { label: 'Trip' }), s(3, 5, 0, 90, { label: 'Trip' }),
        ], 'Concentric-only quad capacity'),
        iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' }),
      ]),
      day('Conditioning, ankle & hip', [
        // Aerobic base for an eventual walk-jog, with the pattern closest to
        // running. Swap in the bike or elliptical week to week for variety.
        mk('incline-walk', [s(20, 20, 0, 60, { label: 'Min' })], 'Zone 2 aerobic base'),
        // Moved here from the knee and upper days to keep those under an hour:
        // none of it loads the patellar tendon, so it costs the tendon's
        // recovery day nothing.
        perLeg(iso('leg-press-calf-raise', 2, [10, 20], { rest: 30, role: 'Soleus (bent knee), per leg' })),
        perLeg(hold('bent-knee-calf-hold', 2, [30, 45], { rest: 30, role: 'Soleus isometric, per leg' })),
        // Straight-knee gastrocnemius work, which the program never had: every
        // other calf slot is bent-knee soleus bias. The calf as a whole takes
        // 3-8x bodyweight per running stride, so both heads need training
        // before a return to running, not just the tendon-friendly one.
        perLeg(iso('single-leg-calf-raise', 2, [12, 20], { rir: [2, 0], rest: 45, role: 'Gastrocnemius (straight knee), per leg' })),
        perLeg(hold('single-leg-balance-bosu', 2, [30, 45], { rest: 30, role: 'Eyes closed once steady, per leg' })),
        iso('banded-lateral-walk', 2, [12, 20], { rir: [1, 0], rest: 45, role: 'Glute med — knee over foot' }),
        perLeg(hold('copenhagen-plank', 2, [15, 30], { rest: 30, role: 'Adductors, per side' })),
        perLeg(hold('side-plank', 2, [20, 45], { rest: 30, role: 'Lateral trunk & glute med, per side' })),
        iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' }),
        iso('machine-crunch', 2, [10, 15], { rest: 60, role: 'Abs' }),
        iso('hanging-leg-raise', 2, [8, 15], { rest: 60, role: 'Abs' }),
      ]),
    ],
  },
  // ------------------------------------------------ Knee-Resilient PPL — Phase 1
  // The six-day Push/Pull/Legs, with the rehab principles of Knee Priority
  // folded into just two lower-body days. Both leg days blend quad and
  // posterior work, so each one loads the patellar tendon and the graft-side
  // hamstring (slow loaded work twice a week, with 2-3 days between). Heavy
  // compounds get a warm-up set plus two working sets; everything lighter keeps
  // three. Isometrics land three times a week on three different angles: Push A
  // (0-30 degrees), Legs A (60) and Legs B (90).
  {
    id: 'tpl-ppl-knee-p1',
    revision: 10,
    name: 'Knee-Resilient PPL — Phase 1',
    description:
      'Push / Pull / Legs six days a week, with two lower-body days that blend quad and posterior work, built around knee pain relief and rehabilitating toward running again.\n\nLEG DAYS (Wed / Sat): each opens with a logged backward-incline-walk warm-up — go until the knee feels ready and log the minutes. Surgical side first on every per-leg lift, and the good side matches its reps. The first set of the main knee lifts is a warm-up set (W): about half your working weight, never counted as a working set. Legs A is the single-leg day (step-down, sled drag, single-leg RDL, single-leg calf raise); Legs B is mostly both legs (barbell box squat, Nordic, leg curl), with the leg extension and single-leg hip thrust as its single-leg lifts. Calves are trained both ways, bent-knee and straight-knee, and calves, shins and hips are paired inside the blocks instead of left as finishers.\n\nISOMETRICS, THREE TIMES A WEEK on three different angles, since strength from a hold only carries about 20° either side of the angle you train: Push A at 0–30° (TKE hold) plus a long-length hamstring hold, Legs A at 60° (leg-extension hold), Legs B at 90° (Spanish squat).\n\nSETS: heavy compounds are a warm-up plus two working sets taken close to failure; lighter upper-body lifts are three, and Legs B runs two hard sets per exercise. Pairs marked with a superset letter alternate a set of each, so the rest is shared.\n\nWEEKLY REP WAVES (upper body): the weeks of a block cycle base (as written) → heavier (fewer reps, 30 s more rest — presses never below 8 reps) → pump (more reps, 30 s less rest) and repeat, and the last week of the block is the deload. The app sets the targets for you when a session starts. Leg exercises keep their written targets.\n\nTHE PAIN RULE: ≤3/10 during, back to baseline by the next morning. A yellow or red knee check-in holds back load advice on leg lifts, and Step back trims a set from each knee lift for the day. Swelling means drop back.\n\nMOVE TO PHASE 2 WHEN: 6+ weeks in, pain ≤3/10 and settled by morning, no swelling for two weeks, and 10 slow step-downs per leg at ≤2/10. PHASE 3 (hops, skipping, walk-jog): gates come from your Baseline Test Day results — reps, hold times and symmetry, each with pain ≤3/10 and no next-morning swelling — not from a load target.\n\nNot medical advice. Running volume is your surgeon’s call, not this program’s.',
    daysPerWeek: 6,
    repWaves: true,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Push A', [
        // The 0-30 degree hold and a long-length hamstring hold, first so they
        // get done: end-of-session slots are the ones that stop happening.
        perLeg(hold('banded-tke-hold', 2, [30, 45], { rest: 30, role: 'Quad isometric @ 0–30°, per leg' })),
        perLeg(hold('single-leg-bridge-hold', 2, [20, 45], { rest: 30, role: 'Hamstring isometric, long length, per leg' })),
        // 10-15 reps: less shoulder pain and less fatigue than the old 5-8.
        withWarmup(comp('bench-press', 2, [10, 15], { rir: [2, 1], rest: 150, role: 'Chest press — 10–15 reps' }), [8, 10]),
        withWarmup(comp('machine-chest-press', 2, [8, 12], { rir: [2, 1], rest: 150, role: 'Upper chest — incline setting, seat at 2, don’t lock out' }), [10, 12]),
        comp('machine-shoulder-press', 3, [8, 12], { rir: [2, 1], rest: 150, role: 'Front delts' }),
        iso('lateral-raise', 3, [12, 20], { role: 'Side delts' }),
        iso('skullcrusher', 3, [8, 12], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
        iso('machine-crunch', 3, [10, 15], { role: 'Abs (loaded flexion)' }),
      ]),
      day('Pull A', [
        withWarmup(comp('chest-supported-row', 2, [6, 10], { rir: [2, 1], rest: 180, role: 'Horizontal pull — Smith row, chest on the top of the bench' }), [8, 10]),
        withWarmup(comp('lat-pulldown', 2, [8, 12], { rir: [2, 1], rest: 120, role: 'Lats' }), [10, 12]),
        // One row and one pulldown is enough horizontal/vertical pulling; the
        // second row slot goes to the lower back instead.
        iso('back-extension-45', 2, [12, 15], { rir: [3, 2], rest: 60, role: 'Lower back — round up through the spine, stop level with the legs; bodyweight first' }),
        iso('cable-rear-delt-fly', 2, [12, 20], { role: 'Rear delts, one arm at a time — reps per arm' }),
        iso('behind-body-cable-lateral', 3, [12, 20], { role: 'Side delts (stretch)' }),
        iso('preacher-curl', 3, [8, 12], { role: 'Biceps — preacher machine, both arms' }),
        iso('hammer-curl', 3, [10, 15], { role: 'Brachialis — preacher machine, metal handle, one arm at a time' }),
      ]),
      day('Legs A — Quad & hinge', [
        warmUp('backward-incline-walk', [5, 10]),
        // 60 degrees: the angle that loads the patellar tendon most.
        perLeg(hold('iso-leg-extension', 2, [30, 45], { rest: 30, role: 'Quad isometric @ 60°, per leg' })),
        // Literally the stairs-down movement, slow on the way down.
        withWarmup(perLeg(iso('step-down', 3, [8, 12], { tempo: '3-1-1-0', rir: [3, 2], rest: 45, role: 'Stairs-down control, per leg' })), [8, 10]),
        // Backward sled drag in place of the single-leg press: concentric-only
        // quad work, so it loads the quads with little patellar-tendon stress.
        mk('backward-sled-drag', [
          s(3, 5, 5, 60, { label: 'Warm-up', warmup: true }),
          s(3, 5, 2, 60, { label: 'Trip' }), s(3, 5, 2, 60, { label: 'Trip' }), s(3, 5, 1, 60, { label: 'Trip' }),
        ], 'Backward drag — slow, balanced step to step'),
        // Single-leg RDL in place of the barbell RDL: the hinge without the
        // lower-back load, and each hamstring has to do its own work.
        withWarmup(perLeg(comp('single-leg-rdl', 2, [8, 12], { rir: [3, 2], rest: 60, role: 'Hinge, per leg — drive the back leg up' })), [8, 10]),
        // Calf and shin are antagonists, so they share the rest.
        ss('legs-a-calf', perLeg(iso('single-leg-calf-raise', 3, [12, 20], { rir: [2, 0], rest: 0, role: 'Gastrocnemius (straight knee), per leg' }))),
        ss('legs-a-calf', iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' })),
      ]),
      day('Push B', [
        // Seated on the Smith: no lower-back strain, and the fixed path keeps the
        // bar even when one shoulder wants to take over.
        withWarmup(comp('smith-seated-press', 2, [8, 12], { rir: [2, 1], rest: 180, role: 'Vertical press — end the set when one side starts to lag' }), [8, 10]),
        withWarmup(comp('smith-incline-press', 2, [6, 10], { rir: [2, 1], rest: 180, role: 'Upper chest' }), [8, 10]),
        iso('pec-deck', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Chest (stretch)' }),
        iso('cable-lateral-raise', 4, [12, 20], { role: 'Side delts' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Triceps long head' }),
        iso('triceps-pushdown', 3, [12, 20], { role: 'Triceps lateral' }),
        iso('hanging-leg-raise', 3, [8, 15], { role: 'Abs (pelvis curl)' }),
      ]),
      day('Pull B', [
        withWarmup(comp('neutral-pulldown', 2, [8, 12], { rir: [2, 1], rest: 120, role: 'Vertical pull' }), [10, 12]),
        withWarmup(comp('single-arm-db-row', 2, [8, 12], { rir: [2, 1], rest: 120, role: 'Mid-back, per arm — bench at about 45°, full stretch at the bottom' }), [10, 12]),
        iso('straight-arm-pulldown', 2, [12, 20], { tempo: STRETCH_TEMPO, role: 'Lats (isolation)' }),
        iso('face-pull', 3, [12, 20], { role: 'Rear delts, both arms at once — low cable' }),
        iso('bayesian-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, role: 'Biceps long head' }),
        iso('cable-curl', 2, [10, 15], { role: 'Biceps — back against the cable stand, heaviest curl of the week' }),
        iso('wrist-roller', 2, [2, 5], { rest: 60, role: 'Forearms (both directions)' }),
      ]),
      // Two-leg day: one single-leg lift (leg extension, where the side-to-side
      // gap is) and everything else on both legs; the single-leg work lives on
      // Legs A and Push A. Calves, shins and hips are paired into the blocks
      // rather than left as finishers, because finishers get skipped.
      day('Legs B — Posterior & control', [
        warmUp('backward-incline-walk', [5, 10]),
        // 90 degrees, once a week; the lateral walk fills the rest.
        ss('legs-b-1', hold('spanish-squat', 3, [45, 45], { rest: 15, role: 'Quad isometric @ 90°' })),
        ss('legs-b-1', iso('banded-lateral-walk', 2, [12, 20], { rir: [1, 0], rest: 45, role: 'Glute med — knee over foot' })),
        // Barbell box squat, by request, in place of the sit-to-stand: the box
        // keeps the depth fixed, and the sets stop 2-3 reps short of failure.
        ss('legs-b-2', withWarmup(comp('barbell-box-squat', 2, [6, 10], { tempo: '3-1-1-0', rir: [3, 2], rest: 30, role: 'Box just above parallel, sit softly, weight even — no shift to the good leg' }), [8, 10])),
        ss('legs-b-2', iso('bent-knee-calf-raise', 2, [15, 20], { rir: [1, 0], rest: 90, role: 'Soleus, both legs, on the box edge' })),
        ss('legs-b-3', perLeg(iso('leg-extension', 2, [10, 15], { tempo: '3-0-3-0', rir: [2, 1], rest: 30, role: 'Quad, per leg (surgical first)' }))),
        ss('legs-b-3', iso('nordic-curl', 2, [4, 6], { rir: [2, 1], rest: 60, role: 'Eccentric hamstring' })),
        // Back by request: it gets the glute working. Kept short — the legs
        // alternate with no rest between them, 30 s after each round.
        perLeg(comp('single-leg-hip-thrust', 2, [10, 15], { rir: [2, 1], rest: 30, role: 'Glutes, per leg — legs back to back, surgical side first' })),
        ss('legs-b-4', (() => {
          const curl = iso('seated-leg-curl', 2, [10, 15], { tempo: STRETCH_TEMPO, rir: [2, 1], rest: 30, role: 'Hamstrings, both legs — optional third set surgical side only' })
          // The optional set is taken to failure (RIR 0), which also keeps the
          // set description from merging it with the two-leg sets.
          const scheme = [
            ...(curl.scheme ?? []),
            s(10, 15, 0, 30, { tempo: STRETCH_TEMPO, label: 'Surgical side only — optional' }),
          ]
          return { ...curl, scheme, sets: scheme.length }
        })()),
        ss('legs-b-4', iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 60, role: 'Lower leg' })),
      ]),
    ],
  },
  // ------------------------------------------------ Upper/Lower + Run, Phase 2
  // Five fixed days that fit a real week: legs Monday and Thursday (72 h
  // apart), upper Tuesday (chest) and Friday morning (back), an easy run on
  // Saturday, Sunday and Wednesday off. Phase 2 of the knee progression: the
  // isometrics become short primers and the main leg work moves to slow heavy
  // loading (3 s up, 3 s down), with depth progressed before load. Heavy chest
  // and heavy back are on different days; only accessories are paired.
  {
    id: 'tpl-ulr-knee-p2',
    revision: 7,
    name: 'Knee-Resilient Upper/Lower + Run — Phase 2',
    description:
      'Five days a week on fixed weekdays: Mon Lower A · Tue Upper A (push) · Wed off · Thu Lower B · Fri (AM) Upper B (pull) · Sat Run · Sun off. Legs are 72 hours apart; the run sits 48 hours after Lower B and 48 hours before Monday’s legs.\n\nPHASE 2 (knee): the isometric holds are short primers before the main work, and the leg lifts move to slow heavy loading — 3 s up, 3 s down where marked. Progress depth first, then tempo, then load, one change at a time. Add load only at the top of the rep range with 2 reps in reserve and pain ≤3/10. Surgical (right) side first on every per-leg lift; the good side matches its reps. Thursday’s leg curl ends with one set on the right (graft) leg only.\n\nUPPER DAYS: Tuesday is push (chest, shoulders, triceps), Friday is pull (back, rear delts, biceps). Heavy lifts are straight sets; only accessories are paired (↔ means back to back, rest after the pair). Upper-body rep targets follow the weekly rep wave: base → heavier (presses never below 8 reps) → pump, repeating, with the last week of the block the deload.\n\nRUN (Saturday): easy pace you can talk at, walk breaks fine. Log minutes in the reps box and miles in the weight box. Start around 30–35 minutes and add about 5 minutes every 1–2 weeks, only when the next morning’s check-in is at your normal with no swelling — aiming for about 60 minutes before a half-marathon plan.\n\nTHE PAIN RULE: ≤3/10 during, back to baseline by the next morning. Swelling means back off. A yellow check-in → Step back; red → skip knee work that day.\n\nPHASE 3 (hops, skipping, more running) WHEN: surgical-side single-leg calf raise 25+ bodyweight reps, step-downs at full depth with a dumbbell at ≤2/10, and 4 weeks with no swelling.\n\nNot medical advice. Running volume is your surgeon’s call, not this program’s.',
    daysPerWeek: 5,
    repWaves: true,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Lower A — Single-leg & stairs', [
        warmUp('backward-incline-walk', [8, 10]),
        hold('spanish-squat', 2, [45, 45], { rest: 30, role: 'Primer @ 90° — a warm-up hold, not max effort' }),
        mk('backward-sled-drag', [
          s(3, 5, 5, 60, { label: 'Warm-up', warmup: true }),
          s(3, 5, 2, 60, { label: 'Trip' }), s(3, 5, 2, 60, { label: 'Trip' }), s(3, 5, 1, 60, { label: 'Trip' }),
        ], 'Backward drag — slow, balanced step to step'),
        // The ramp set on a low step fixes the cold first set.
        withWarmup(perLeg(iso('step-down', 3, [8, 10], { tempo: '3-1-1-0', rir: [3, 2], rest: 45, role: 'Ramp set on a low step first. Higher step, then a light dumbbell' })), [8, 10]),
        // Before the RDL: the graft-side hamstring gets the Nordic fresh.
        iso('nordic-curl', 2, [4, 6], { rir: [2, 1], rest: 60, role: 'Eccentric hamstring — before the RDL, on fresh hamstrings' }),
        withWarmup(perLeg(comp('single-leg-rdl', 2, [6, 10], { rir: [3, 2], rest: 60, role: 'Hinge, per leg — drive the back leg up' })), [8, 10]),
        ss('la-calf', perLeg(iso('single-leg-calf-raise', 3, [10, 15], { rir: [2, 0], rest: 0, role: 'Hold a dumbbell, slow. Goal: surgical side 25+ bodyweight reps' }))),
        ss('la-calf', iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' })),
      ]),
      day('Upper A — Push', [
        perLeg(hold('banded-tke-hold', 2, [30, 45], { rest: 30, role: 'Kneehab @ 0–30° — green band' })),
        withWarmup(comp('bench-press', 2, [10, 15], { rir: [2, 1], rest: 150, role: 'Chest press — straight sets' }), [8, 10]),
        withWarmup(comp('machine-chest-press', 2, [8, 12], { rir: [2, 1], rest: 150, role: 'Incline setting, seat at 2, don’t lock out' }), [10, 12]),
        withWarmup(comp('smith-seated-press', 2, [8, 12], { rir: [2, 1], rest: 150, role: 'End the set when one side starts to lag' }), [8, 10]),
        iso('behind-body-cable-lateral', 3, [12, 20], { rest: 60, role: 'Side delts' }),
        // Same-muscle pair by request: the pushdown will move a little less
        // weight after the overhead extension, which is expected.
        ss('ua-tris', iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, rest: 15, role: 'Triceps long head — cable at belly height, on the bench' })),
        ss('ua-tris', iso('triceps-pushdown', 3, [10, 15], { rest: 75, role: 'Seated on the incline bench, bar' })),
        iso('machine-crunch', 2, [10, 15], { rest: 60, role: 'Abs — add reps or load past 50×12' }),
      ]),
      day('Lower B — Two-leg & posterior', [
        warmUp('backward-incline-walk', [8, 10]),
        ss('lb-1', perLeg(hold('iso-leg-extension', 2, [30, 30], { rest: 15, role: 'Primer @ 60°, per leg' }))),
        ss('lb-1', iso('banded-lateral-walk', 2, [12, 20], { rir: [1, 0], rest: 45, role: 'Glute med — knee over foot' })),
        ss('lb-2', withWarmup(comp('barbell-box-squat', 2, [6, 10], { tempo: '3-1-3-0', rir: [3, 2], rest: 30, role: '3 s up, 3 s down. Lower the box before adding load' }), [8, 10])),
        ss('lb-2', iso('bent-knee-calf-raise', 2, [15, 20], { rir: [1, 0], rest: 90, role: 'Soleus — hold a dumbbell' })),
        ss('lb-3', perLeg(iso('leg-extension', 2, [8, 12], { tempo: '3-0-3-0', rir: [2, 1], rest: 30, role: 'Quad, per leg — heavier, 3 s up, 3 s down' }))),
        ss('lb-3', iso('nordic-curl', 2, [4, 6], { rir: [2, 1], rest: 60, role: 'Eccentric hamstring' })),
        ss('lb-4', perLeg(comp('single-leg-hip-thrust', 2, [8, 12], { rir: [2, 1], rest: 15, role: 'Dumbbell on the hips — legs back to back' }))),
        ss('lb-4', iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' })),
        (() => {
          const curl = iso('seated-leg-curl', 2, [10, 15], { tempo: STRETCH_TEMPO, rir: [2, 1], rest: 45, role: 'Both legs, then one set on the right (graft) leg' })
          const scheme = [
            ...(curl.scheme ?? []),
            s(10, 15, 0, 45, { tempo: STRETCH_TEMPO, label: 'Right (graft) leg only' }),
          ]
          return { ...curl, scheme, sets: scheme.length }
        })(),
        iso('back-extension-45', 2, [12, 15], { rir: [3, 2], rest: 60, role: 'Lower back — round up through the spine, bodyweight first' }),
      ]),
      day('Upper B — Pull', [
        perLeg(hold('single-leg-bridge-hold', 2, [20, 45], { rest: 30, role: 'Kneehab — graft-side hamstring, long length' })),
        withWarmup(comp('chest-supported-row', 2, [6, 10], { rir: [2, 1], rest: 150, role: 'Smith row — bench at 4, wide grip, bar to the belly button' }), [8, 10]),
        withWarmup(comp('lat-pulldown', 2, [8, 12], { rir: [2, 1], rest: 120, role: 'Wide grip' }), [10, 12]),
        ss('ub-lats', comp('single-arm-db-row', 2, [8, 12], { rir: [2, 1], rest: 30, role: 'Per arm — 45° bench, full stretch, row to the hip' })),
        ss('ub-lats', iso('straight-arm-pulldown', 2, [12, 20], { tempo: STRETCH_TEMPO, rest: 60, role: 'Lats — arms straight, stand far enough out' })),
        ss('ub-delts', iso('cable-lateral-raise', 4, [12, 20], { rest: 30, role: 'Single arm — side delts' })),
        ss('ub-delts', iso('face-pull', 3, [12, 20], { rest: 60, role: 'Rear delts — low cable' })),
        iso('bayesian-curl', 3, [10, 15], { tempo: STRETCH_TEMPO, rest: 60, role: 'Biceps long head' }),
        iso('cable-curl', 2, [10, 15], { rest: 60, role: 'Back against the cable stand — heaviest curl of the week' }),
      ]),
      day('Run — Easy', [
        mk('easy-run', [s(30, 35, 0, 0, { label: 'Min' })], 'Easy pace you can talk at — minutes in the reps box, miles in the weight box'),
      ]),
    ],
  },
  // ------------------------------------------------ Lower + Push/Pull + Run, Phase 2
  // One leg day (Monday) carrying all the knee work, push and pull days that
  // each open with a different kneehab hold, a run-prep block before the
  // Wednesday long run, and a Saturday that is either an easy run or a
  // shoulders-and-arms lift. Runs are logged in the app: miles and minutes.
  {
    id: 'tpl-lpp-run-p2',
    revision: 1,
    name: 'Knee-Resilient Lower + Push/Pull + Run — Phase 2',
    description:
      'Five days: Mon Lower · Tue Push · Wed Run prep + long run · Thu off · Fri (AM) Pull · Sat Easy run OR Upper C · Sun off. Pick one of the two Saturday days each week — if the morning knee check-in is yellow, lift instead of running.\n\nKNEEHAB: every lifting day opens with a different hold — Spanish squat (90°) Monday, leg-extension hold (60°) Tuesday, long-lever bridge hold (graft-side hamstring) Friday, TKE hold (0–30°) on Upper C.\n\nMONDAY carries all the leg work, Phase 2: slow heavy loading (3 s up, 3 s down where marked), depth before load, one change at a time. Add load only at the top of the rep range with 2 reps in reserve and pain ≤3/10. Surgical (right) side first on every per-leg lift.\n\nRUNS: log miles and minutes in the app. Wednesday’s long run is easy and conversational (treadmill at 1% incline in winter); add about 5 minutes every 1–2 weeks toward 60, only after a normal morning check-in with no swelling. If Monday left you sore, keep Wednesday short and easy. The run-prep block covers what running needs most: ankle range, the soleus, single-leg balance, hip stability and the side of the trunk.\n\nUPPER DAYS follow the weekly rep wave: base → heavier (presses never below 8 reps) → pump, repeating, with the last week of the block the deload. Runs and the leg day are never changed by the wave.\n\nTHE PAIN RULE: ≤3/10 during, back to baseline by the next morning. Swelling means back off.\n\nNot medical advice. Running volume is your surgeon’s call, not this program’s.',
    daysPerWeek: 5,
    repWaves: true,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Mon — Lower', [
        warmUp('backward-incline-walk', [8, 10]),
        hold('spanish-squat', 2, [45, 45], { rest: 30, role: 'Kneehab primer @ 90° — not max effort' }),
        mk('backward-sled-drag', [
          s(3, 5, 5, 60, { label: 'Warm-up', warmup: true }),
          s(3, 5, 2, 60, { label: 'Trip' }), s(3, 5, 2, 60, { label: 'Trip' }), s(3, 5, 1, 60, { label: 'Trip' }),
        ], 'Backward drag — slow, balanced step to step'),
        withWarmup(perLeg(iso('step-down', 3, [8, 10], { tempo: '3-1-1-0', rir: [3, 2], rest: 45, role: 'Ramp set on a low step first. Higher step, then a light dumbbell' })), [8, 10]),
        ss('mon-1', withWarmup(comp('barbell-box-squat', 2, [6, 10], { tempo: '3-1-3-0', rir: [3, 2], rest: 30, role: '3 s up, 3 s down. Lower the box before adding load' }), [8, 10])),
        ss('mon-1', perLeg(iso('single-leg-calf-raise', 3, [10, 15], { rir: [2, 0], rest: 90, role: 'Hold a dumbbell. Goal: surgical side 25+ bodyweight reps' }))),
        ss('mon-2', perLeg(iso('leg-extension', 2, [8, 12], { tempo: '3-0-3-0', rir: [2, 1], rest: 30, role: 'Quad, per leg — 3 s up, 3 s down' }))),
        ss('mon-2', iso('nordic-curl', 2, [4, 6], { rir: [2, 1], rest: 60, role: 'Eccentric hamstring' })),
        perLeg(comp('single-leg-rdl', 2, [6, 10], { rir: [3, 2], rest: 60, role: 'Hinge, per leg — drive the back leg up' })),
        iso('back-extension-45', 2, [12, 15], { rir: [3, 2], rest: 60, role: 'Lower back — round up through the spine, bodyweight first' }),
      ]),
      day('Tue — Push', [
        ss('tue-k', perLeg(hold('iso-leg-extension', 2, [30, 30], { rest: 15, role: 'Kneehab @ 60°, per leg' }))),
        ss('tue-k', iso('tibialis-raise', 2, [15, 25], { rir: [1, 0], rest: 45, role: 'Lower leg' })),
        withWarmup(comp('smith-incline-press', 2, [8, 12], { rir: [2, 1], rest: 150, role: 'Upper chest' }), [8, 10]),
        iso('pec-deck', 3, [10, 15], { tempo: STRETCH_TEMPO, rest: 90, role: 'Peg at 2, deep stretch, slow lowering' }),
        withWarmup(comp('smith-seated-press', 2, [8, 12], { rir: [2, 1], rest: 150, role: 'End the set when one side starts to lag' }), [8, 10]),
        iso('behind-body-cable-lateral', 3, [12, 20], { rest: 60, role: 'Side delts' }),
        iso('overhead-triceps-ext', 3, [10, 15], { tempo: STRETCH_TEMPO, rest: 60, role: 'Triceps long head — cable at belly height, on the bench' }),
        iso('triceps-pushdown', 3, [10, 15], { rest: 60, role: 'Seated on the incline bench, bar' }),
        iso('machine-crunch', 2, [10, 15], { rest: 60, role: 'Abs — add reps or load past 50×12' }),
      ]),
      day('Wed — Run prep + long run', [
        iso('ankle-knee-to-wall', 2, [10, 10], { rir: [4, 4], rest: 15, role: 'Per leg — heel stays down' }),
        perLeg(hold('bent-knee-calf-hold', 2, [30, 45], { rest: 30, role: 'Soleus — moderate, not to failure' })),
        perLeg(hold('single-leg-balance-bosu', 2, [30, 30], { rest: 15, role: 'Floor or pad — eyes closed as it gets easy' })),
        iso('banded-lateral-walk', 2, [12, 20], { rir: [2, 1], rest: 30, role: 'Hip stability — knee over foot' }),
        hold('side-plank', 2, [20, 40], { rest: 30, role: 'Each side — log one side, do both' }),
        iso('leg-swings', 1, [10, 10], { rir: [4, 4], rest: 0, role: 'Each direction, per leg — right before the run' }),
        mk('easy-run', [s(30, 60, 0, 0, { label: 'Min' })], 'Long run — easy pace, treadmill at 1% incline'),
      ]),
      day('Fri — Pull', [
        perLeg(hold('single-leg-bridge-hold', 2, [20, 45], { rest: 30, role: 'Kneehab — graft-side hamstring, long length' })),
        withWarmup(comp('chest-supported-row', 2, [6, 10], { rir: [2, 1], rest: 150, role: 'Smith row — bench at 4, wide grip, bar to the belly button' }), [8, 10]),
        comp('neutral-pulldown', 2, [8, 12], { rir: [2, 1], rest: 120, role: 'Pull to the belly — lower lats' }),
        ss('fri-lats', comp('single-arm-db-row', 2, [8, 12], { rir: [2, 1], rest: 30, role: 'Per arm — 45° bench, full stretch, row to the hip' })),
        ss('fri-lats', iso('straight-arm-pulldown', 2, [12, 20], { tempo: STRETCH_TEMPO, rest: 60, role: 'Lats — arms straight, stand far enough out' })),
        ss('fri-delts', iso('cable-lateral-raise', 3, [12, 20], { rest: 30, role: 'Single arm — side delts' })),
        ss('fri-delts', iso('face-pull', 3, [12, 20], { rest: 60, role: 'Rear delts — low cable' })),
        iso('bayesian-curl', 2, [10, 15], { tempo: STRETCH_TEMPO, rest: 60, role: 'Biceps long head' }),
        iso('cable-curl', 2, [10, 15], { rest: 60, role: 'Back against the stand — skip first on a tight morning' }),
      ]),
      day('Sat — Easy run', [
        mk('easy-run', [s(20, 30, 0, 0, { label: 'Min' })], 'Easy run — or do Upper C instead. A yellow check-in means lift'),
      ]),
      day('Sat — Upper C (shoulders & arms)', [
        perLeg(hold('banded-tke-hold', 2, [30, 45], { rest: 30, role: 'Kneehab @ 0–30° — green band' })),
        comp('machine-shoulder-press', 3, [8, 12], { rir: [2, 1], rest: 120, role: 'Bench at 9' }),
        ss('sat-delts', iso('lateral-raise', 3, [12, 20], { rest: 30, role: 'Side delts' })),
        ss('sat-delts', iso('reverse-pec-deck', 3, [12, 20], { rest: 60, role: 'Rear delts' })),
        ss('sat-arms', iso('skullcrusher', 3, [8, 12], { tempo: STRETCH_TEMPO, rest: 30, role: 'Triceps long head' })),
        ss('sat-arms', iso('hammer-curl', 3, [10, 15], { rest: 60, role: 'Brachialis' })),
      ]),
    ],
  },
  // ------------------------------------------------ Pilates Sculpt (mat)
  // Four mat sessions of about 45 minutes, built like a Pilates class: the
  // Hundred to warm up, a core series, a main block, back extension and side
  // work, then a stretch. Two days add dumbbells and kettlebells, because the
  // evidence for mat Pilates is strongest for flexibility, balance and core
  // endurance and weakest for strength. No machines. Logged as one row per set:
  // moves done on each side are counted per side in the reps box.
  {
    id: 'tpl-pilates-sculpt',
    revision: 1,
    name: 'Pilates Sculpt — 4 Day (Mat)',
    description:
      'Four mat Pilates sessions a week, about 45 minutes each, with core work every day. Two are classical mat (Core & Glutes, and a Full Flow), and two add dumbbells and kettlebells (Lower Body Sculpt, Upper Body & Posture). No machines.\n\nTHE CLASS SHAPE: every session opens with the Hundred (breathe in for 5 pumps, out for 5), moves through a core series and a main block, and ends with back extension, side work and a stretch. Pairs and groups with the same letter run straight through like a class, one after another, with the rest at the end of the round.\n\nHOW TO MOVE: slow and controlled, exhale on the effort. Quality beats reps. If the neck strains in curled-up moves, rest the head down. If the low back lifts off the mat, bend the knees or raise the legs higher.\n\nPER SIDE: moves done on one side at a time (circles, side-lying leg series, curtsy lunge, side plank, rows) log the reps or seconds for one side; do the same on the other.\n\nPROGRESSION, in this order: (1) more reps or seconds within the range; (2) a harder version of the same move — roll-up with bent knees → full roll-up, teaser prep (feet down) → one leg → full teaser, knee push-ups → full; (3) a heavier dumbbell or kettlebell, one step at a time.\n\nWHAT TO EXPECT: research on mat Pilates in healthy adults shows the clearest gains in flexibility, balance and core endurance; the dumbbell and kettlebell work is there for strength. Not medical advice.',
    daysPerWeek: 4,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Core & Glutes', [
        iso('pilates-hundred', 1, [100, 100], { rir: [2, 2], rest: 30, role: 'Warm-up — breathe in 5 pumps, out 5' }),
        iso('pilates-roll-up', 2, [6, 10], { rir: [2, 1], rest: 30, role: 'Bend the knees until it is smooth' }),
        iso('pilates-single-leg-circles', 2, [5, 8], { rir: [3, 3], rest: 15, role: 'Each direction — one set per leg' }),
        iso('pilates-rolling-like-a-ball', 1, [8, 10], { rir: [3, 3], rest: 30, role: 'Control and balance' }),
        // The stomach series, straight through.
        ss('A', iso('pilates-single-leg-stretch', 2, [10, 16], { rir: [2, 1], rest: 0, role: 'Stomach series' })),
        ss('A', iso('pilates-double-leg-stretch', 2, [8, 12], { rir: [2, 1], rest: 0, role: 'Stomach series' })),
        ss('A', iso('pilates-criss-cross', 2, [10, 16], { rir: [2, 1], rest: 45, role: 'Stomach series' })),
        ss('B', iso('pilates-bridge', 3, [12, 15], { rir: [2, 1], rest: 15, role: 'Dumbbell or kettlebell on the hips' })),
        ss('B', iso('pilates-side-leg-series', 3, [10, 15], { rir: [2, 1], rest: 45, role: 'Per side' })),
        hold('pilates-swimming', 2, [20, 40], { rest: 30, role: 'Back extension' }),
        ss('C', iso('pilates-spine-stretch', 1, [5, 6], { rir: [4, 4], rest: 0, role: 'Stretch' })),
        ss('C', iso('pilates-saw', 1, [6, 8], { rir: [4, 4], rest: 0, role: 'Stretch' })),
      ]),
      day('Lower Body Sculpt', [
        iso('pilates-hundred', 1, [100, 100], { rir: [2, 2], rest: 30, role: 'Warm-up — breathe in 5 pumps, out 5' }),
        iso('kb-goblet-squat', 3, [10, 15], { tempo: '3-1-1-0', rir: [3, 1], rest: 60, role: 'Slow down, pulse at the bottom on the last set' }),
        ss('A', iso('kb-deadlift', 3, [8, 12], { rir: [3, 1], rest: 15, role: 'Hinge — learn this before the swing' })),
        ss('A', iso('dead-bug', 3, [8, 12], { rir: [2, 1], rest: 60, role: 'Core' })),
        ss('B', iso('curtsy-lunge', 2, [8, 12], { rir: [2, 1], rest: 15, role: 'Per leg' })),
        ss('B', hold('side-plank', 2, [20, 40], { rest: 45, role: 'Per side' })),
        ss('C', iso('kb-swing', 3, [12, 20], { rir: [2, 1], rest: 15, role: 'Power from the hips' })),
        ss('C', iso('pilates-teaser', 3, [4, 8], { rir: [2, 1], rest: 60, role: 'Start with the prep: feet down' })),
        iso('pilates-side-leg-series', 2, [12, 15], { rir: [1, 0], rest: 15, role: 'Per side — band above the knees to progress' }),
        iso('pilates-mermaid', 1, [4, 6], { rir: [4, 4], rest: 0, role: 'Stretch, per side' }),
      ]),
      day('Upper Body & Posture', [
        iso('pilates-hundred', 1, [100, 100], { rir: [2, 2], rest: 30, role: 'Warm-up — breathe in 5 pumps, out 5' }),
        ss('A', iso('pilates-push-up', 3, [5, 10], { rir: [2, 1], rest: 15, role: 'Knees down until full reps are clean' })),
        ss('A', hold('pilates-swimming', 3, [20, 40], { rest: 45, role: 'Back extension' })),
        ss('B', iso('single-arm-db-row', 3, [10, 12], { rir: [2, 1], rest: 15, role: 'Per arm' })),
        ss('B', iso('pilates-leg-pull-front', 3, [6, 10], { rir: [2, 1], rest: 45, role: 'Core — forearms to make it easier' })),
        // The arm series, light dumbbells, straight through like a class.
        ss('C', iso('lateral-raise', 2, [12, 15], { rir: [2, 1], rest: 0, role: 'Arm series — light dumbbells' })),
        ss('C', iso('hammer-curl', 2, [12, 15], { rir: [2, 1], rest: 0, role: 'Arm series' })),
        ss('C', iso('db-rear-delt-fly', 2, [12, 15], { rir: [2, 1], rest: 0, role: 'Arm series' })),
        ss('C', iso('overhead-db-ext', 2, [12, 15], { rir: [2, 1], rest: 60, role: 'Arm series' })),
        iso('kb-halo', 2, [6, 10], { rir: [3, 2], rest: 30, role: 'Each direction' }),
        ss('D', iso('pilates-swan', 2, [5, 8], { rir: [2, 1], rest: 15, role: 'Back extension' })),
        ss('D', iso('pilates-criss-cross', 2, [12, 16], { rir: [1, 0], rest: 30, role: 'Core' })),
        iso('pilates-mermaid', 1, [4, 6], { rir: [4, 4], rest: 0, role: 'Stretch, per side' }),
      ]),
      day('Full Mat Flow', [
        // Roughly the classical beginner order, flowing with short rests.
        iso('pilates-hundred', 1, [100, 100], { rir: [2, 2], rest: 15, role: 'Warm-up — breathe in 5 pumps, out 5' }),
        iso('pilates-roll-up', 2, [6, 10], { rir: [2, 1], rest: 15 }),
        iso('pilates-single-leg-circles', 2, [5, 8], { rir: [3, 3], rest: 15, role: 'Each direction — one set per leg' }),
        iso('pilates-rolling-like-a-ball', 1, [8, 10], { rir: [3, 3], rest: 15 }),
        ss('A', iso('pilates-single-leg-stretch', 1, [10, 16], { rir: [1, 1], rest: 0, role: 'Stomach series' })),
        ss('A', iso('pilates-double-leg-stretch', 1, [8, 12], { rir: [1, 1], rest: 0, role: 'Stomach series' })),
        ss('A', iso('pilates-criss-cross', 1, [10, 16], { rir: [1, 1], rest: 15, role: 'Stomach series' })),
        iso('pilates-spine-stretch', 1, [5, 6], { rir: [4, 4], rest: 15, role: 'Stretch' }),
        iso('pilates-saw', 1, [6, 8], { rir: [4, 4], rest: 15, role: 'Stretch' }),
        iso('pilates-swan', 2, [5, 8], { rir: [2, 1], rest: 15 }),
        iso('pilates-side-leg-series', 2, [10, 15], { rir: [2, 1], rest: 15, role: 'Per side' }),
        iso('pilates-teaser', 2, [4, 8], { rir: [2, 1], rest: 15, role: 'Prep, one leg or full' }),
        hold('pilates-swimming', 2, [20, 40], { rest: 15 }),
        iso('pilates-leg-pull-front', 2, [6, 10], { rir: [2, 1], rest: 15 }),
        hold('side-plank', 2, [20, 40], { rest: 15, role: 'Per side' }),
        iso('pilates-bridge', 2, [10, 15], { rir: [2, 1], rest: 15 }),
        iso('pilates-mermaid', 1, [4, 6], { rir: [4, 4], rest: 0, role: 'Stretch, per side' }),
      ]),
    ],
  },
  // ------------------------------------------------ Baseline Test Day
  // A one-off assessment, repeated every 4-6 weeks, that decides where each
  // movement starts in the late-stage program. Symmetry alone can mislead —
  // the good leg often loses function too — so each test is read three ways:
  // leg against leg, against an absolute benchmark where a real one exists
  // (only the heel raise has one), and by how the knee responds afterward.
  // Ordered so fatiguing tests come last and don't spoil the skill tests.
  {
    id: 'tpl-baseline-tests',
    revision: 1,
    name: 'Baseline Test Day',
    description:
      'A one-off assessment, repeated every 4–6 weeks, that shows where each movement should start — not just how even your legs are. Do it fresh: a rest day or an easy day, not after a hard leg session. Everything is logged per leg, surgical side first, so the app works out symmetry for you.\n\nHOW TO READ IT: (1) leg against leg — the Progress tab shows each test’s symmetry; (2) against a real benchmark where one exists — only the single-leg heel raise has one, roughly 25–29 reps for adults under 40; (3) how the knee responds — log your worst pain during the day, then check in the next morning, and treat swelling as the stop sign. A good leg that has quietly lost ground can make symmetry look better than it is, so retests against your own earlier numbers matter as much as the percentage.\n\nHOPS ARE IMPACT: do the single and triple hop only if hopping is already comfortable at 2/10 pain or less, and skip them on any day your knee check-in is yellow or red. Everything else here is low impact.\n\nDISTANCES (reach and hops) are logged in centimetres in the reps box. The two crane-scale force tests at the end are optional — skip them if you don’t have one yet.\n\nSTOP any test for pain over 3/10, a feeling of giving way, or a hamstring or calf cramp. Note it and move on.\n\nNot medical advice.',
    daysPerWeek: 1,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Baseline Test Day', [
        // Skill tests first, while fresh.
        perLeg(mk('test-balance', [s(10, 60, 0, 60, { isHold: true, label: 'Test' }), s(10, 60, 0, 60, { isHold: true, label: 'Test' })], 'Eyes closed, floor — seconds, best of 2')),
        perLeg(mk('test-reach', [s(30, 90, 0, 45, { label: 'Test' }), s(30, 90, 0, 45, { label: 'Test' }), s(30, 90, 0, 45, { label: 'Test' })], 'Anterior reach in cm, best of 3')),
        // Impact tests next — optional, only if hopping is already comfortable.
        perLeg(mk('test-single-hop', [s(60, 200, 0, 60, { label: 'Test' }), s(60, 200, 0, 60, { label: 'Test' }), s(60, 200, 0, 60, { label: 'Test' })], 'Distance in cm, best of 3 — only if hopping is comfortable')),
        perLeg(mk('test-triple-hop', [s(200, 600, 0, 90, { label: 'Test' }), s(200, 600, 0, 90, { label: 'Test' })], 'Total distance in cm, best of 2 — only if hopping is comfortable')),
        // Fatiguing tests last, one set to fatigue each.
        perLeg(mk('test-single-leg-sit-to-stand', [s(5, 25, 0, 180, { label: 'To fatigue' })], 'Reps to fatigue, same box height every time')),
        perLeg(mk('test-heel-raise', [s(5, 30, 0, 180, { label: 'To fatigue' })], 'Reps to fatigue — about 25–29 is typical under 40')),
        perLeg(mk('test-bridge-hold', [s(10, 60, 0, 180, { isHold: true, label: 'To fatigue' })], 'Seconds to fatigue — release if the hamstring cramps')),
        perLeg(hold('side-plank', 1, [20, 60], { rest: 120, role: 'Seconds to fatigue, per side' })),
        hold('wall-sit', 1, [30, 90], { rest: 120, role: 'Seconds to fatigue at about 90° — both legs' }),
        // Optional: needs a crane scale.
        perLeg(mk('test-quad-force', [s(1, 1, 0, 60, { label: 'Test' }), s(1, 1, 0, 60, { label: 'Test' }), s(1, 1, 0, 60, { label: 'Test' })], 'Optional, crane scale — peak lb, best of 3')),
        perLeg(mk('test-hamstring-force', [s(1, 1, 0, 60, { label: 'Test' }), s(1, 1, 0, 60, { label: 'Test' }), s(1, 1, 0, 60, { label: 'Test' })], 'Optional, crane scale — peak lb, best of 3')),
      ]),
    ],
  },
  // ------------------------------------------------ Shoulder & Arm Blaster
  // A single stand-alone session: the overhead press alone while fresh, then
  // antagonist supersets — heavy pairs before high-rep pairs, because whatever
  // comes first in a session gets the most reps and load. Pushing and pulling
  // muscles alternate, so each rests while the other works: the same volume as
  // straight sets in less time.
  {
    id: 'tpl-shoulder-arm-blaster',
    revision: 2,
    name: 'Shoulder & Arm Blaster',
    description:
      'One session for shoulders and arms, about 50 minutes: heavy first, then high rep, in supersets. No warm-up slot — ramp into the overhead press with a couple of lighter sets of your own.\n\nA — overhead press on its own: a top set and two back-offs, full rest.\nB — heavy pair: close-grip bench ↔ barbell curl, 6–8 reps. 60 s between, 90 s after the round.\nC — high-rep pair: overhead triceps extension ↔ Bayesian curl, 12–15 then a 20–25 last round. 30 s between, 60 s after.\nD — high-rep pair: cable lateral raise ↔ reverse pec deck, straight through, 60 s after.\nE — finisher: hammer curl ↔ rope pushdown, 15–20, straight through.\n\nEach pair works opposite muscles, so one rests while the other works. Nothing here loads the knee.',
    daysPerWeek: 1,
    createdAt: 0,
    builtIn: true,
    days: [
      day('Shoulder & Arm Blaster', [
        topSet('ohp', [5, 7], 2, [8, 10], { rir: [1, 2], rest: 150, role: 'Heavy press — top set + back-offs' }),
        // In a superset the first exercise's rest is the pause before the next
        // one, and the last exercise's rest is the one after the round.
        ss('B', comp('close-grip-bench', 3, [6, 8], { rir: [2, 1], rest: 60, role: 'Heavy triceps' })),
        ss('B', comp('barbell-curl', 3, [6, 8], { rir: [2, 1], rest: 90, role: 'Heavy biceps' })),
        ss('C', iso('overhead-triceps-ext', 3, [12, 15], { tempo: STRETCH_TEMPO, rest: 30, lastReps: [20, 25], role: 'Triceps long head — high rep' })),
        ss('C', iso('bayesian-curl', 3, [12, 15], { tempo: STRETCH_TEMPO, rest: 60, lastReps: [20, 25], role: 'Biceps long head — high rep' })),
        ss('D', iso('cable-lateral-raise', 3, [15, 20], { rest: 0, lastReps: [20, 30], role: 'Side delts — high rep' })),
        ss('D', iso('reverse-pec-deck', 3, [15, 25], { rest: 60, role: 'Rear delts — high rep' })),
        ss('E', iso('hammer-curl', 2, [15, 20], { rir: [1, 0], rest: 0, role: 'Finisher — brachialis & forearms' })),
        ss('E', iso('rope-pushdown', 2, [15, 20], { rir: [1, 0], rest: 45, role: 'Finisher — triceps' })),
      ]),
    ],
  },
]

/**
 * The built-in template a saved plan came from. Matches on the recorded source
 * id, falling back to the name for plans saved before that link existed.
 */
export function sourceTemplateFor(plan: Plan): Plan | undefined {
  return (
    TEMPLATES.find((t) => t.id === plan.sourceTemplateId) ??
    TEMPLATES.find((t) => t.name === plan.name)
  )
}

/**
 * True when the source template's programming has been revised since this plan
 * was cloned or last refreshed. Compares recorded revisions rather than diffing
 * the days, so the user's own edits are never mistaken for an upstream change.
 */
export function templateUpdateAvailable(plan: Plan): boolean {
  const t = sourceTemplateFor(plan)
  if (!t?.revision) return false
  return (plan.sourceTemplateRevision ?? 0) < t.revision
}
