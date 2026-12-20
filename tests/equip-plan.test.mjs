import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGgscannerEquipRequest,
  buildLoadoutPlan,
  submitEquipRequest,
} from '../src/equip-plan.mjs';

const SLOTS = ['flower', 'plume', 'sands', 'goblet', 'circlet'];

function makeArtifacts(startId, characterKey) {
  return SLOTS.map((slotKey, index) => ({
    setKey: 'EmblemOfSeveredFate',
    slotKey,
    level: 20,
    rarity: 5,
    mainStatKey: slotKey === 'circlet' ? 'critRate_' : slotKey === 'goblet' ? 'pyro_dmg_' : slotKey === 'sands' ? 'atk_' : slotKey === 'plume' ? 'atk' : 'hp',
    substats: [{ key: 'critDMG_', value: 10 + index }],
    location: characterKey,
    lock: true,
  }));
}

function makePlan(ids, value) {
  return {
    ids,
    value,
    ratio: 1,
    setSummary: '绝缘之旗印×4',
    artifacts: ids.map((id, index) => ({
      id,
      sourceIndex: id - 1,
      setKey: 'EmblemOfSeveredFate',
      setName: '绝缘之旗印',
      slotKey: SLOTS[index],
      slotName: SLOTS[index],
      mainStat: { display: `${SLOTS[index]} 主词条` },
      substats: [{ display: '暴击伤害+10%' }],
      level: 20,
      rarity: 5,
    })),
  };
}

function sampleInput() {
  const goodData = {
    artifacts: [
      ...makeArtifacts(1, 'Anastasya'),
      ...makeArtifacts(6, 'Furina'),
      ...makeArtifacts(11, 'TravelerCryo'),
    ],
  };
  const planA = makePlan([1, 2, 3, 4, 5], 100);
  const planT = makePlan([11, 12, 13, 14, 15], 90);
  const planF = makePlan([6, 7, 8, 9, 10], 80);
  const reportData = {
    meta: { generatedAt: '2026-12-20T00:00:00.000Z', scanFile: 'scan.json' },
    teams: [
      {
        id: 'team-1',
        name: '队伍一',
        characters: [
          { characterKey: 'Anastasya', name: '安娜丝塔夏', weaponText: '银昼', targetFunction: 'AnastasyaDefault', forcedSet: { name: '肇史之遗' }, allocated: { plan: planA, value: 100, ratioToPersonalBest: 1 }, personalBest: { plan: planA, value: 100 } },
          { characterKey: 'TravelerCryo', name: '旅行者（冰）', weaponText: '星锋剑', targetFunction: 'AetherCryoDefault', forcedSet: { name: '炉火融炼之心' }, allocated: { plan: planT, value: 90, ratioToPersonalBest: 0.9 }, personalBest: { plan: planT, value: 90 } },
        ],
      },
    ],
    additionalCharacters: [
      { characterKey: 'Furina', name: '芙宁娜', weaponText: '静水流涌之辉', targetFunction: 'FurinaDefault', personalBest: { plan: planF, value: 80 } },
    ],
  };
  return { goodData, reportData };
}

test('builds saved loadout plan and maps Cryo Traveler to GGScanner Traveler key', () => {
  const { goodData, reportData } = sampleInput();
  const loadouts = buildLoadoutPlan(reportData, goodData);
  assert.equal(loadouts.characters.length, 3);
  const traveler = loadouts.characters.find((character) => character.characterKey === 'TravelerCryo');
  assert.equal(traveler.equipLocation, 'Traveler');
  assert.equal(traveler.mode, 'disjoint');
  assert.equal(traveler.artifacts[0].goodArtifact.location, 'TravelerCryo');
  const furina = loadouts.characters.find((character) => character.characterKey === 'Furina');
  assert.equal(furina.mode, 'independent');

  const request = buildGgscannerEquipRequest(loadouts);
  assert.equal(request.equip.length, 10);
  assert.equal(request.equip.filter((item) => item.location === 'Traveler').length, 5);
  assert.equal(request.equip.some((item) => item.location === 'Furina'), false);
});

test('submitEquipRequest posts to GGScanner and polls until completed', async () => {
  const calls = [];
  const responses = [
    { status: 200, body: { status: 'ok', enabled: true, busy: false, gameAlive: true } },
    { status: 202, body: { jobId: 'job-1', total: 1 } },
    { status: 200, body: { state: 'running', jobId: 'job-1', progress: { completed: 0, total: 1 } } },
    { status: 200, body: { state: 'completed', jobId: 'job-1', summary: { total: 1, success: 1 } } },
    { status: 200, body: { results: [{ id: 'equip:0', status: 'success' }], summary: { total: 1, success: 1, already_correct: 0, not_found: 0, errors: 0, aborted: 0 } } },
  ];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body });
    const next = responses.shift();
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      async text() { return JSON.stringify(next.body); },
    };
  };
  const result = await submitEquipRequest({
    request: { equip: [{ artifact: { setKey: 'EmblemOfSeveredFate' }, location: 'Anastasya' }] },
    port: 8765,
    pollMs: 1,
    fetchImpl,
  });
  assert.equal(result.jobId, 'job-1');
  assert.equal(result.result.summary.success, 1);
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/equip$/);
  assert.match(calls[4].url, /\/result\?jobId=job-1$/);
});
