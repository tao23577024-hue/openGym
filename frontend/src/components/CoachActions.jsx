// What the Coach offered to do in a chat answer (api/coach/core/ask-actions.js): each one a card
// that opens a preview, and nothing happens until "yes" there. Routines and plan edits never come
// this way; they arrive as the plan card or the review card with their own Apply and Undo.
// Also: the pages a web-researched answer used, as links under it.
import { t, tn } from '../lib/i18n.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { EXIDX } from '../lib/exercises.ts'
import { exerciseNameText } from '../lib/format.ts'
import { confirmSheet, exerciseDetailSheet, customExSheet, startBuiltSession, startFlow, planImportSheet } from '../sheets.jsx'
import { parsePlan } from '../lib/plan-share.js'
import Icon from './Icon.jsx'
import { addMeal, editMeal, deleteMeal, applyTier, tierPreview, emptyDiet } from '../lib/diet.js'
import { addWeighIn } from '../lib/weigh-ins.js'
import { withDayNote } from '../lib/day-notes.js'
import { buildLoggedWorkout, appendLoggedWorkout } from '../lib/log-workout.ts'
import { effectiveRoutines } from '../lib/history.ts'
import { todayISO } from '../lib/format.ts'

const exName = id => (EXIDX[id] ? exerciseNameText(EXIDX[id]) : t('Unknown exercise'))
const itemLine = it => `${exName(it.id)} · ${it.sec ? t('{0} × {1} s', it.sets, it.sec) : t('{0} × {1}', it.sets, it.reps)}`
const NOTE_MAX = 600

/** The card's title and icon for one action. */
function look(a, S) {
  if (DIET_CONFIRM[a.type]) {
    const [title, message, done] = DIET_CONFIRM[a.type](a)
    return confirmSheet({ title, message, confirmText: t('Yes'), onConfirm: () => applyDiet(a, done) })
  }
  switch (a.type) {
    case 'workout': return { icon: 'play', title: t('Start “{0}” now', a.name), sub: tn('{0} exercise', '{0} exercises', a.items.length) }
    case 'start': return { icon: 'play', title: t('Start “{0}” now', (S.routines || []).find(r => r.id === a.routineId)?.name || t('this routine')) }
    case 'note': return { icon: 'note', title: t('Remember this'), sub: a.text }
    case 'exercise': return { icon: 'plusCircle', title: t('Add “{0}” to your exercises', a.name) }
    case 'show': return { icon: 'info', title: exName(a.exId), sub: t('How it’s done') }
    case 'import': return { icon: 'download', title: t('Add “{0}” to my plan', a.title || t('this plan')), sub: t('From the routines library') }
    case 'meal': return { icon: 'flame', title: t('Log “{0}”', a.meal.name), sub: t('{0} kcal · protein {1} g', a.meal.kcal, a.meal.protein) }
    case 'meal-edit': return { icon: 'flame', title: t('Correct “{0}”', a.meal.name), sub: t('{0} kcal · protein {1} g', a.meal.kcal, a.meal.protein) }
    case 'meal-delete': return { icon: 'trash', title: t('Delete “{0}”', a.name || t('this meal')) }
    case 'weight': return { icon: 'scale', title: t('Log weight {0} {1}', a.w, S.unit || 'kg') }
    case 'targets': return { icon: 'target', title: t('Set daily targets'), sub: Object.entries(a.targets).map(([k, v]) => k === 'kcal' ? t('{0} kcal', v) : t('{0} {1} g', k, v)).join(' · ') }
    case 'profile': return { icon: 'person', title: t('Update diet profile'), sub: Object.entries(a.profile).map(([k, v]) => `${k}: ${v}`).join(' · ') }
    case 'day': return { icon: a.what === 'done' ? 'check' : 'bed', title: a.what === 'done' ? t('Mark today trained') : t('Mark today as rest') }
    case 'log-weights': return { icon: 'dumbbell', title: t('Record this session'), sub: a.rows.map(r => `${exName(r.exId)} ${r.weight}`).join(' · ') }
    case 'tier': return { icon: 'calendar', title: t('Put the {0} week on my plan', t(a.tier)), sub: (tierPreview(a.tier) || []).map(p => p.name).join(' · ') }
    case 'advice': return { icon: 'sparkles', title: t('Pin today’s advice'), sub: a.text }
    default: return null
  }
}


/** Applies a diet/log action after its confirmation, with an Undo toast restoring the slice. */
function applyDiet(a, doneText) {
  const st = useStore.getState()
  const before = JSON.parse(JSON.stringify({
    diet: st.S.diet || null, bodyweight: st.S.bodyweight || [], dayNotes: st.S.dayNotes || {},
    week: st.S.week || {}, routines: st.S.routines || [], workouts: st.S.workouts || [],
    targetW: st.S.targetW ?? null, exWeights: st.S.exWeights || {}
  }))
  let ok = true
  st.update(s => {
    if (!s.diet) s.diet = emptyDiet()
    switch (a.type) {
      case 'meal': ok = !!addMeal(s, { ...a.meal, source: 'coach' }); break
      case 'meal-edit': ok = !!editMeal(s, a.mealId, a.meal); break
      case 'meal-delete': ok = deleteMeal(s, a.mealId); break
      case 'weight': addWeighIn(s, { d: a.d || todayISO(), w: a.w }); break
      case 'targets':
        s.diet.targets = { ...(s.diet.targets || {}), ...a.targets, auto: false }
        break
      case 'profile': {
        const { targetW, ...pf } = a.profile
        s.diet.profile = { ...(s.diet.profile || {}), ...pf }
        if (targetW) s.targetW = targetW
        break
      }
      case 'day': {
        const d = a.d || todayISO()
        if (a.what === 'skip') { s.dayNotes = withDayNote(s.dayNotes, d, { tag: 'rest', text: '' }); break }
        const planned = effectiveRoutines(s, d).filter(r => r.ex.length)
        if (!planned.length) { ok = false; break }
        const built = buildLoggedWorkout(s, {
          date: d, name: planned.map(r => r.name).join(' + '),
          exercises: planned.flatMap(r => r.ex.map(e => ({
            exercise: e.id,
            sets: Array.from({ length: e.sets || 3 }, () => ({ reps: e.reps || 10, weight: e.weight || 0 }))
          })))
        })
        if (built.problems) { ok = false; break }
        appendLoggedWorkout(s, built, { allowDuplicate: true })
        break
      }
      case 'log-weights': {
        const built = buildLoggedWorkout(s, {
          date: a.d || todayISO(),
          exercises: a.rows.map(r => ({
            exercise: r.exId,
            sets: Array.from({ length: r.sets || 3 }, () => ({ reps: r.reps || 10, weight: r.weight }))
          }))
        })
        if (built.problems) { ok = false; break }
        appendLoggedWorkout(s, built, { allowDuplicate: true })
        break
      }
      case 'tier': ok = !!applyTier(s, a.tier); break
      case 'advice': s.diet.advice = { d: todayISO(), text: a.text, _ts: Date.now() }; break
      default: ok = false
    }
  })
  const toast = useUI.getState().toast
  if (!ok) return toast(t('That could not be applied any more.'))
  toast(doneText, {
    action: t('Undo'),
    onAction: () => useStore.getState().update(s => { Object.assign(s, JSON.parse(JSON.stringify(before))) })
  })
}

const DIET_CONFIRM = {
  meal: a => [t('Log this meal?'), `${a.meal.name} · ${t('{0} kcal · protein {1} g · carbs {2} g · fat {3} g', a.meal.kcal, a.meal.protein, a.meal.carbs, a.meal.fat)}`, t('Meal logged')],
  'meal-edit': a => [t('Correct this meal?'), `${a.meal.name} · ${t('{0} kcal · protein {1} g', a.meal.kcal, a.meal.protein)}`, t('Meal corrected')],
  'meal-delete': a => [t('Delete this meal?'), a.name || '', t('Meal deleted')],
  weight: a => [t('Log this weight?'), `${a.w}`, t('Weight logged')],
  targets: a => [t('Set these daily targets?'), Object.entries(a.targets).map(([k, v]) => `${k}: ${v}`).join('\n'), t('Targets set')],
  profile: a => [t('Update your diet profile?'), Object.entries(a.profile).map(([k, v]) => `${k}: ${v}`).join('\n'), t('Profile updated')],
  day: a => [a.what === 'done' ? t('Mark today trained?') : t('Mark today as rest?'), a.what === 'done' ? t('The planned session is written into your log as completed.') : t('Today is excused from the missed-day nudge.'), a.what === 'done' ? t('Marked trained') : t('Marked as rest')],
  'log-weights': a => [t('Record this session?'), a.rows.map(r => `${exName(r.exId)} · ${r.weight}`).join('\n'), t('Session recorded')],
  tier: a => [t('Put this week on your plan?'), (tierPreview(a.tier) || []).map(p => p.name).join('\n'), t('Week updated')],
  advice: a => [t('Pin today’s advice?'), a.text, t('Advice pinned')]
}

/** Opens the preview for `a`; every write goes through a confirm or the app's own form. */
export function runAction(a) {
  const st = useStore.getState()
  const S = st.S
  const toast = useUI.getState().toast
  if (DIET_CONFIRM[a.type]) {
    const [title, message, done] = DIET_CONFIRM[a.type](a)
    return confirmSheet({ title, message, confirmText: t('Yes'), onConfirm: () => applyDiet(a, done) })
  }
  switch (a.type) {
    case 'workout':
      if (S.active) return toast(t('Finish the current workout first.'))
      return confirmSheet({
        title: t('Start “{0}” now?', a.name),
        message: a.items.map(itemLine).join('\n'),
        confirmText: t('Start'),
        onConfirm: () => startBuiltSession(a.items.map(it => ({ id: it.id, sets: it.sets, mode: it.sec ? 'time' : 'reps', ...(it.sec ? { sec: it.sec } : { reps: it.reps }), weight: it.weight || 0 })), a.name)
      })
    case 'start': {
      const r = (S.routines || []).find(x => x.id === a.routineId)
      if (!r) return toast(t('That routine is gone.'))
      if (S.active) return toast(t('Finish the current workout first.'))
      return confirmSheet({ title: t('Start “{0}” now?', r.name), confirmText: t('Start'), onConfirm: () => startFlow([r.id]) })
    }
    case 'note':
      return confirmSheet({
        title: t('Should the Coach remember this?'),
        message: a.text,
        confirmText: t('Remember'),
        onConfirm: () => {
          st.update(s => {
            if (!s.coach?.profile) return
            const cur = String(s.coach.profile.notes || '').trim()
            s.coach.profile.notes = (cur ? cur + '\n' + a.text : a.text).slice(-NOTE_MAX)
          })
          toast(t('Saved to what the Coach knows about you'))
        }
      })
    case 'exercise':
      return customExSheet(null, () => toast(t('Added to your exercises')), a.name)
    case 'show': {
      const ex = EXIDX[a.exId]
      return ex ? exerciseDetailSheet(ex) : toast(t('Unknown exercise'))
    }
    case 'import':
      return import('../lib/routine-library.js').then(m => m.importBundle(a.libraryId)).then(b => {
        if (!b) return toast(t('That plan isn’t in the library any more.'))
        planImportSheet(parsePlan(b, S.unit || 'kg'))
      }).catch(() => toast(t('That plan isn’t in the library any more.')))
  }
}

export function ActionCards({ actions }) {
  const S = useStore(s => s.S)
  const list = (actions || []).map(a => ({ a, l: look(a, S) })).filter(x => x.l)
  if (!list.length) return null
  return <div className="coach-acts">
    {list.map(({ a, l }, i) => <button key={i} type="button" className="coach-act" onClick={() => runAction(a)}>
      <span className="coach-act-i"><Icon name={l.icon} /></span>
      <span className="coach-act-t"><b>{l.title}</b>{l.sub && <span>{l.sub}</span>}</span>
      <Icon name="chevronRight" className="chev" />
    </button>)}
  </div>
}

const hostOf = u => { try { return new URL(u).host.replace(/^www\./, '') } catch { return '' } }
export function Sources({ list }) {
  const ok = (list || []).filter(s => /^https?:\/\//i.test(s?.url || ''))
  if (!ok.length) return null
  return <div className="coach-src">
    <span>{t('Sources')}</span>
    {ok.map(s => <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">{s.title || hostOf(s.url)}</a>)}
  </div>
}
