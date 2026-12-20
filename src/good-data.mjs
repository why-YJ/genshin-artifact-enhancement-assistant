import fs from 'node:fs';
import path from 'node:path';

const SENSITIVE_KEYS = new Set([
  'uid',
  'accountid',
  'account_id',
  'playerid',
  'player_id',
  'openid',
  'cookie',
  'token',
  'stoken',
  'ltuid',
  'ltoken',
]);

function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function assertNoSensitiveKeys(value, trail = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSensitiveKeys(item, `${trail}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      throw new Error(`Refusing to persist sensitive key at ${trail}.${key}`);
    }
    assertNoSensitiveKeys(child, `${trail}.${key}`);
  }
}

export function sanitizeGoodData(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('GOOD data must be a JSON object');
  const format = raw.format || 'GOOD';
  if (format !== 'GOOD' && !Array.isArray(raw.artifacts)) {
    throw new Error('Input is not GOOD format');
  }

  const characters = (raw.characters || []).map((character) => ({
    key: String(character.key || ''),
    level: finiteNumber(character.level, 1),
    ascension: finiteNumber(character.ascension, 0),
    constellation: finiteNumber(character.constellation, 0),
    talent: {
      auto: finiteNumber(character.talent?.auto, 1),
      skill: finiteNumber(character.talent?.skill, 1),
      burst: finiteNumber(character.talent?.burst, 1),
    },
  }));

  const weapons = (raw.weapons || []).map((weapon) => ({
    key: String(weapon.key || ''),
    level: finiteNumber(weapon.level, 1),
    ascension: finiteNumber(weapon.ascension, 0),
    refinement: finiteNumber(weapon.refinement, 1),
    location: weapon.location ? String(weapon.location) : '',
    lock: Boolean(weapon.lock),
  }));

  const artifacts = (raw.artifacts || []).map((artifact) => ({
    setKey: String(artifact.setKey || ''),
    slotKey: String(artifact.slotKey || ''),
    level: finiteNumber(artifact.level, 0),
    rarity: finiteNumber(artifact.rarity, 5),
    mainStatKey: String(artifact.mainStatKey || ''),
    substats: (artifact.substats || []).map((substat) => ({
      key: String(substat.key || ''),
      value: finiteNumber(substat.value, 0),
    })),
    location: artifact.location ? String(artifact.location) : '',
    lock: Boolean(artifact.lock),
    astralMark: Boolean(artifact.astralMark),
    elixirCrafted: Boolean(artifact.elixirCrafted),
    totalRolls: finiteNumber(artifact.totalRolls, 0),
  }));

  const sanitized = {
    format: 'GOOD',
    version: finiteNumber(raw.version, 3),
    source: String(raw.source || 'unknown'),
    characters,
    weapons,
    artifacts,
  };
  assertNoSensitiveKeys(sanitized);
  return sanitized;
}

export function validateGoodData(raw, options = {}) {
  const errors = [];
  const warnings = [];
  const filePath = options.filePath || '';

  if (filePath && /good_export_partial_/i.test(path.basename(filePath)) && !options.allowPartialFile) {
    errors.push('扫描文件名标记为 partial；完整配装前请使用非 partial 导出（或显式传入 --allow-partial）');
  }
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['GOOD 数据必须是 JSON 对象'], warnings, data: null };
  }
  if (raw.format !== 'GOOD') errors.push(`format 应为 GOOD，实际为 ${String(raw.format)}`);
  if (Number(raw.version) !== 3) warnings.push(`GOOD version=${String(raw.version)}，当前按 v3 规则处理`);
  for (const key of ['characters', 'weapons', 'artifacts']) {
    if (!Array.isArray(raw[key])) errors.push(`${key} 必须是数组`);
  }

  const characters = Array.isArray(raw.characters) ? raw.characters : [];
  const weapons = Array.isArray(raw.weapons) ? raw.weapons : [];
  const artifacts = Array.isArray(raw.artifacts) ? raw.artifacts : [];

  const pushEntryError = (message) => {
    if (errors.length < 24) errors.push(message);
  };
  characters.forEach((c, index) => {
    if (!c?.key) pushEntryError(`characters[${index}] 缺少 key`);
    if (!Number.isFinite(Number(c?.level))) pushEntryError(`characters[${index}].level 非数字`);
  });
  weapons.forEach((w, index) => {
    if (!w?.key) pushEntryError(`weapons[${index}] 缺少 key`);
    if (!Number.isFinite(Number(w?.level))) pushEntryError(`weapons[${index}].level 非数字`);
  });
  artifacts.forEach((a, index) => {
    if (!a?.setKey) pushEntryError(`artifacts[${index}] 缺少 setKey`);
    if (!a?.slotKey) pushEntryError(`artifacts[${index}] 缺少 slotKey`);
    if (!a?.mainStatKey) pushEntryError(`artifacts[${index}] 缺少 mainStatKey`);
    if (!Array.isArray(a?.substats)) pushEntryError(`artifacts[${index}].substats 必须是数组`);
  });

  let data = null;
  if (errors.length === 0) {
    try {
      data = sanitizeGoodData(raw);
    } catch (error) {
      errors.push(error.message);
    }
  }
  return { ok: errors.length === 0, errors, warnings, data };
}

export function summarizeGoodData(data) {
  const artifactRarities = {};
  const artifactLevels = {};
  const setCounts = {};
  let eligibleCount = 0;
  let eligibleFiveStarCount = 0;

  for (const artifact of data.artifacts) {
    artifactRarities[artifact.rarity] = (artifactRarities[artifact.rarity] || 0) + 1;
    artifactLevels[artifact.level] = (artifactLevels[artifact.level] || 0) + 1;
    setCounts[artifact.setKey] = (setCounts[artifact.setKey] || 0) + 1;
    if (artifact.level >= 16) {
      eligibleCount += 1;
      if (artifact.rarity === 5) eligibleFiveStarCount += 1;
    }
  }

  return {
    characters: data.characters.length,
    weapons: data.weapons.length,
    uniqueWeaponKeys: new Set(data.weapons.map((w) => w.key)).size,
    artifacts: data.artifacts.length,
    eligibleArtifacts: eligibleCount,
    eligibleFiveStarArtifacts: eligibleFiveStarCount,
    artifactRarities,
    artifactLevels,
    artifactSetCount: Object.keys(setCounts).length,
    setCounts,
  };
}

export function applyScanSupplements(data, supplement) {
  if (!supplement || typeof supplement !== 'object') return { data, notes: [] };
  const result = structuredClone(data);
  const notes = [];

  for (const character of supplement.characters || []) {
    if (!character?.key) throw new Error('补充角色缺少 key');
    if (result.characters.some((existing) => existing.key === character.key)) continue;
    const record = {
      key: String(character.key),
      level: finiteNumber(character.level, 1),
      ascension: finiteNumber(character.ascension, 0),
      constellation: finiteNumber(character.constellation, 0),
      talent: {
        auto: finiteNumber(character.talent?.auto, 1),
        skill: finiteNumber(character.talent?.skill, 1),
        burst: finiteNumber(character.talent?.burst, 1),
      },
    };
    result.characters.push(record);
    notes.push(`补充角色 ${record.key}（Lv.${record.level} · C${record.constellation} · 天赋 ${record.talent.auto}/${record.talent.skill}/${record.talent.burst}）`);
  }

  for (const assignment of supplement.weaponAssignments || []) {
    if (!assignment?.key || !assignment?.location) throw new Error('补充武器分配缺少 key 或 location');
    if (!result.characters.some((character) => character.key === assignment.location)) {
      throw new Error(`补充武器分配的角色不存在：${assignment.location}`);
    }
    if (result.weapons.some((weapon) => weapon.key === assignment.key && weapon.location === assignment.location)) {
      continue;
    }
    let index = result.weapons.findIndex((weapon) => weapon.key === assignment.key && !weapon.location
      && (assignment.level === undefined || weapon.level === finiteNumber(assignment.level, 1))
      && (assignment.refinement === undefined || weapon.refinement === finiteNumber(assignment.refinement, 1)));
    if (index < 0) index = result.weapons.findIndex((weapon) => weapon.key === assignment.key && !weapon.location);
    if (index >= 0) {
      result.weapons[index].location = assignment.location;
      notes.push(`将已拥有的武器 ${assignment.key}（Lv.${result.weapons[index].level} · R${result.weapons[index].refinement}）分配给 ${assignment.location}`);
      continue;
    }
    if (assignment.level && assignment.refinement) {
      const record = {
        key: String(assignment.key),
        level: finiteNumber(assignment.level, 1),
        ascension: finiteNumber(assignment.ascension, 0),
        refinement: finiteNumber(assignment.refinement, 1),
        location: String(assignment.location),
        lock: true,
      };
      result.weapons.push(record);
      notes.push(`补充武器 ${record.key}（Lv.${record.level} · R${record.refinement}）并分配给 ${record.location}`);
    } else {
      throw new Error(`找不到可分配给 ${assignment.location} 的武器 ${assignment.key}`);
    }
  }

  assertNoSensitiveKeys(result);
  return { data: result, notes };
}

export function findLatestGoodExport(outputDir, options = {}) {
  if (!fs.existsSync(outputDir)) {
    throw new Error(`GGScanner 输出目录不存在：${outputDir}`);
  }
  const files = fs.readdirSync(outputDir)
    .filter((name) => /^good_export_.*\.json$/i.test(name))
    .filter((name) => options.allowPartial || !/_partial_/i.test(name))
    .map((name) => {
      const filePath = path.join(outputDir, name);
      return { filePath, mtimeMs: fs.statSync(filePath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (files.length === 0) {
    throw new Error(`未在 ${outputDir} 找到可用的 good_export_*.json`);
  }
  return files[0].filePath;
}
