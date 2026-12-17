// Diet (meals, targets, food library): the nutrition half of the profile, kept in the same
// state document as everything else (S.diet) so it syncs, backs up and exports with the rest.
// Weigh-ins stay where they always were (S.bodyweight); this module only reads them for the
// target maths. Pure helpers over a draft state, like lib/coach.js: call the writers inside
// store.update, read with the selectors anywhere.
import { uid, todayISO } from './format.ts'
import { buildStarterPlan } from './starter.js'

export const MEAL_SOURCES = ['manual', 'library', 'photo', 'text', 'coach']
export const GOALS = ['lose', 'maintain', 'gain']
export const TIERS = ['busy', 'regular', 'accelerated']

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v, lo, hi) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null
}
const r1 = n => Math.round(n * 10) / 10

export const emptyDiet = () => ({
  // Who the targets are for: heightCm, age, sex ('male'|'female'), activity (1.2..1.9),
  // goal ('lose'|'maintain'|'gain'). Weight itself is a weigh-in, the goal weight S.targetW.
  profile: null,
  // { kcal, protein, carbs, fat, auto } — auto targets follow the profile and the latest
  // weigh-in; a hand-set target turns auto off until it is switched back on.
  targets: null,
  // [{ id, d, at, name, kcal, protein, carbs, fat, grams?, source, note?, _ts, deleted? }]
  // A deleted meal stays as a tombstone so a sync merge cannot bring it back.
  meals: [],
  // The person's own foods, same shape as a FOOD_LIBRARY row plus id and _ts.
  foods: [],
  // Which weekly tier was last applied ('busy'|'regular'|'accelerated'), for the Diet screen.
  tier: null
})

export const dietOf = S => (isObj(S?.diet) ? S.diet : emptyDiet())
const ensure = s => {
  if (!isObj(s.diet)) s.diet = emptyDiet()
  if (!Array.isArray(s.diet.meals)) s.diet.meals = []
  if (!Array.isArray(s.diet.foods)) s.diet.foods = []
  return s.diet
}

/* ============================ targets ============================ */

/** The latest weigh-in in kg, or null. S.bodyweight rows are { d, w } in the profile unit. */
export function latestWeightKg(S) {
  const rows = (Array.isArray(S?.bodyweight) ? S.bodyweight : []).filter(b => b?.d && Number(b.w) > 0)
  if (!rows.length) return null
  const last = rows.slice().sort((a, b) => (a.d < b.d ? -1 : 1)).at(-1)
  const w = Number(last.w)
  return S?.unit === 'lb' ? w * 0.45359237 : w
}

/**
 * Daily targets from the profile (Mifflin-St Jeor × activity, goal adjustment, protein by
 * body weight, fat at a quarter of the energy, carbs the rest). Null until height, age and
 * a weigh-in exist — the screen asks for what is missing instead of guessing.
 */
export function computeTargets(profile, weightKg) {
  if (!isObj(profile) || !(weightKg > 0)) return null
  const h = num(profile.heightCm, 100, 230)
  const age = num(profile.age, 10, 100)
  if (!h || !age) return null
  const sex = profile.sex === 'female' ? 'female' : 'male'
  const activity = num(profile.activity, 1.2, 1.9) ?? 1.45
  const goal = GOALS.includes(profile.goal) ? profile.goal : 'maintain'
  const bmr = 10 * weightKg + 6.25 * h - 5 * age + (sex === 'male' ? 5 : -161)
  const tdee = bmr * activity
  const kcal = Math.round(Math.max(1200, tdee + (goal === 'lose' ? -500 : goal === 'gain' ? 300 : 0)))
  const protein = Math.round(weightKg * (goal === 'lose' ? 2.0 : 1.8))
  const fat = Math.round((kcal * 0.25) / 9)
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4))
  return { kcal, protein, carbs, fat, auto: true }
}

/** The targets in force: hand-set ones as stored, auto ones recomputed from the profile. */
export function targetsOf(S) {
  const d = dietOf(S)
  if (isObj(d.targets) && d.targets.auto === false && Number(d.targets.kcal) > 0) return d.targets
  return computeTargets(d.profile, latestWeightKg(S)) || (isObj(d.targets) ? d.targets : null)
}

/* ============================ meals ============================ */

const cleanMeal = (m, now) => {
  if (!isObj(m)) return null
  const name = String(m.name || '').trim().slice(0, 80)
  const kcal = num(m.kcal, 0, 10000)
  if (!name || kcal == null) return null
  const d = /^\d{4}-\d{2}-\d{2}$/.test(m.d || '') ? m.d : todayISO(new Date(now))
  return {
    id: typeof m.id === 'string' && m.id ? m.id : uid(),
    d, at: Number.isFinite(m.at) ? m.at : now, name,
    kcal: Math.round(kcal),
    protein: r1(num(m.protein, 0, 1000) ?? 0),
    carbs: r1(num(m.carbs, 0, 1000) ?? 0),
    fat: r1(num(m.fat, 0, 1000) ?? 0),
    ...(num(m.grams, 1, 5000) ? { grams: Math.round(num(m.grams, 1, 5000)) } : {}),
    source: MEAL_SOURCES.includes(m.source) ? m.source : 'manual',
    ...(m.note ? { note: String(m.note).slice(0, 200) } : {}),
    _ts: now
  }
}

/** Adds a meal to a draft state. Returns the stored meal, or null when it does not clean. */
export function addMeal(s, meal, now = Date.now()) {
  const clean = cleanMeal(meal, now)
  if (!clean) return null
  ensure(s).meals.push(clean)
  return clean
}

/** Patches one meal in a draft state by id. Returns the meal, or null when it is gone. */
export function editMeal(s, id, patch, now = Date.now()) {
  const d = ensure(s)
  const i = d.meals.findIndex(m => m.id === id && !m.deleted)
  if (i < 0) return null
  const clean = cleanMeal({ ...d.meals[i], ...patch, id }, now)
  if (!clean) return null
  d.meals[i] = clean
  return clean
}

/** Tombstones one meal in a draft state. Returns true when something was deleted. */
export function deleteMeal(s, id, now = Date.now()) {
  const d = ensure(s)
  const m = d.meals.find(x => x.id === id && !x.deleted)
  if (!m) return false
  m.deleted = true
  m._ts = now
  return true
}

export const mealsOn = (S, d) =>
  dietOf(S).meals.filter(m => m && !m.deleted && m.d === d)
    .slice().sort((a, b) => (a.at || 0) - (b.at || 0))

export function totalsOn(S, d) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, n: 0 }
  for (const m of mealsOn(S, d)) {
    t.kcal += Number(m.kcal) || 0
    t.protein += Number(m.protein) || 0
    t.carbs += Number(m.carbs) || 0
    t.fat += Number(m.fat) || 0
    t.n++
  }
  t.protein = r1(t.protein); t.carbs = r1(t.carbs); t.fat = r1(t.fat)
  return t
}

/** The last `days` days of totals, oldest first, today last: [{ d, kcal, protein, n }]. */
export function recentDays(S, days = 7, now = new Date()) {
  const out = []
  for (let i = days - 1; i >= 0; i--) {
    const at = new Date(now)
    at.setDate(at.getDate() - i)
    const d = todayISO(at)
    const t = totalsOn(S, d)
    out.push({ d, kcal: t.kcal, protein: t.protein, carbs: t.carbs, fat: t.fat, n: t.n })
  }
  return out
}

/* ============================ food library ============================ */

// Common foods, per 100 g as eaten: [name, kcal, protein, carbs, fat]. Chinese home cooking
// first, since that is what gets logged; the person's own foods join the same search.
export const FOOD_LIBRARY = [
  ['米饭', 116, 2.6, 25.9, 0.3], ['糙米饭', 123, 2.7, 25.6, 0.9], ['面条（煮）', 110, 3.5, 22.0, 0.5],
  ['馒头', 223, 7.0, 47.0, 1.1], ['包子（猪肉）', 227, 8.4, 28.5, 8.6], ['饺子（猪肉白菜）', 218, 8.0, 25.0, 9.5],
  ['鸡蛋', 144, 13.3, 2.8, 8.8], ['牛奶', 54, 3.0, 3.4, 3.2], ['酸奶（原味）', 72, 2.5, 9.3, 2.7],
  ['鸡胸肉', 118, 24.6, 0.6, 1.9], ['鸡腿（去皮）', 146, 20.2, 0.5, 6.7], ['牛肉（瘦）', 106, 20.2, 1.2, 2.3],
  ['猪肉（瘦）', 143, 20.3, 1.5, 6.2], ['五花肉', 508, 9.3, 2.4, 50.0], ['排骨', 278, 16.7, 0.7, 22.9],
  ['虾仁', 48, 10.4, 0.7, 0.7], ['鲈鱼', 105, 18.6, 0.0, 3.4], ['三文鱼', 139, 20.4, 0.0, 6.3],
  ['豆腐', 76, 8.1, 4.2, 3.7], ['豆浆（无糖）', 31, 3.0, 1.2, 1.6], ['毛豆', 131, 13.1, 10.5, 5.0],
  ['西兰花', 36, 4.1, 4.3, 0.6], ['菠菜', 28, 2.6, 4.5, 0.3], ['番茄', 15, 0.9, 3.5, 0.2],
  ['黄瓜', 16, 0.8, 2.9, 0.2], ['土豆', 81, 2.6, 17.8, 0.2], ['红薯', 86, 0.7, 20.7, 0.1],
  ['玉米', 112, 4.0, 22.8, 1.2], ['燕麦', 377, 15.0, 61.6, 6.7], ['全麦面包', 246, 9.0, 43.0, 3.4],
  ['苹果', 53, 0.4, 13.5, 0.2], ['香蕉', 93, 1.4, 22.0, 0.2], ['橙子', 48, 0.8, 11.1, 0.2],
  ['西瓜', 31, 0.6, 7.9, 0.1], ['葡萄', 44, 0.4, 10.3, 0.2], ['草莓', 32, 1.0, 7.1, 0.2],
  ['花生', 567, 24.8, 21.7, 44.3], ['核桃', 646, 14.9, 19.1, 58.8], ['杏仁', 578, 21.2, 21.6, 49.9],
  ['蛋白粉', 380, 75.0, 8.0, 5.0], ['橄榄油', 899, 0.0, 0.0, 99.9], ['蜂蜜', 321, 0.4, 75.6, 0.0],
  ['白糖', 400, 0.0, 99.9, 0.0], ['啤酒', 43, 0.5, 3.6, 0.0], ['可乐', 43, 0.0, 10.6, 0.0],
  ['奶茶（全糖）', 65, 1.2, 11.0, 1.8], ['咖啡（美式）', 2, 0.1, 0.0, 0.0], ['拿铁', 45, 2.4, 4.0, 2.0],
  ['炒饭', 180, 4.5, 26.0, 6.0], ['炒面', 190, 5.0, 27.0, 6.5], ['麻辣烫（荤素）', 120, 6.0, 9.0, 6.0],
  ['火锅（荤素均）', 150, 9.0, 5.0, 10.0], ['烧烤（肉串）', 250, 18.0, 3.0, 18.0], ['炸鸡', 280, 16.0, 12.0, 18.0],
  ['汉堡（牛肉）', 250, 12.0, 24.0, 11.0], ['披萨', 266, 11.0, 33.0, 10.0], ['薯条', 312, 3.4, 41.0, 15.0],
  ['沙拉（鸡胸）', 95, 10.0, 5.0, 3.5], ['粥（白米）', 46, 1.1, 9.8, 0.2], ['豆包', 220, 6.5, 42.0, 2.5],
  ['油条', 386, 6.9, 51.0, 17.6], ['煎饼果子', 240, 7.0, 30.0, 10.0], ['兰州拉面', 130, 5.5, 20.0, 2.8],
  ['螺蛳粉', 160, 4.5, 24.0, 5.0], ['酸辣粉', 145, 2.5, 26.0, 3.5], ['盖浇饭（荤）', 165, 6.5, 22.0, 5.5]
].map(([name, kcal, protein, carbs, fat]) => ({ name, kcal, protein, carbs, fat }))

/** Library plus the person's own foods, filtered by a name fragment. */
export function searchFoods(S, q) {
  const own = dietOf(S).foods.filter(f => f && !f.deleted && f.name)
  const all = [...own, ...FOOD_LIBRARY]
  const needle = String(q || '').trim().toLowerCase()
  if (!needle) return all
  return all.filter(f => f.name.toLowerCase().includes(needle))
}

/** A meal from a library food at `grams`: the per-100g row scaled. */
export function mealFromFood(food, grams, d, now = Date.now()) {
  const g = num(grams, 1, 5000) ?? 100
  const k = g / 100
  return cleanMeal({
    name: food.name, grams: g, d, at: now, source: 'library',
    kcal: food.kcal * k, protein: food.protein * k, carbs: food.carbs * k, fat: food.fat * k
  }, now)
}

/** Saves a custom food (per 100 g) into a draft state. Returns it, or null. */
export function addFood(s, food, now = Date.now()) {
  if (!isObj(food) || !String(food.name || '').trim()) return null
  const row = {
    id: uid(), name: String(food.name).trim().slice(0, 80),
    kcal: Math.round(num(food.kcal, 0, 1000) ?? 0),
    protein: r1(num(food.protein, 0, 100) ?? 0),
    carbs: r1(num(food.carbs, 0, 100) ?? 0),
    fat: r1(num(food.fat, 0, 100) ?? 0),
    _ts: now
  }
  ensure(s).foods.push(row)
  return row
}

/* ============================ weekly tiers ============================ */

// The three weekly tiers as starter plans on weekdays: busy two full-body days, regular the
// push/pull/legs three, accelerated upper/lower four plus a legs day. Applying one adds its
// routines beside the ones already there and writes the week, exactly like the plan chooser.
const TIER_PLANS = {
  busy: { plan: 'full-body', days: [[1, 0], [4, 1]] },
  regular: { plan: 'ppl', days: [[1, 0], [3, 1], [5, 2]] },
  accelerated: { plan: 'upper-lower', days: [[1, 0], [2, 1], [4, 2], [5, 3], [6, 1]] }
}

/** What a tier would put on the week: [{ day, name }], for the confirmation card. */
export function tierPreview(tier) {
  const def = TIER_PLANS[tier]
  if (!def) return null
  const built = buildStarterPlan(def.plan)
  if (!built) return null
  return def.days.map(([day, i]) => ({ day, name: built.routines[i]?.name || '' }))
}

/**
 * Applies a tier to a draft state: adds the plan's routines and sets those weekdays.
 * Returns the routine names placed, or null for an unknown tier. Nothing is removed; a
 * weekday the tier does not claim keeps what it had.
 */
export function applyTier(s, tier) {
  const def = TIER_PLANS[tier]
  if (!def) return null
  const built = buildStarterPlan(def.plan)
  if (!built) return null
  if (!Array.isArray(s.routines)) s.routines = []
  s.routines.push(...built.routines)
  if (!isObj(s.week)) s.week = {}
  const placed = []
  for (const [day, i] of def.days) {
    const r = built.routines[i]
    if (!r) continue
    s.week[day] = [r.id]
    placed.push({ day, name: r.name })
  }
  ensure(s).tier = tier
  return placed
}
