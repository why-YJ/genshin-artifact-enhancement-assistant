import test from 'node:test';
import assert from 'node:assert/strict';

import { buildOptimizationJobs } from '../src/teams.mjs';
import { localize } from '../src/localizer.mjs';

test('team config attaches per-character forced 4-piece set constraints', () => {
  const goodData = {
    characters: [
      { key: 'Sandrone', level: 90, constellation: 0 },
      { key: 'Anastasya', level: 90, constellation: 1 },
    ],
  };
  const localizer = {
    characters: new Map([['Sandrone', '桑多涅'], ['Anastasya', '安娜丝塔夏']]),
    sets: new Map([['EpochalAdvent', '肇史之遗']]),
  };
  const teamConfig = {
    teams: [{ id: 'team-1', name: '队伍一', characters: ['Sandrone', 'Anastasya'] }],
    additionalCharacters: [],
    characterConstraints: {
      '安娜丝塔夏': { set4: '肇史之遗' },
    },
  };
  const { jobs } = buildOptimizationJobs(goodData, localizer, { teamConfig });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].constraint, undefined);
  assert.deepEqual(jobs[1].constraint, {
    set4: 'EpochalAdvent',
    set4MonaKey: 'EpochalAdvent',
    set4Label: '肇史之遗',
  });
});

test('localizer displays Cryo Traveler with an explicit element label', () => {
  assert.equal(localize({ characters: new Map() }, 'characters', 'TravelerCryo'), '旅行者（冰）');
});
