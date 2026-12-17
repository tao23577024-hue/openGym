import { describe, it, expect } from 'vitest'
import {
  emptyDiet, computeTargets, targetsOf, addMeal, editMeal, deleteMeal,
  mealsOn, totalsOn, recentDays, searchFoods, mealFromFood, addFood,
  tierPreview, applyTier, latestWeightKg
} from './diet.js'

const state = () => ({ unit: 'kg', bodyweight: [{ d: '2026-12-16', w: 75 }], routines: [], week: {}, diet: emptyDiet() })

describe('diet targets', () => {
  it('computes a fat-loss target from the profile and the latest weigh-in', () => {
    const t = computeTargets({ heightCm: 165, age: 30, sex: 'male', activity: 1.45, goal: 'lose' }, 75)
    expect(t.kcal).toBeGreaterThan(1400)
    expect(t.kcal).toBeLessThan(1900)
    expect(t.protein).toBe(150)
    expect(t.carbs).toBeGreaterThan(0)
  })
  it('refuses to guess without height, age or weight', () => {
    expect(computeTargets({ age: 30 }, 75)).toBeNull()
    expect(computeTargets({ heightCm: 165, age: 30 }, null)).toBeNull()
  })
  it('reads the latest weigh-in in kg whatever the profile unit', () => {
    expect(latestWeightKg({ unit: 'lb', bodyweight: [{ d: '2026-12-16', w: 165 }] })).toBeCloseTo(74.8, 0)
  })
  it('keeps hand-set targets over the computed ones', () => {
    const S = state()
    S.diet.profile = { heightCm: 165, age: 30, sex: 'male', activity: 1.45, goal: 'lose' }
    S.diet.targets = { kcal: 1800, protein: 140, carbs: 180, fat: 60, auto: false }
    expect(targetsOf(S).kcal).toBe(1800)
  })
})

describe('diet meals', () => {
  it('adds, edits, totals and tombstones a meal', () => {
    const s = state()
    const m = addMeal(s, { name: '鸡胸肉', kcal: 236, protein: 49.2, carbs: 1.2, fat: 3.8, d: '2026-12-17', source: 'library' })
    expect(m.id).toBeTruthy()
    addMeal(s, { name: '米饭', kcal: 232, protein: 5.2, carbs: 51.8, fat: 0.6, d: '2026-12-17' })
    expect(totalsOn(s, '2026-12-17')).toMatchObject({ kcal: 468, n: 2 })
    editMeal(s, m.id, { kcal: 200 })
    expect(totalsOn(s, '2026-12-17').kcal).toBe(432)
    expect(deleteMeal(s, m.id)).toBe(true)
    expect(mealsOn(s, '2026-12-17')).toHaveLength(1)
    expect(s.diet.meals.find(x => x.id === m.id).deleted).toBe(true)
  })
  it('rejects a meal with no name or no energy', () => {
    const s = state()
    expect(addMeal(s, { kcal: 100 })).toBeNull()
    expect(addMeal(s, { name: 'x' })).toBeNull()
  })
  it('summarises the last days oldest first', () => {
    const s = state()
    addMeal(s, { name: '鸡蛋', kcal: 144, protein: 13.3, d: '2026-12-17' })
    const days = recentDays(s, 7, new Date('2026-12-17T12:00:00'))
    expect(days).toHaveLength(7)
    expect(days.at(-1)).toMatchObject({ d: '2026-12-17', kcal: 144 })
  })
})

describe('food library', () => {
  it('finds built-in and custom foods by name fragment', () => {
    const s = state()
    expect(searchFoods(s, '鸡胸').some(f => f.name === '鸡胸肉')).toBe(true)
    addFood(s, { name: '妈妈的卤牛肉', kcal: 180, protein: 26, carbs: 2, fat: 8 })
    expect(searchFoods(s, '卤牛')[0].name).toBe('妈妈的卤牛肉')
  })
  it('scales a library food by grams', () => {
    const food = searchFoods(state(), '鸡胸肉')[0]
    const meal = mealFromFood(food, 200, '2026-12-17')
    expect(meal.kcal).toBe(236)
    expect(meal.protein).toBeCloseTo(49.2)
  })
})

describe('weekly tiers', () => {
  it('previews and applies the regular tier onto the week', () => {
    const s = state()
    expect(tierPreview('regular')).toHaveLength(3)
    const placed = applyTier(s, 'regular')
    expect(placed.map(p => p.day)).toEqual([1, 3, 5])
    expect(s.routines.length).toBeGreaterThanOrEqual(3)
    for (const p of placed) expect(s.week[p.day]).toHaveLength(1)
    expect(s.diet.tier).toBe('regular')
  })
  it('busy is two days, accelerated five, unknown is nothing', () => {
    expect(tierPreview('busy')).toHaveLength(2)
    expect(tierPreview('accelerated')).toHaveLength(5)
    expect(applyTier(state(), 'nope')).toBeNull()
  })
})
