import { baselineFor, dayTime, daysWithoutSwelling } from './knee'
import type { Exercise, KneeCheckin, LoggedSet, MuscleGroup, Session, Unit } from '../types'
import { EXERCISE_BY_ID } from '../data/exercises'
import { LANDMARKS } from '../data/landmarks'
import { e1rm, sessionVolume, weeklySetsByMuscle } from './stats'
import { progressionAdvice } from './progression'
import { symmetrySummary, LSI_TARGET } from './symmetry'

/**
 * Build a compact, readable training report for review.
 *
 * The full JSON export is the backup format — complete, but far too large to
 * paste into a conversation from a phone. This is the other half: everything
 * needed to make programming decisions (what was lifted, how it moved, where
 * weekly volume lands against the landmarks) in a few hundred lines of text.
 *
 * Plain text on purpose — it survives copy/paste anywhere, unlike JSON, which
 * chat clients love to mangle.
 */

const DAY_MS = 24 * 60 * 60 * 1000

function ymd(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

/**
 * A set as logged, e.g. "185×8@1" — weight × reps @ RIR. Per-leg sets read
 * "S 40×12 / G 55×12@1": surgical side first, then the good side.
 */
function setStr(st: {
  weight: number
  reps: number
  rir?: number
  good?: { weight: number; reps: number }
  target?: { warmup?: boolean }
}): string {
  const one = (w: number, r: number) => (w > 0 ? `${num(w)}×${r}` : `BW×${r}`)
  const base =
    st.good && st.good.reps > 0
      ? `S ${one(st.weight, st.reps)} / G ${one(st.good.weight, st.good.reps)}`
      : one(st.weight, st.reps)
  const out = st.rir != null ? `${base}@${st.rir}` : base
  return st.target?.warmup ? `w:${out}` : out
}

interface Exposure {
  date: number
  deload?: boolean
  wave?: 'base' | 'heavy' | 'pump'
  sets: LoggedSet[]
  /** The note typed on this exercise in that session, if any. */
  note?: string
  /** Heaviest set, breaking ties on reps — so bodyweight work ranks by reps. */
  best: { weight: number; reps: number }
  bestE1rm: number
}

/**
 * One entry per session in which the exercise was actually trained, oldest
 * first. Only completed sets count: a set left unticked is work that didn't
 * happen, and including it would overstate both volume and progress.
 */
function exposuresOf(sessions: Session[], exerciseId: string): Exposure[] {
  const out: Exposure[] = []
  for (const s of sessions) {
    const ex = s.exercises.find((e) => e.exerciseId === exerciseId)
    if (!ex) continue
    const sets = ex.sets.filter((st) => st.done)
    if (sets.length === 0) continue
    let best = { weight: sets[0].weight, reps: sets[0].reps }
    let bestE1rm = 0
    for (const st of sets) {
      if (st.weight > best.weight || (st.weight === best.weight && st.reps > best.reps)) {
        best = { weight: st.weight, reps: st.reps }
      }
      bestE1rm = Math.max(bestE1rm, e1rm(st.weight, st.reps))
    }
    out.push({ date: s.date, deload: s.deload, wave: s.wave, sets, best, bestE1rm, note: ex.note?.trim() || undefined })
  }
  return out.sort((a, b) => a.date - b.date)
}

export interface ReviewOptions {
  sessions: Session[]
  customExercises: Exercise[]
  unit: Unit
  /** Morning knee check-ins, reported alongside the session knee-pain scores. */
  kneeCheckins?: KneeCheckin[]
  /**
   * Standing per-exercise notes (setup, cues, how it went). They carry the
   * context the numbers can't — a seat setting, a swap, "did these for reps" —
   * so a reviewer doesn't misread the sets.
   */
  exerciseNotes?: Record<string, string>
  /** How far back to report in detail. */
  days?: number
  now?: number
}

/**
 * Equipment where a swap is even possible. Bodyweight, band and sled work is
 * logged with a token load and often very high reps or seconds — a wall sit at
 * "1 x 65" is 65 seconds, not 65 lb for one, and a tibialis raise really does go
 * to 50 reps. Applying the swap heuristic there produced more false alarms than
 * findings and taught the reader to skim past the whole section.
 */
const LOADED: ReadonlySet<string> = new Set(['Barbell', 'Dumbbell', 'Kettlebell', 'Machine', 'Cable', 'Smith'])

/**
 * Entries that are almost certainly mis-typed rather than remarkable.
 *
 * The common one by far is weight and reps entered into each other's field —
 * "10 × 135" for a 135 lb set of 10. That inflates the estimated 1RM enormously
 * and, worse, makes the next session look like a huge jump when it's simply the
 * first one typed correctly. Left unflagged, every trend built on top is wrong,
 * so the report says so instead of quietly reporting nonsense.
 */
function suspectReason(
  st: { weight: number; reps: number; rir?: number },
  ctx: { loaded: boolean; otherWeights: number[] },
): string | null {
  // Most specific first: one explanation per set, or the list becomes noise.
  if (ctx.loaded) {
    if (st.weight > 0 && st.weight <= 30 && st.reps >= 35) {
      return `looks like weight and reps are swapped — did you mean ${st.reps}×${st.weight}?`
    }
    if (st.reps > 50) return 'reps over 50'
    // A load far outside the rest of the session is a fat-finger, not a jump:
    // ramping sets stay within a comfortable ratio of each other, so 2.5x the
    // median of the day's other sets is well clear of any real progression.
    const others = ctx.otherWeights.filter((w) => w > 0).sort((a, b) => a - b)
    if (st.weight > 0 && others.length >= 2) {
      const median = others[Math.floor(others.length / 2)]
      if (median > 0 && st.weight >= median * 2.5) {
        return `${num(st.weight)} is far outside the rest of that session (${others
          .map(num)
          .join(', ')}) — likely a typo`
      }
    }
  }
  if (st.reps === 0) return 'no reps recorded'
  if (st.rir != null && st.rir > 6) return `RIR ${st.rir} is outside 0–6`
  return null
}

/** True when the report has no training in it — nothing worth sending. */
export function isEmptyReport(report: string): boolean {
  return report.includes('nothing to review')
}

export function buildReviewReport(opts: ReviewOptions): string {
  const { sessions, customExercises, unit, kneeCheckins = [], exerciseNotes: notes = {}, days = 90, now = Date.now() } = opts
  const nameOf = (id: string) =>
    EXERCISE_BY_ID[id]?.name ?? customExercises.find((e) => e.id === id)?.name ?? id
  const metaOf = (id: string) =>
    EXERCISE_BY_ID[id] ?? customExercises.find((e) => e.id === id)

  // Only sessions with at least one completed set describe real training.
  const logged = sessions
    .filter((s) => s.exercises.some((e) => e.sets.some((st) => st.done)))
    .sort((a, b) => a.date - b.date)

  const out: string[] = []
  out.push('SPOTTER — TRAINING REVIEW')
  out.push(`Generated ${ymd(now)} · loads in ${unit}`)

  if (logged.length === 0) {
    out.push('')
    out.push('No completed sets logged yet — nothing to review.')
    return out.join('\n')
  }

  const first = logged[0].date
  const last = logged[logged.length - 1].date
  out.push(
    `${logged.length} workouts logged, ${ymd(first)} → ${ymd(last)} (${
      Math.round((last - first) / DAY_MS) + 1
    } days)`,
  )

  // ---------------------------------------------------------------- adherence
  out.push('')
  out.push('## FREQUENCY (last 6 weeks)')
  for (let w = 5; w >= 0; w--) {
    const end = now - w * 7 * DAY_MS
    const start = end - 7 * DAY_MS
    const inWeek = logged.filter((s) => s.date > start && s.date <= end)
    const sets = inWeek.reduce(
      (t, s) => t + s.exercises.reduce((n, e) => n + e.sets.filter((x) => x.done).length, 0),
      0,
    )
    const vol = inWeek.reduce((t, s) => t + sessionVolume(s), 0)
    out.push(
      `  ${ymd(start + DAY_MS)}..${ymd(end)}  ${inWeek.length} sessions · ${sets} sets · ${num(
        Math.round(vol),
      )} ${unit} volume`,
    )
  }

  // ------------------------------------------------------- volume vs landmarks
  out.push('')
  out.push('## WEEKLY SETS BY MUSCLE (last 7 days, RIR-weighted vs landmarks)')
  const weekly = weeklySetsByMuscle(sessions, customExercises, 7, now)
  const muscles = Object.keys(LANDMARKS) as MuscleGroup[]
  for (const m of muscles) {
    const v = weekly[m] ?? 0
    const l = LANDMARKS[m]
    // Below MV is worse than below MEV, so it must not read as the quieter of
    // the two — both are flagged, and the untrained case is called out plainly.
    const zone =
      v <= 0
        ? 'NOT TRAINED'
        : v < l.mv[0]
          ? 'BELOW MV (not even maintaining)'
          : v < l.mev[0]
            ? 'BELOW MEV'
            : v < l.mav[0]
              ? 'effective'
              : v <= l.mrv
                ? 'productive'
                : 'OVER MRV'
    out.push(
      `  ${m.padEnd(11)} ${num(v).padStart(5)}  MEV ${l.mev[0]}-${l.mev[1]} · MAV ${
        l.mav[0]
      }-${l.mav[1]} · MRV ${l.mrv}  → ${zone}`,
    )
  }

  // ------------------------------------------------------------ leg symmetry
  const sym = symmetrySummary(logged)
  if (sym.length > 0) {
    out.push('')
    out.push(`## LEG SYMMETRY (surgical ÷ good, target ≥${LSI_TARGET}%)`)
    for (const row of sym) {
      const d = row.latest.lsi - row.first.lsi
      out.push(
        `  ${nameOf(row.exerciseId).padEnd(30)} ${String(Math.round(row.latest.lsi)).padStart(3)}%` +
          (row.count > 1
            ? `  · from ${Math.round(row.first.lsi)}% over ${row.count} sessions (${d >= 0 ? '+' : ''}${Math.round(d)})`
            : '  · first measurement') +
          (row.latest.byReps ? '  · by reps/seconds' : '  · by e1RM'),
      )
    }
  }

  // --------------------------------------------------------------------- knee
  // Last 28 days of check-ins, each with the worst session pain logged the day
  // before — the pairing the program's next-morning rule is about.
  const kneeFrom = ymd(now - 27 * DAY_MS)
  const kneeRows = kneeCheckins
    .filter((c) => c.day >= kneeFrom)
    .sort((a, b) => (a.day < b.day ? -1 : 1))
  if (kneeRows.length > 0) {
    const base = baselineFor(kneeCheckins, ymd(now + DAY_MS))
    out.push('')
    out.push('## KNEE (morning check-ins, last 28 days)')
    out.push(
      `  normal: ${base ? `pain ${base.pain}${base.stairs != null ? ` · stairs ${base.stairs}` : ''} (median of ${base.n})` : 'not enough check-ins yet'}` +
        ` · no swelling for ${daysWithoutSwelling(kneeCheckins)} days`,
    )
    out.push('  day         pain stairs swelling  | day before: worst session pain')
    for (const c of kneeRows) {
      const prev = ymd(dayTime(c.day) - DAY_MS)
      const before = logged.filter((s) => ymd(s.date) === prev && s.kneePain != null)
      out.push(
        `  ${c.day}  ${String(c.pain).padStart(4)} ${String(c.stairs ?? '—').padStart(6)} ${c.swelling.padEnd(9)} |` +
          (before.length
            ? ' ' + before.map((s) => `${shortName(s.name)} ${s.kneePain}/10`).join(', ')
            : ''),
      )
    }
  }

  // ---------------------------------------------------------------- exercises
  const cutoff = now - days * DAY_MS
  const recent = logged.filter((s) => s.date >= cutoff)
  const ids = Array.from(
    new Set(recent.flatMap((s) => s.exercises.map((e) => e.exerciseId))),
  )

  out.push('')
  out.push(`## EXERCISES (${ids.length} trained in the last ${days} days)`)
  out.push('Per lift: sessions · first → latest top set · best e1RM · trend · engine verdict · your notes')

  const flagged: string[] = []
  const rows = ids
    .map((id) => ({ id, exp: exposuresOf(recent, id) }))
    .filter((r) => r.exp.length > 0)
    .sort((a, b) => b.exp[b.exp.length - 1].date - a.exp[a.exp.length - 1].date)

  for (const { id, exp } of rows) {
    const f = exp[0]
    const l = exp[exp.length - 1]
    // A lift loaded only by bodyweight has no meaningful e1RM — progress there
    // is reps, and reporting "0×0" would read as no data rather than no load.
    const bodyweight = exp.every((e) => e.best.weight === 0)
    // Timed holds put seconds in the reps field, and sled work is logged in
    // trips. An estimated 1RM from either is a meaningless number, and printing
    // one invites decisions based on it.
    const timed = exp.every((e) => e.sets.every((st) => st.target?.isHold))
    const noE1rm = timed || metaOf(id)?.excludeFromVolume === true
    const advice = progressionAdvice(metaOf(id), recent, unit)

    const loaded = !timed && !noE1rm && LOADED.has(metaOf(id)?.equipment ?? '')
    for (const e of exp) {
      for (const st of e.sets) {
        const others = e.sets.filter((x) => x !== st).map((x) => x.weight)
        const why = suspectReason(st, { loaded, otherWeights: others })
        if (why) flagged.push(`  ${ymd(e.date)}  ${nameOf(id)}: ${setStr(st)} — ${why}`)
      }
    }

    out.push('')
    out.push(`### ${nameOf(id)}`)

    const isRun = !!metaOf(id)?.tags?.includes('Run')
    // A set's weight box holds miles and its reps box minutes.
    const runStr = (sets: LoggedSet[]) =>
      sets.map((st) => `${st.reps} min${st.weight ? ` · ${num(st.weight)} mi` : ''}`).join(', ')
    if (isRun) {
      const mins = exp.map((e) => e.sets.reduce((t, st) => t + st.reps, 0))
      const miles = exp.map((e) => e.sets.reduce((t, st) => t + st.weight, 0))
      out.push(
        `  ${exp.length} run${exp.length === 1 ? '' : 's'} · last ${ymd(l.date)} · longest ${Math.max(
          ...mins,
        )} min · farthest ${num(Math.max(...miles))} mi`,
      )
    } else if (noE1rm) {
      const label = timed ? 'timed hold' : 'not load-progressed'
      out.push(
        `  ${exp.length} session${exp.length === 1 ? '' : 's'} · last ${ymd(
          l.date,
        )} · ${label} · no e1RM (${timed ? 'reps field holds seconds' : 'logged in trips/time'})`,
      )
      out.push(
        `  last: ${l.sets.map((st) => (timed ? `${st.reps}s` : setStr(st))).join(', ')}`,
      )
    } else if (bodyweight) {
      const d = l.best.reps - f.best.reps
      out.push(
        `  ${exp.length} session${exp.length === 1 ? '' : 's'} · last ${ymd(
          l.date,
        )} · bodyweight · ${
          exp.length < 2 ? 'first exposure' : `${d >= 0 ? '+' : ''}${d} reps on the top set`
        }`,
      )
      out.push(
        `  top set: BW×${f.best.reps} (${ymd(f.date)}) → BW×${l.best.reps} (${ymd(l.date)})`,
      )
    } else {
      const bestE1rm = Math.max(...exp.map((e) => e.bestE1rm))
      const d = l.bestE1rm - f.bestE1rm
      out.push(
        `  ${exp.length} session${exp.length === 1 ? '' : 's'} · last ${ymd(
          l.date,
        )} · best e1RM ${num(Math.round(bestE1rm))} ${unit} · ${
          exp.length < 2
            ? 'first exposure'
            : `${d >= 0 ? '+' : ''}${num(Math.round(d))} e1RM over ${exp.length} sessions`
        }`,
      )
      out.push(
        `  top set: ${num(f.best.weight)}×${f.best.reps} (${ymd(f.date)}) → ${num(
          l.best.weight,
        )}×${l.best.reps} (${ymd(l.date)})`,
      )
    }

    // The last three sessions in full — the detail progression decisions need.
    for (const e of exp.slice(-3)) {
      out.push(`  ${ymd(e.date)}: ${isRun ? runStr(e.sets) : e.sets.map(setStr).join(', ')}${e.deload ? '  [deload]' : e.wave && e.wave !== 'base' ? `  [${e.wave === 'heavy' ? 'heavier' : 'pump'} week]` : ''}`)
      if (e.note) out.push(`    session note: ${oneLine(e.note)}`)
    }
    const standing = notes[id]?.trim()
    if (standing) out.push(`  your note: ${oneLine(standing)}`)
    // The headline is useful even when the verdict is 'unknown' (which just
    // means the sets carried no prescribed target to judge against).
    if (advice.headline) {
      const label = advice.verdict === 'unknown' ? 'note' : advice.verdict
      out.push(`  engine: ${label} — ${advice.headline}`)
    }
  }

  // Notes on exercises not trained in the window still explain the history
  // (why a lift was dropped, a setup that didn't work), so they're listed too.
  const untrained = Object.entries(notes)
    .filter(([id, n]) => n.trim() && !rows.some((r) => r.id === id))
    .sort(([a], [b]) => nameOf(a).localeCompare(nameOf(b)))
  if (untrained.length > 0) {
    out.push('')
    out.push(`## OTHER EXERCISE NOTES (not trained in the last ${days} days)`)
    for (const [id, n] of untrained) out.push(`  ${nameOf(id)}: ${oneLine(n)}`)
  }

  if (flagged.length > 0) {
    out.push('')
    out.push(`## DATA CHECK — ${flagged.length} entr${flagged.length === 1 ? 'y' : 'ies'} look mis-typed`)
    out.push('Trends that include these are unreliable until they are corrected.')
    out.push(...flagged)
  }

  out.push('')
  out.push('(Sets read weight×reps@RIR. BW = bodyweight. e1RM is an estimate, not a tested max.)')
  return out.join('\n')
}

/** Notes can hold line breaks; the report keeps each on one line. */
function oneLine(text: string): string {
  return text.replace(/\s*\n+\s*/g, ' / ').trim()
}

/** The day's name without the plan prefix: "Knee A" from "Plan · Knee A — Quad angles". */
function shortName(name: string): string {
  const part = name.split(' · ').pop() ?? name
  return part.split(' — ')[0]
}
