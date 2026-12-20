import test from 'node:test';
import assert from 'node:assert/strict';

import {
  allocateAdaptiveWithRepair,
  allocateDisjointArtifacts,
  improveAllocationPairwise,
  verifyDisjoint,
} from '../src/allocator.mjs';

function combo(ids, value, ratio = value / 100) {
  return {
    flower: ids[0], feather: ids[1], sand: ids[2], goblet: ids[3], head: ids[4],
    value,
    ratio,
  };
}

function character(key, combos) {
  return { characterKey: key, results: combos };
}

test('beam allocator chooses highest-sum disjoint candidates', () => {
  const result = allocateDisjointArtifacts([
    character('A', [combo([1, 2, 3, 4, 5], 100), combo([6, 7, 8, 9, 10], 90)]),
    character('B', [combo([1, 2, 3, 4, 5], 100), combo([11, 12, 13, 14, 15], 80)]),
  ], { beamWidth: 20 });
  assert.equal(result.assignments[0].combo.flower, 6);
  assert.equal(result.assignments[1].combo.flower, 1);
  assert.equal(verifyDisjoint(result.assignments).ok, true);
  assert.equal(result.uniqueArtifactIds, 10);
});

test('adaptive allocator re-optimizes with excluded artifacts when candidates are exhausted', async () => {
  const results = [
    character('A', [combo([1, 2, 3, 4, 5], 100)]),
    character('B', [combo([1, 2, 3, 4, 5], 100)]),
  ];
  const calls = [];
  const allocation = await allocateAdaptiveWithRepair(results, {
    reoptimize: async (key, excluded) => {
      calls.push({ key, excluded });
      return { ok: true, results: [combo([6, 7, 8, 9, 10], 90, 1)] };
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].key, 'B');
  assert.deepEqual(calls[0].excluded.sort((a, b) => a - b), [1, 2, 3, 4, 5]);
  assert.equal(verifyDisjoint(allocation.assignments).ok, true);
  assert.equal(allocation.repairedCharacters.includes('B'), true);
});

test('pairwise improvement raises score without introducing conflicts', async () => {
  const initial = {
    objective: 'adaptiveRepairSumRatio',
    assignments: [
      { characterKey: 'A', ids: [1, 2, 3, 4, 5], combo: combo([1, 2, 3, 4, 5], 50), value: 50, ratio: 0.5, ratioToPersonalBest: 0.5 },
      { characterKey: 'B', ids: [10, 11, 12, 13, 14], combo: combo([10, 11, 12, 13, 14], 100), value: 100, ratio: 1, ratioToPersonalBest: 1 },
      { characterKey: 'C', ids: [20, 21, 22, 23, 24], combo: combo([20, 21, 22, 23, 24], 100), value: 100, ratio: 1, ratioToPersonalBest: 1 },
    ],
    averageRatio: 0.8333,
    totalRatio: 2.5,
  };
  const characterResults = [
    character('A', [combo([10, 11, 12, 13, 14], 100)]),
    character('B', [combo([10, 11, 12, 13, 14], 100)]),
    character('C', [combo([20, 21, 22, 23, 24], 100)]),
  ];
  const improved = await improveAllocationPairwise(initial, characterResults, {
    maxPairs: 1,
    reoptimize: async (key) => {
      if (key === 'A') return { ok: true, results: [combo([10, 11, 12, 13, 14], 90, 1)] };
      return { ok: true, results: [combo([30, 31, 32, 33, 34], 80, 1)] };
    },
  });
  assert.equal(verifyDisjoint(improved.assignments).ok, true);
  assert.equal(improved.totalRatio > initial.totalRatio, true);
  assert.equal(improved.pairwiseImprovements.length >= 1, true);
  assert.deepEqual(improved.assignments.map((assignment) => assignment.characterKey), ['A', 'B', 'C']);
  assert.equal(improved.repairedCharacters.includes(undefined), false);
});
