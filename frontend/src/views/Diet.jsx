// Diet: today's meals against the daily target, the food library, photo and text estimates,
// the profile the targets come from, the weekly training tiers and the Coach's daily advice.
// Everything writes into S.diet (lib/diet.js); weigh-ins stay in S.bodyweight.
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { todayISO, fmtNum } from '../lib/format.ts'
import {
  dietOf, targetsOf, totalsOn, mealsOn, recentDays, searchFoods, mealFromFood,
  addMeal, editMeal, deleteMeal, addFood, applyTier, tierPreview, latestWeightKg, emptyDiet
} from '../lib/diet.js'
import { estimateMeal, dailyAdvice, photoToDataUrl, dietAiReady } from '../lib/diet-ai.js'
import { addWeighIn } from '../lib/weigh-ins.js'
import { confirmSheet } from '../sheets.jsx'
import CardHead from '../components/CardHead.jsx'
import LineChart from '../components/LineChart.jsx'
import Icon from '../components/Icon.jsx'
import { Button, TextField, SearchField, Segmented } from '../components/ui.jsx'

const store = () => useStore.getState()
const toast = msg => useUI.getState().toast(msg)
const ensureDiet = s => { if (!s.diet) s.diet = emptyDiet(); return s.diet }

function Bar({ value, target, label, unit }) {
  const pct = target > 0 ? Math.min(100, Math.round((value / target) * 100)) : 0
  return <div style={{ marginTop: 8 }}>
    <div className="row between small"><span>{label}</span>
      <span className="muted">{fmtNum(value)} / {target ? fmtNum(target) : '—'} {unit}</span></div>
    <div style={{ height: 8, borderRadius: 4, background: 'var(--frost-soft)', marginTop: 4, overflow: 'hidden' }}>
      <div style={{ height: '100%', width: pct + '%', borderRadius: 4, background: value > target && target ? 'var(--red)' : 'var(--green)' }} />
    </div>
  </div>
}

export default function Diet() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const today = todayISO()
  const diet = dietOf(S)
  const targets = targetsOf(S)
  const totals = totalsOn(S, today)
  const meals = mealsOn(S, today)
  const week = recentDays(S, 7)
  const [tab, setTab] = useState('photo')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState(null)       // an estimate or a meal being edited, editable before it logs
  const [query, setQuery] = useState('')
  const [grams, setGrams] = useState(200)
  const [manual, setManual] = useState({ name: '', kcal: '', protein: '', carbs: '', fat: '' })
  const [profile, setProfile] = useState(() => ({
    heightCm: diet.profile?.heightCm || '', age: diet.profile?.age || '',
    sex: diet.profile?.sex || S.body || 'male', activity: diet.profile?.activity || 1.45,
    goal: diet.profile?.goal || 'lose', targetW: S.targetW || ''
  }))
  const [weight, setWeight] = useState('')
  const fileRef = useRef(null)

  const logDraft = () => {
    if (!draft) return
    store().update(s => {
      ensureDiet(s)
      if (draft.id) editMeal(s, draft.id, draft)
      else addMeal(s, { ...draft, d: today })
    })
    setDraft(null); setText('')
    toast(t('Meal logged'))
  }

  const estimate = async imageDataUrl => {
    setBusy(true)
    try {
      const ready = await dietAiReady()
      if (!ready) throw new Error(t('Set up the AI Coach first (Settings → AI Coach), then this can use the same provider and key.'))
      const meal = await estimateMeal({ text, imageDataUrl })
      setDraft({ ...meal, source: imageDataUrl ? 'photo' : 'text' })
    } catch (e) { toast(e.message || String(e)) } finally { setBusy(false) }
  }

  const onPhoto = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try { await estimate(await photoToDataUrl(file)) } catch (err) { toast(err.message || String(err)) }
  }

  const saveProfile = () => {
    store().update(s => {
      const d = ensureDiet(s)
      d.profile = {
        heightCm: Number(profile.heightCm) || null, age: Number(profile.age) || null,
        sex: profile.sex, activity: Number(profile.activity) || 1.45, goal: profile.goal
      }
      if (d.targets) d.targets = { ...d.targets, auto: true }
      if (Number(profile.targetW) > 0) s.targetW = Number(profile.targetW)
    })
    toast(t('Profile updated'))
  }

  const advice = async () => {
    setBusy(true)
    try {
      const context = [
        `date ${today}, goal ${diet.profile?.goal || 'maintain'}, weight ${latestWeightKg(S) || '?'} kg, target weight ${S.targetW || '?'} ${S.unit}`,
        `targets: ${targets ? `${targets.kcal} kcal, protein ${targets.protein} g` : 'not set'}`,
        `eaten today: ${totals.kcal} kcal, protein ${totals.protein} g, carbs ${totals.carbs} g, fat ${totals.fat} g (${totals.n} meals)`,
        `last 7 days kcal: ${week.map(d => d.kcal).join(', ')}`,
        `training tier: ${diet.tier || 'not set'}, workouts logged: ${(S.workouts || []).length}`
      ].join('\n')
      const textAdvice = await dailyAdvice(context)
      store().update(s => { ensureDiet(s).advice = { d: today, text: textAdvice, _ts: Date.now() } })
    } catch (e) { toast(e.message || String(e)) } finally { setBusy(false) }
  }

  const applyTierAsk = tier => confirmSheet({
    title: t('Put this week on your plan?'),
    message: (tierPreview(tier) || []).map(p => p.name).join('\n'),
    confirmText: t('Yes'),
    onConfirm: () => { store().update(s => { ensureDiet(s); applyTier(s, tier) }); toast(t('Week updated')) }
  })

  const bwPoints = (S.bodyweight || []).filter(b => b?.d && Number(b.w) > 0).slice(-30)
    .map(b => ({ d: b.d, y: Number(b.w) }))

  return <div className="narrow">
    <div className="hdr">
      <button className="iconbtn" data-back="/home" onClick={() => nav('/home')} aria-label={t('Home')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Diet')}</h1>
        <div className="sub">{targets ? t('{0} kcal left today', Math.max(0, targets.kcal - totals.kcal)) : t('Set your profile to get a daily target')}</div></div>
      <Button size="sm" icon="sparkles" onClick={() => nav('/coach')}>{t('Coach')}</Button>
    </div>

    <div className="card">
      <CardHead icon="flame" tint="var(--orange)" title={t('Today')}
        sub={targets ? t('{0} of {1} kcal', totals.kcal, targets.kcal) : t('{0} kcal logged', totals.kcal)} />
      <Bar value={totals.kcal} target={targets?.kcal} label={t('Calories')} unit="kcal" />
      <Bar value={totals.protein} target={targets?.protein} label={t('Protein')} unit="g" />
      <Bar value={totals.carbs} target={targets?.carbs} label={t('Carbs')} unit="g" />
      <Bar value={totals.fat} target={targets?.fat} label={t('Fat')} unit="g" />
      <div className="row" style={{ gap: 6, marginTop: 12, alignItems: 'flex-end' }}>
        {week.map(d => <div key={d.d} style={{ flex: 1, textAlign: 'center' }}>
          <div style={{ height: 44, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
            <div style={{ width: '70%', borderRadius: 3, background: d.d === today ? 'var(--green)' : 'var(--frost-soft)',
              height: Math.max(3, Math.min(44, (d.kcal / Math.max(1, targets?.kcal || 2000)) * 44)) }} />
          </div>
          <div className="dim" style={{ fontSize: 'var(--fs-caption)' }}>{d.d.slice(8)}</div>
        </div>)}
      </div>
    </div>

    {diet.advice?.d === today && <div className="card">
      <CardHead icon="sparkles" tint="var(--green)" title={t('Today’s advice')} />
      <div className="small">{diet.advice.text}</div>
    </div>}

    <div className="card">
      <CardHead icon="plusCircle" tint="var(--teal)" title={t('Log a meal')} />
      <Segmented value={tab} onChange={setTab} options={[
        { value: 'photo', label: t('Photo') }, { value: 'text', label: t('Describe') },
        { value: 'library', label: t('Foods') }, { value: 'manual', label: t('Manual') }
      ]} />
      {tab === 'photo' && <div style={{ marginTop: 10 }}>
        <TextField value={text} onChange={e => setText(e.target.value)}
          placeholder={t('Anything the photo cannot show? (optional)')} aria-label={t('Meal note')} />
        <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onPhoto} />
        <Button icon="camera" disabled={busy} style={{ marginTop: 8 }} onClick={() => fileRef.current?.click()}>
          {busy ? t('Estimating…') : t('Take or pick a photo')}</Button>
        <div className="muted small" style={{ marginTop: 6 }}>
          {t('The photo goes only to the provider you set up for the Coach. A vision model is needed; the Zhipu GLM free preset has one.')}</div>
      </div>}
      {tab === 'text' && <div style={{ marginTop: 10 }}>
        <TextField value={text} onChange={e => setText(e.target.value)}
          placeholder={t('e.g. a bowl of rice, chicken breast and broccoli')} aria-label={t('Describe the meal')} />
        <Button icon="sparkles" disabled={busy || !text.trim()} style={{ marginTop: 8 }} onClick={() => estimate(null)}>
          {busy ? t('Estimating…') : t('Estimate')}</Button>
      </div>}
      {tab === 'library' && <div style={{ marginTop: 10 }}>
        <SearchField value={query} onChange={e => setQuery(e.target.value)} onClear={() => setQuery('')}
          placeholder={t('Search foods')} aria-label={t('Search foods')} />
        <div className="row" style={{ gap: 8, marginTop: 8, alignItems: 'center' }}>
          <span className="small muted">{t('Grams')}</span>
          <TextField type="number" inputMode="numeric" value={grams} style={{ width: 90 }}
            onChange={e => setGrams(e.target.value)} aria-label={t('Grams')} />
        </div>
        {searchFoods(S, query).slice(0, 30).map((f, i) => <div key={f.id || f.name + i} className="row between" style={{ padding: '7px 0' }}>
          <div><div className="small">{f.name}</div>
            <div className="dim small">{t('{0} kcal · protein {1} g / 100 g', f.kcal, f.protein)}</div></div>
          <Button size="sm" icon="plus" onClick={() => {
            const meal = mealFromFood(f, Number(grams) || 100, today)
            store().update(s => { ensureDiet(s); addMeal(s, meal) }); toast(t('Meal logged'))
          }}>{t('Log')}</Button>
        </div>)}
      </div>}
      {tab === 'manual' && <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
        <TextField value={manual.name} onChange={e => setManual({ ...manual, name: e.target.value })}
          placeholder={t('Meal name')} aria-label={t('Meal name')} />
        <div className="row" style={{ gap: 8 }}>
          {[['kcal', 'kcal'], ['protein', t('Protein g')], ['carbs', t('Carbs g')], ['fat', t('Fat g')]].map(([k, label]) =>
            <TextField key={k} type="number" inputMode="decimal" value={manual[k]} placeholder={label} aria-label={label}
              onChange={e => setManual({ ...manual, [k]: e.target.value })} />)}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Button icon="check" disabled={!manual.name.trim() || manual.kcal === ''} onClick={() => {
            store().update(s => { ensureDiet(s); addMeal(s, { ...manual, kcal: Number(manual.kcal), protein: Number(manual.protein) || 0, carbs: Number(manual.carbs) || 0, fat: Number(manual.fat) || 0, d: today }) })
            setManual({ name: '', kcal: '', protein: '', carbs: '', fat: '' }); toast(t('Meal logged'))
          }}>{t('Log')}</Button>
          <Button variant="ghost" onClick={() => {
            store().update(s => { ensureDiet(s); addFood(s, { name: manual.name, kcal: Number(manual.kcal) / ((Number(grams) || 100) / 100), protein: Number(manual.protein) || 0, carbs: Number(manual.carbs) || 0, fat: Number(manual.fat) || 0 }) })
            toast(t('Saved to your foods'))
          }}>{t('Save as my food')}</Button>
        </div>
      </div>}

      {draft && <div style={{ marginTop: 12, borderTop: '1px solid var(--hair)', paddingTop: 10 }}>
        <div className="small" style={{ fontWeight: 600 }}>{t('Check it before it logs')}</div>
        {draft.note && <div className="muted small">{draft.note}</div>}
        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
          <TextField value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} aria-label={t('Meal name')} />
          <div className="row" style={{ gap: 8 }}>
            {[['kcal', 'kcal'], ['protein', t('Protein g')], ['carbs', t('Carbs g')], ['fat', t('Fat g')]].map(([k, label]) =>
              <TextField key={k} type="number" inputMode="decimal" value={draft[k]} placeholder={label} aria-label={label}
                onChange={e => setDraft({ ...draft, [k]: Number(e.target.value) || 0 })} />)}
          </div>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <Button icon="check" onClick={logDraft}>{t('Log it')}</Button>
          <Button variant="ghost" onClick={() => setDraft(null)}>{t('Discard')}</Button>
        </div>
      </div>}
    </div>

    <div className="card">
      <CardHead icon="list" tint="var(--blue)" title={t('Meals today')} />
      {!meals.length && <div className="muted small">{t('Nothing logged yet today.')}</div>}
      {meals.map(m => <div key={m.id} className="row between" style={{ padding: '7px 0' }}>
        <div><div className="small">{m.name}{m.grams ? ` · ${m.grams} g` : ''}</div>
          <div className="dim small">{t('{0} kcal · protein {1} g · carbs {2} g · fat {3} g', m.kcal, m.protein, m.carbs, m.fat)}</div></div>
        <div className="row" style={{ gap: 4 }}>
          <Button size="sm" variant="ghost" icon="pencil" aria-label={t('Edit')} onClick={() => setDraft({ ...m })} />
          <Button size="sm" variant="ghost" icon="trash" aria-label={t('Delete')} onClick={() => {
            store().update(s => { ensureDiet(s); deleteMeal(s, m.id) }); toast(t('Meal deleted'))
          }} />
        </div>
      </div>)}
      <Button icon="sparkles" disabled={busy} style={{ marginTop: 10 }} onClick={advice}>
        {busy ? t('Thinking…') : t('AI advice for today')}</Button>
    </div>

    <div className="card">
      <CardHead icon="person" tint="var(--purple)" title={t('Your targets')}
        sub={targets ? t('{0} kcal · protein {1} g a day', targets.kcal, targets.protein) : t('From your height, age, weight and goal')} />
      <div style={{ display: 'grid', gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <TextField type="number" inputMode="numeric" value={profile.heightCm} placeholder={t('Height cm')} aria-label={t('Height cm')}
            onChange={e => setProfile({ ...profile, heightCm: e.target.value })} />
          <TextField type="number" inputMode="numeric" value={profile.age} placeholder={t('Age')} aria-label={t('Age')}
            onChange={e => setProfile({ ...profile, age: e.target.value })} />
          <TextField type="number" inputMode="decimal" value={profile.targetW} placeholder={t('Goal weight')} aria-label={t('Goal weight')}
            onChange={e => setProfile({ ...profile, targetW: e.target.value })} />
        </div>
        <Segmented value={profile.sex} onChange={v => setProfile({ ...profile, sex: v })} options={[
          { value: 'male', label: t('Male') }, { value: 'female', label: t('Female') }]} />
        <Segmented value={profile.goal} onChange={v => setProfile({ ...profile, goal: v })} options={[
          { value: 'lose', label: t('Lose') }, { value: 'maintain', label: t('Maintain') }, { value: 'gain', label: t('Gain') }]} />
        <Segmented value={String(profile.activity)} onChange={v => setProfile({ ...profile, activity: Number(v) })} options={[
          { value: '1.3', label: t('Desk') }, { value: '1.45', label: t('Light') },
          { value: '1.6', label: t('Active') }, { value: '1.8', label: t('Athlete') }]} />
        <Button icon="check" onClick={saveProfile}>{t('Save and recalculate')}</Button>
        {!latestWeightKg(S) && <div className="muted small">{t('Log a weigh-in below and the target can be worked out.')}</div>}
      </div>
    </div>

    <div className="card">
      <CardHead icon="scale" tint="var(--teal)" title={t('Body weight')}
        sub={S.targetW ? t('Goal {0} {1}', fmtNum(S.targetW), S.unit) : undefined} />
      {bwPoints.length > 1
        ? <div className="chart"><LineChart points={bwPoints} h={130} unit={S.unit} goal={S.targetW} ariaLabel={t('Body weight')} /></div>
        : <div className="muted small">{t('No weigh-ins yet. Log your weight to start the curve.')}</div>}
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <TextField type="number" inputMode="decimal" value={weight} placeholder={`${t('Weight')} (${S.unit})`} aria-label={t('Weight')}
          onChange={e => setWeight(e.target.value)} />
        <Button icon="plus" disabled={!(Number(weight) > 0)} onClick={() => {
          store().update(s => addWeighIn(s, { d: today, w: Number(weight) }))
          setWeight(''); toast(t('Weight logged'))
        }}>{t('Log')}</Button>
      </div>
    </div>

    <div className="card">
      <CardHead icon="calendar" tint="var(--green)" title={t('Weekly training tier')}
        sub={diet.tier ? t('Now: {0}', t(diet.tier)) : t('How much week you have')} />
      <div className="row" style={{ gap: 8 }}>
        {[['busy', t('Busy · 2 days')], ['regular', t('Regular · 3 days')], ['accelerated', t('Accelerated · 5 days')]].map(([tier, label]) =>
          <Button key={tier} size="sm" variant={diet.tier === tier ? 'primary' : 'plain'} onClick={() => applyTierAsk(tier)}>{label}</Button>)}
      </div>
      <div className="muted small" style={{ marginTop: 6 }}>
        {t('Applying a tier adds its routines and writes those weekdays. Your log and other days stay as they are.')}</div>
    </div>
  </div>
}
