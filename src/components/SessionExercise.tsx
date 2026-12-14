import { Icon } from './Icon'
import { RirStepper } from './RirStepper'
import { ExerciseNoteEditor } from './ExerciseNoteEditor'
import { describeScheme, ghostFor, goodGhostFor, isHoldOnly, lastLoggedSets } from '../lib/prescription'
import { exposureSymmetry, fmtLsi, lsiTone, LSI_TARGET, symmetryHistory } from '../lib/symmetry'
import { progressionAdvice } from '../lib/progression'
import { isExerciseDone, sinkDone } from '../lib/displayOrder'
import type { KneeTone } from '../lib/knee'
import type { Exercise, LoggedExercise, LoggedSet, Session, SideSet } from '../types'
import { EXERCISE_BY_ID } from '../data/exercises'
import { useHoldTimer } from '../lib/holdTimer'

/** Everything a card needs to log one exercise. Shared by plain and superset cards. */
export interface ExerciseHandlers {
  onToggleNotes: () => void
  onUpdateSet: (setIndex: number, patch: Partial<LoggedSet>) => void
  onUpdateGood: (setIndex: number, patch: Partial<SideSet>) => void
  onTogglePerLeg: () => void
  onAddSet: () => void
  onRemoveSet: (setIndex: number) => void
  onStepRir: (setIndex: number, delta: number) => void
  onRest: (seconds: number) => void
  onGuide: () => void
  onSwap: () => void
  onRemove: () => void
}

export interface ExerciseView {
  ex: LoggedExercise
  meta?: Exercise
  unit: 'lb' | 'kg'
  sessions: Session[]
  note?: string
  notesOpen: boolean
  deload?: boolean
  /** Today's knee check-in status, so progression advice never pushes past it. */
  kneeTone?: KneeTone
}

type Props = ExerciseView & ExerciseHandlers

/**
 * Completing a set fills anything still blank from the ghost values, so the
 * common case — same as last time, reps as prescribed — is a single tap.
 */
export function completePatch(
  ex: LoggedExercise,
  si: number,
  last: LoggedSet[] | null,
  isTest = false,
): Partial<LoggedSet> {
  const st = ex.sets[si]
  // A test is a measurement: ticking a set must never invent a number. Only
  // what was typed in gets recorded.
  if (isTest) return { done: true }
  const g = ghostFor(last, si, st.target)
  const patch: Partial<LoggedSet> = { done: true }
  if (!st.weight && g.weight) patch.weight = g.weight
  if (!st.reps && g.reps) patch.reps = g.reps
  if (st.rir == null && g.rir != null) patch.rir = g.rir
  // One tap completes both legs: the good side fills from its own ghost too.
  if (ex.perLeg) {
    const gg = goodGhostFor(last, si, g)
    const good = { weight: st.good?.weight ?? 0, reps: st.good?.reps ?? 0 }
    if (!good.weight && gg.weight) good.weight = gg.weight
    if (!good.reps && gg.reps) good.reps = gg.reps
    patch.good = good
  }
  return patch
}

/** Name, prescription, symmetry, advice, actions and notes for one exercise. */
export function ExerciseHead({
  ex,
  meta,
  unit,
  sessions,
  note,
  notesOpen,
  deload,
  kneeTone,
  tag,
  onToggleNotes,
  onTogglePerLeg,
  onGuide,
  onSwap,
  onRemove,
  onUpdateSet,
}: ExerciseView &
  Pick<ExerciseHandlers, 'onToggleNotes' | 'onTogglePerLeg' | 'onGuide' | 'onSwap' | 'onRemove' | 'onUpdateSet'> & {
    /** Superset member tag, e.g. "B1". */
    tag?: string
  }) {
  const scheme = describeScheme(ex.sets, !!meta?.tags?.includes('Test') || !!meta?.tags?.includes('Run'))
  const hasNote = !!(note ?? '').trim()
  // Prior sessions only — advice about today shouldn't read today's own sets.
  const advice = progressionAdvice(meta, sessions, unit, { deload, kneeTone })
  const startTimer = useHoldTimer((s) => s.start)

  // Exercise-level timer. On a timed exercise it saves into the next set not
  // yet ticked; on anything else it's a plain stopwatch that writes nothing,
  // so seconds never land in a reps box.
  function openTimer() {
    const next = ex.sets.findIndex((st) => !st.done)
    const st = next >= 0 ? ex.sets[next] : undefined
    const unit: 'sec' | 'min' | null = st?.target?.isHold ? 'sec' : st?.target?.label === 'Min' ? 'min' : null
    const n = next + 1
    startTimer({
      label: meta?.name ?? 'Timer',
      min: unit ? (st?.target?.repMin ?? 0) : 0,
      max: unit ? (st?.target?.repMax ?? 0) : 0,
      unit: unit ?? 'sec',
      onSave: unit ? (v) => onUpdateSet(next, { reps: v }) : undefined,
      saveTo: unit ? `to set ${n}` : undefined,
    })
  }

  return (
    <>
      <div className="row-between" style={{ gap: 'var(--space-2)' }}>
        {tag && <span className="ss-tag">{tag}</span>}
        <div className="grow">
          <div className="ex-name">{meta?.name ?? 'Exercise'}</div>
          <div className="faint ex-meta">
            {meta ? `${meta.primary} · ${meta.equipment}` : 'Custom'}
          </div>
        </div>
        <button className="icon-btn icon-btn-sm" onClick={onRemove} aria-label="Remove exercise">
          <Icon name="trash" size={16} />
        </button>
      </div>

      {scheme && <div className="presc">{scheme}</div>}

      {ex.perLeg && (() => {
        const today = exposureSymmetry(ex)
        const hist = symmetryHistory(sessions, ex.exerciseId)
        const prev = hist[hist.length - 1]
        const shown = today ?? prev
        if (!shown) {
          return (
            <div className="sym-strip">
              <span className="sym-label">Per leg</span>
              <span className="faint">Surgical side on top, good side below. Symmetry shows once both are logged.</span>
            </div>
          )
        }
        return (
          <div className={`sym-strip tone-${lsiTone(shown.lsi)}`}>
            <span className="sym-label">Symmetry</span>
            <span className="sym-value">{fmtLsi(shown.lsi)}</span>
            <span className="faint grow">
              {today ? 'today' : 'last time'}
              {today && prev ? ` · last ${fmtLsi(prev.lsi)}` : ''} · target {LSI_TARGET}%
            </span>
          </div>
        )
      })()}

      {advice.headline && (
        <div className={`advice tone-${advice.tone}`}>
          {/* An upward trend arrow would be wrong for a back-off or a deload. */}
          <Icon
            name={
              advice.verdict === 'add-load' || advice.verdict === 'add-reps' ? 'trend' : 'info'
            }
            size={14}
          />
          <span className="grow">{advice.headline}</span>
        </div>
      )}

      <div className="ex-actions">
        <button className="btn btn-sm btn-ghost" onClick={onGuide}>
          <Icon name="info" size={15} /> Info
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onToggleNotes}>
          <Icon name="note" size={15} /> Notes
          {hasNote && <span className="dot" aria-label="has a note" />}
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onSwap}>
          <Icon name="swap" size={15} /> Swap
        </button>
        <button className="btn btn-sm btn-ghost" onClick={openTimer}>
          <Icon name="timer" size={15} /> Timer
        </button>
        <button
          className={`btn btn-sm btn-ghost${ex.perLeg ? ' is-on' : ''}`}
          onClick={onTogglePerLeg}
          aria-pressed={!!ex.perLeg}
        >
          Per leg
        </button>
      </div>

      {notesOpen ? (
        <div style={{ marginTop: 'var(--space-2)' }}>
          <ExerciseNoteEditor exerciseId={ex.exerciseId} compact />
        </div>
      ) : (
        hasNote && (
          <button className="note-strip" onClick={onToggleNotes}>
            <Icon name="note" size={13} className="faint" />
            <span className="truncate">{note}</span>
          </button>
        )
      )}
    </>
  )
}

export function SetGridHead({
  unit,
  holds,
  noRir,
  run,
}: {
  unit: 'lb' | 'kg'
  holds: boolean
  /** Tests are measurements, so there is no reps-in-reserve column. */
  noRir?: boolean
  /** A run logs distance in the weight box and minutes in the reps box. */
  run?: boolean
}) {
  return (
    <div className={`setgrid setgrid-head${noRir ? ' setgrid-norir' : ''}`}>
      <div className="center">SET</div>
      <div className="center">{run ? 'MILES' : unit.toUpperCase()}</div>
      <div className="center">{run ? 'MIN' : holds ? 'SEC' : 'REPS'}</div>
      {!noRir && <div className="center">RIR</div>}
      <div />
    </div>
  )
}

/**
 * One set's row — plus the good-leg row beneath it on a per-leg exercise.
 * `chip` replaces the set number: "W" for a warm-up, "B1" inside a superset.
 */
export function SetRow({
  ex,
  si,
  last,
  unit,
  chip,
  warm,
  noRir,
  run,
  onUpdateSet,
  onUpdateGood,
  onStepRir,
  onRemoveSet,
  onComplete,
}: {
  ex: LoggedExercise
  si: number
  last: LoggedSet[] | null
  unit: 'lb' | 'kg'
  chip: string
  warm?: boolean
  noRir?: boolean
  run?: boolean
  onUpdateSet: ExerciseHandlers['onUpdateSet']
  onUpdateGood: ExerciseHandlers['onUpdateGood']
  onStepRir: ExerciseHandlers['onStepRir']
  onRemoveSet: ExerciseHandlers['onRemoveSet']
  onComplete: () => void
}) {
  const st = ex.sets[si]
  // No ghost values on a test — the boxes show a dash until a result is typed.
  const g = noRir ? {} : ghostFor(last, si, st.target)
  const hold = st.target?.isHold
  const gg = noRir ? {} : goodGhostFor(last, si, g)
  const n = si + 1
  // Timed sets get a one-tap timer: holds in seconds, the logged walk in minutes.
  const startTimer = useHoldTimer((s) => s.start)
  const timedUnit: 'sec' | 'min' | null = hold ? 'sec' : st.target?.label === 'Min' ? 'min' : null
  const name = EXERCISE_BY_ID[ex.exerciseId]?.name ?? 'Timer'
  const timerFor = (side: string, save: (v: number) => void) =>
    timedUnit && (
      <button
        type="button"
        className="set-timer"
        aria-label={`Start timer for set ${n}${side ? ` ${side}` : ''}`}
        onClick={() =>
          startTimer({
            label: `${name} · set ${n}${side ? ` · ${side}` : ''}`,
            min: st.target?.repMin ?? 0,
            max: st.target?.repMax ?? 0,
            unit: timedUnit,
            onSave: save,
          })
        }
      >
        <Icon name="timer" size={15} />
      </button>
    )
  return (
    <div className={ex.perLeg ? 'setpair' : undefined}>
      <div className={`setgrid setrow${st.done ? ' set-row-done' : ''}${noRir ? ' setgrid-norir' : ''}`}>
        <div
          className={`set-num${warm ? ' set-num-warm' : ''}${chip.length > 1 ? ' set-num-wide' : ''}`}
          title={warm ? 'Warm-up set — not counted as a working set' : undefined}
        >
          {chip}
        </div>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          aria-label={run ? `Set ${n} distance in miles` : `Set ${n} weight in ${unit}`}
          value={st.weight || ''}
          placeholder={g.weight ? String(g.weight) : '—'}
          onChange={(e) => onUpdateSet(si, { weight: Math.max(0, parseFloat(e.target.value) || 0) })}
        />
        <div className={timedUnit ? 'reps-cell has-timer' : 'reps-cell'}>
          <input
            type="number"
            inputMode="numeric"
            min="0"
            aria-label={`Set ${n} ${run ? 'minutes' : hold ? 'seconds held' : 'reps'}`}
            value={st.reps || ''}
            placeholder={g.reps ? String(g.reps) : '—'}
            onChange={(e) => onUpdateSet(si, { reps: Math.max(0, parseInt(e.target.value) || 0) })}
          />
          {timerFor(ex.perLeg ? 'surgical side' : '', (v) => onUpdateSet(si, { reps: v }))}
        </div>
        {!noRir && (
          <RirStepper
            label={`Set ${n} reps in reserve`}
            value={st.rir}
            ghost={g.rir}
            onStep={(delta) => onStepRir(si, delta)}
            onSet={(rir) => onUpdateSet(si, { rir })}
          />
        )}
        <button
          className={`set-done${st.done ? ' on' : ''}`}
          aria-label={st.done ? `Set ${n}: mark incomplete` : `Complete set ${n}`}
          aria-pressed={st.done}
          onContextMenu={(e) => {
            e.preventDefault()
            onRemoveSet(si)
          }}
          onClick={() => (st.done ? onUpdateSet(si, { done: false }) : onComplete())}
        >
          <Icon name="check" size={16} />
        </button>
      </div>
      {ex.perLeg && (
        <div className={`setgrid setrow setrow-good${st.done ? ' set-row-done' : ''}${noRir ? ' setgrid-norir' : ''}`}>
          <div className="side-tag" aria-hidden="true">G</div>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            aria-label={`Set ${n} good leg weight in ${unit}`}
            value={st.good?.weight || ''}
            placeholder={gg.weight ? String(gg.weight) : '—'}
            onChange={(e) => onUpdateGood(si, { weight: Math.max(0, parseFloat(e.target.value) || 0) })}
          />
          <div className={timedUnit ? 'reps-cell has-timer' : 'reps-cell'}>
            <input
              type="number"
              inputMode="numeric"
              min="0"
              aria-label={`Set ${n} good leg ${hold ? 'seconds held' : 'reps'}`}
              value={st.good?.reps || ''}
              placeholder={gg.reps ? String(gg.reps) : '—'}
              onChange={(e) => onUpdateGood(si, { reps: Math.max(0, parseInt(e.target.value) || 0) })}
            />
            {timerFor('good leg', (v) => onUpdateGood(si, { reps: v }))}
          </div>
          {!noRir && <div className="side-caption">good leg</div>}
          <div />
        </div>
      )}
    </div>
  )
}

export function SessionExercise(props: Props) {
  const { ex, unit, sessions, onUpdateSet, onRest, onAddSet, onRemoveSet } = props
  const last = lastLoggedSets(sessions, ex.exerciseId)
  const holds = isHoldOnly(ex.sets)
  const isTest = !!props.meta?.tags?.includes('Test')
  // A run logs miles and minutes; like a test, nothing is guessed or advised.
  const isRun = !!props.meta?.tags?.includes('Run')

  function complete(si: number) {
    onUpdateSet(si, completePatch(ex, si, last, isTest || isRun))
    onRest(ex.sets[si].target?.restSec ?? ex.restSec ?? 120)
  }

  return (
    <div className={`card${isExerciseDone(ex) ? ' card-done' : ''}`}>
      <ExerciseHead {...props} />
      <SetGridHead unit={unit} holds={holds} noRir={isTest || isRun} run={isRun} />

      {sinkDone(ex.sets, (st) => st.done).map(({ item: st, index: si }) => {
        const warm = !!st.target?.warmup
        // Working sets count from 1; warm-ups read "W" rather than taking a number.
        const workNo = ex.sets.slice(0, si + 1).filter((x) => !x.target?.warmup).length
        return (
          <SetRow
            key={si}
            ex={ex}
            si={si}
            last={last}
            unit={unit}
            chip={warm ? 'W' : String(workNo)}
            warm={warm}
            noRir={isTest || isRun}
            run={isRun}
            onUpdateSet={onUpdateSet}
            onUpdateGood={props.onUpdateGood}
            onStepRir={props.onStepRir}
            onRemoveSet={onRemoveSet}
            onComplete={() => complete(si)}
          />
        )
      })}

      <div className="row setfoot">
        <button className="btn btn-sm btn-ghost grow" onClick={onAddSet}>
          <Icon name="plus" size={14} /> Add set
        </button>
        {ex.sets.length > 0 && (
          <button className="btn btn-sm btn-ghost" onClick={() => onRemoveSet(ex.sets.length - 1)}>
            Remove set
          </button>
        )}
      </div>
    </div>
  )
}
