import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyScanSupplements,
  assertNoSensitiveKeys,
  sanitizeGoodData,
  summarizeGoodData,
  validateGoodData,
} from '../src/good-data.mjs';

function sampleGood() {
  return {
    format: 'GOOD',
    version: 3,
    source: 'test',
    uid: 'not-allowed',
    characters: [{ key: 'Amber', level: 90, ascension: 6, constellation: 0, talent: { auto: 1, skill: 1, burst: 1 }, extra: 'drop' }],
    weapons: [{ key: 'SkywardHarp', level: 90, ascension: 6, refinement: 1, location: 'Amber', extra: 'drop' }],
    artifacts: [
      {
        setKey: 'EmblemOfSeveredFate', slotKey: 'flower', level: 20, rarity: 5, mainStatKey: 'hp',
        substats: [{ key: 'critRate_', value: 10.5 }], location: 'Amber', extra: 'drop',
      },
      {
        setKey: 'EmblemOfSeveredFate', slotKey: 'plume', level: 0, rarity: 5, mainStatKey: 'atk',
        substats: [], location: '',
      },
    ],
  };
}

test('GOOD validation sanitizes sensitive/unknown keys and summarizes inventory', () => {
  const raw = sampleGood();
  const validation = validateGoodData(raw);
  assert.equal(validation.ok, true);
  assert.equal('uid' in validation.data, false);
  assert.equal('extra' in validation.data.characters[0], false);
  assert.equal('extra' in validation.data.artifacts[0], false);
  const summary = summarizeGoodData(validation.data);
  assert.equal(summary.characters, 1);
  assert.equal(summary.artifacts, 2);
  assert.equal(summary.eligibleArtifacts, 1);
  assert.equal(summary.eligibleFiveStarArtifacts, 1);
});

test('GOOD validation rejects partial exports unless explicitly allowed', () => {
  const raw = sampleGood();
  const blocked = validateGoodData(raw, { filePath: '/tmp/good_export_partial_2026.json' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors[0], /partial/);
  const allowed = validateGoodData(raw, { filePath: '/tmp/good_export_partial_2026.json', allowPartialFile: true });
  assert.equal(allowed.ok, true);
});

test('sensitive key guard rejects UID anywhere in output data', () => {
  assert.throws(() => assertNoSensitiveKeys({ nested: { uid: 123 } }), /sensitive key/);
  assert.doesNotThrow(() => assertNoSensitiveKeys({ lock: true, location: 'Amber' }));
});

test('scan supplements add missing Traveler and assign an existing unassigned weapon', () => {
  const data = sanitizeGoodData({
    ...sampleGood(),
    weapons: [
      ...sampleGood().weapons,
      { key: 'ExaiphanesBlade', level: 90, ascension: 6, refinement: 5, location: '', lock: false },
    ],
  });
  const applied = applyScanSupplements(data, {
    characters: [{ key: 'TravelerCryo', level: 80, ascension: 6, constellation: 6, talent: { auto: 1, skill: 6, burst: 9 } }],
    weaponAssignments: [{ key: 'ExaiphanesBlade', location: 'TravelerCryo', level: 90, refinement: 5 }],
  });
  assert.equal(applied.data.characters.length, data.characters.length + 1);
  assert.equal(applied.data.characters.find((character) => character.key === 'TravelerCryo').talent.burst, 9);
  assert.equal(applied.data.weapons.find((weapon) => weapon.key === 'ExaiphanesBlade').location, 'TravelerCryo');
  assert.equal(applied.notes.length, 2);
  assert.equal('uid' in applied.data, false);
});
