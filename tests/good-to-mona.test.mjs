import test from 'node:test';
import assert from 'node:assert/strict';

import {
  convertGoodArtifact,
  convertGoodDataToMona,
  GoodConversionError,
  inferAscend,
  mapCharacterKey,
  mapWeaponKey,
} from '../src/good-to-mona.mjs';

test('converts a 5-star artifact to Mona format with stable id and scaled stats', () => {
  const { mona, record } = convertGoodArtifact({
    setKey: 'EmblemOfSeveredFate',
    slotKey: 'circlet',
    level: 20,
    rarity: 5,
    mainStatKey: 'critRate_',
    substats: [
      { key: 'critDMG_', value: 14.0 },
      { key: 'eleMas', value: 40 },
    ],
    location: 'Yelan',
    lock: true,
  }, 6);

  assert.equal(mona.id, 7);
  assert.equal(mona.setName, 'emblemOfSeveredFate');
  assert.equal(mona.position, 'head');
  assert.equal(mona.mainTag.name, 'critical');
  assert.equal(mona.mainTag.value, 0.311);
  assert.deepEqual(mona.normalTags, [
    { name: 'criticalDamage', value: 0.14 },
    { name: 'elementalMastery', value: 40 },
  ]);
  assert.equal(mona.equip, 'Yelan');
  assert.equal(record.mainStatKey, 'critRate_');
});

test('supports 2026 scanned sets and rejects unknown sets strictly', () => {
  const data = {
    artifacts: [
      { setKey: 'EpochalAdvent', slotKey: 'flower', level: 0, rarity: 5, mainStatKey: 'hp', substats: [] },
      { setKey: 'EmpyreanSojourn', slotKey: 'plume', level: 0, rarity: 5, mainStatKey: 'atk', substats: [] },
    ],
  };
  const converted = convertGoodDataToMona(data, { minLevel: 0 });
  assert.equal(converted.allCount, 2);
  assert.deepEqual(converted.eligibleMona.map((item) => item.setName), ['EpochalAdvent', 'EmpyreanSojourn']);

  const unknown = { artifacts: [{ setKey: 'FutureSet', slotKey: 'flower', level: 0, rarity: 5, mainStatKey: 'hp', substats: [] }] };
  assert.throws(() => convertGoodDataToMona(unknown, { minLevel: 0 }), GoodConversionError);
  const skipped = convertGoodDataToMona(unknown, { minLevel: 0, allowSkipped: true });
  assert.equal(skipped.skipped.length, 1);
});

test('maps known GOOD/Mona naming differences and levelling states', () => {
  assert.equal(mapCharacterKey('YunJin'), 'Yunjin');
  assert.equal(mapCharacterKey('TravelerCryo'), 'AetherCryo');
  assert.equal(mapWeaponKey('ElegyForTheEnd'), 'ElegyOfTheEnd');
  assert.equal(mapWeaponKey('JadefallsSplendor'), 'JadeFallsSplendor');
  assert.equal(inferAscend(20, 0), false);
  assert.equal(inferAscend(20, 1), true);
  assert.equal(inferAscend(80, 5), false);
  assert.equal(inferAscend(81, 6), true);
  assert.equal(inferAscend(90, 6), true);
});
