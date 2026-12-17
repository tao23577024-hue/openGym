import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAsk } from '../coach/core/validate.js';
import { build } from '../coach/core/payload.js';
import { HTTP_PROVIDERS } from '../coach/core/providers.js';
import { ASK_SCHEMA } from '../coach/core/schemas.js';

const payload = { plan: { routines: [], week: {} }, library: [], routineLibrary: [],
  diet: { meals: [{ id: 'm1', name: 'Rice', kcal: 300, protein: 6, carbs: 65, fat: 1 }] } };
const ask = actions => validateAsk({ coach_contract: 1, answer: 'OK.', actions }, payload, {});

test('diet and log actions validate into confirmation cards', () => {
  const r = ask([
    { type: 'meal', name: 'Chicken rice', kcal: 650, protein: 45, carbs: 70, fat: 15 },
    { type: 'meal-edit', mealId: 'm1', name: 'Rice', kcal: 350, protein: 7, carbs: 75, fat: 1 },
    { type: 'weight', w: 74.5 },
    { type: 'targets', kcal: 1700, protein: 140 },
    { type: 'profile', heightCm: 165, age: 30, goal: 'lose', targetW: 65 },
    { type: 'tier', tier: 'regular' }
  ]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.proposal.actions.map(a => a.type), ['meal', 'meal-edit', 'weight', 'targets', 'profile', 'tier']);
  assert.equal(r.proposal.actions[0].meal.kcal, 650);
});

test('meal-delete, day, log-weights and advice validate; bad ids and ranges do not', () => {
  const r = ask([
    { type: 'meal-delete', mealId: 'm1', name: 'Rice' },
    { type: 'day', what: 'skip' },
    { type: 'log-weights', rows: [{ exId: '0043', weight: 60, sets: 3, reps: 8 }] },
    { type: 'advice', text: 'Protein first at dinner.' }
  ]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.proposal.actions.map(a => a.type), ['meal-delete', 'day', 'log-weights', 'advice']);
  assert.equal(ask([{ type: 'meal-delete', mealId: 'nope' }]).ok, false);
  assert.equal(ask([{ type: 'meal', name: 'X', kcal: 99999 }]).ok, false);
  assert.equal(ask([{ type: 'targets', kcal: 100 }]).ok, false);
  assert.equal(ask([{ type: 'tier', tier: 'daily' }]).ok, false);
});

test('payload carries diet summary and coach identity only when shared', () => {
  const today = new Date().toISOString().slice(0, 10);
  const S = { unit: 'kg', bodyweight: [{ d: today, w: 75 }], routines: [], week: {}, workouts: [],
    coach: { identity: { name: 'Ryan', persona: 'Direct.', avatar: 'data:image/jpeg;base64,xx' }, share: { diet: true } },
    diet: { profile: { heightCm: 165, age: 30, sex: 'male', activity: 1.45, goal: 'lose' },
      targets: { kcal: 1700, protein: 140, carbs: 170, fat: 47, auto: false }, tier: 'regular',
      meals: [{ id: 'm1', d: today, name: 'Rice', kcal: 300, protein: 6, carbs: 65, fat: 1 }] } };
  const p = build(S, { handle: 'h'.repeat(16), kind: 'ask', now: Date.now() });
  assert.equal(p.diet.today.kcal, 300);
  assert.equal(p.diet.meals[0].id, 'm1');
  assert.deepEqual(p.coachIdentity, { name: 'Ryan', persona: 'Direct.' });
  const off = build({ ...S, coach: { ...S.coach, share: { diet: false } } }, { handle: 'h'.repeat(16), kind: 'ask', now: Date.now() });
  assert.equal(off.diet, undefined);
});

test('DeepSeek and Zhipu presets exist with honest vision flags', () => {
  assert.equal(HTTP_PROVIDERS.deepseek.vision, false);
  assert.equal(HTTP_PROVIDERS.zhipu.vision, true);
  assert.equal(HTTP_PROVIDERS.zhipu.defaultModel, 'glm-4.6v-flash');
  const types = ASK_SCHEMA.properties.actions.items.properties.type.enum;
  for (const t of ['meal', 'weight', 'targets', 'tier', 'advice']) assert.ok(types.includes(t), t);
});
