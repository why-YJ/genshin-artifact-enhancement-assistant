import test from 'node:test';
import assert from 'node:assert/strict';

import { buildReport } from '../src/report.mjs';
import { sanitizeGoodData } from '../src/good-data.mjs';

function localizer() {
  return {
    characters: new Map([['Amber', '安柏']]),
    weapons: new Map([['SkywardHarp', '天空之翼']]),
    sets: new Map([['EmblemOfSeveredFate', '绝缘之旗印'], ['NoblesseOblige', '昔日宗室之仪']]),
  };
}

function makeRecord(id, slotKey, mainStatKey, mainValue) {
  return {
    id,
    sourceIndex: id - 1,
    setKey: 'EmblemOfSeveredFate',
    monaSetName: 'emblemOfSeveredFate',
    slotKey,
    position: { flower: 'flower', plume: 'feather', sands: 'sand', goblet: 'cup', circlet: 'head' }[slotKey],
    level: 20,
    rarity: 5,
    mainStatKey,
    mainValue,
    substats: [{ key: 'critRate_', value: 10.5 }],
    location: '',
    lock: true,
    astralMark: false,
    elixirCrafted: false,
    totalRolls: 9,
  };
}

test('report renders sanitized Markdown and JSON with allocation details', () => {
  const goodData = sanitizeGoodData({
    format: 'GOOD', version: 3, source: 'test',
    characters: [{ key: 'Amber', level: 90, ascension: 6, constellation: 0, talent: { auto: 1, skill: 1, burst: 1 } }],
    weapons: [{ key: 'SkywardHarp', level: 90, ascension: 6, refinement: 1, location: 'Amber' }],
    artifacts: [
      { setKey: 'EmblemOfSeveredFate', slotKey: 'flower', level: 20, rarity: 5, mainStatKey: 'hp', substats: [{ key: 'critRate_', value: 10.5 }] },
      { setKey: 'EmblemOfSeveredFate', slotKey: 'plume', level: 20, rarity: 5, mainStatKey: 'atk', substats: [] },
      { setKey: 'EmblemOfSeveredFate', slotKey: 'sands', level: 20, rarity: 5, mainStatKey: 'atk_', substats: [] },
      { setKey: 'EmblemOfSeveredFate', slotKey: 'goblet', level: 20, rarity: 5, mainStatKey: 'pyro_dmg_', substats: [] },
      { setKey: 'EmblemOfSeveredFate', slotKey: 'circlet', level: 20, rarity: 5, mainStatKey: 'critRate_', substats: [] },
    ],
  });
  const records = [
    makeRecord(1, 'flower', 'hp', 4780),
    makeRecord(2, 'plume', 'atk', 311),
    makeRecord(3, 'sands', 'atk_', 0.466),
    makeRecord(4, 'goblet', 'pyro_dmg_', 0.466),
    makeRecord(5, 'circlet', 'critRate_', 0.311),
  ];
  const combo = { flower: 1, feather: 2, sand: 3, goblet: 4, head: 5, value: 12345.67, ratio: 1 };
  const optimizerResult = {
    ok: true,
    characterKey: 'Amber',
    role: 'team', teamId: 't1', teamName: '队伍一', elapsedMs: 10,
    character: { name: 'Amber' },
    weapon: { rawKey: 'SkywardHarp', mappedKey: 'SkywardHarp', equippedKey: 'SkywardHarp', source: 'equipped', warning: '', interface: { level: 90, refine: 1 } },
    targetFunction: { name: 'AmberDefault' },
    constraint: { set4: { rawKey: 'NoblesseOblige', monaKey: 'noblesseOblige', wasmName: 'NoblesseOblige', label: '昔日宗室之仪', pieces: 4 } },
    resultCount: 1,
    results: [combo],
  };

  const { reportData, markdown } = buildReport({
    scanPath: '/tmp/good_export_test.json',
    scanMtime: '2026-12-20T00:00:00.000Z',
    goodData,
    summary: { characters: 1, weapons: 1, uniqueWeaponKeys: 1, artifacts: 5, eligibleArtifacts: 5, eligibleFiveStarArtifacts: 5, artifactSetCount: 1 },
    conversion: {
      allCount: 5,
      eligibleCount: 5,
      skipped: [],
      eligibleRecords: records,
      recordById: new Map(records.map((record) => [record.id, record])),
    },
    localizer: localizer(),
    monaRun: {
      metadata: { monaVersion: '#test', monaWebDir: '/opt/mona' },
      results: [optimizerResult],
      errors: [],
    },
    optimizerJobs: [{ characterKey: 'Amber', role: 'team', teamId: 't1', teamName: '队伍一' }],
    teamConfig: { teams: [{ id: 't1', name: '队伍一', characters: ['Amber'] }], additionalCharacters: [] },
    allocation: {
      objective: 'test', totalRatio: 1, averageRatio: 1,
      assignments: [{ characterKey: 'Amber', candidateIndex: 0, combo, ids: [1, 2, 3, 4, 5], value: 12345.67, ratioToPersonalBest: 1, valueLossFromPersonalBest: 0 }],
      uniqueArtifactIds: 5, requiredArtifactIds: 5,
    },
    options: {},
  });

  assert.match(markdown, /队伍一/);
  assert.match(markdown, /安柏/);
  assert.match(markdown, /辅助角色结果可能不准确/);
  assert.match(markdown, /重复数为 0/);
  assert.match(markdown, /12,345\.67/);
  assert.match(markdown, /强制套装：昔日宗室之仪 4 件/);
  assert.equal(reportData.disjointAllocation.ok, true);
  assert.equal(reportData.disjointAllocation.uniqueArtifacts, 5);
  assert.match(reportData.meta.disclaimer, /辅助/);
  assert.equal(JSON.stringify(reportData).toLowerCase().includes('"uid"'), false);
});
