import {
  ARTIFACT_MAIN_VALUES,
  CHARACTER_ALIASES,
  GOOD_SET_TO_MONA,
  GOOD_SLOT_TO_POSITION,
  GOOD_STAT_TO_MONA,
  WEAPON_ALIASES,
} from './constants.mjs';

export class GoodConversionError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'GoodConversionError';
    this.details = details;
  }
}

export function mapCharacterKey(rawKey, availableKeys = null) {
  const mapped = CHARACTER_ALIASES[rawKey] || rawKey;
  if (availableKeys && !availableKeys.has(mapped)) return null;
  return mapped;
}

export function mapWeaponKey(rawKey, availableKeys = null) {
  const mapped = WEAPON_ALIASES[rawKey] || rawKey;
  if (availableKeys && !availableKeys.has(mapped)) return null;
  return mapped;
}

export function inferAscend(level, ascension) {
  const numericLevel = Number(level);
  const numericAscension = Number(ascension || 0);
  const requiredByLevel = new Map([[20, 1], [40, 2], [50, 3], [60, 4], [70, 5], [80, 6]]);
  if (requiredByLevel.has(numericLevel)) return numericAscension >= requiredByLevel.get(numericLevel);
  if (numericLevel >= 90) return numericAscension >= 6;
  return true;
}

export function getMainStatValue(rarity, statKey, level) {
  const rarityTable = ARTIFACT_MAIN_VALUES[rarity];
  if (!rarityTable) throw new GoodConversionError(`不支持圣遗物星级：${rarity}`);
  const values = rarityTable[statKey];
  if (!values) throw new GoodConversionError(`不支持主词条：${rarity} 星 ${statKey}`);
  const numericLevel = Number(level);
  if (!Number.isInteger(numericLevel) || numericLevel < 0 || numericLevel >= values.length) {
    throw new GoodConversionError(`主词条等级越界：${rarity} 星 ${statKey} +${level}`);
  }
  return values[numericLevel];
}

export function convertGoodArtifact(artifact, index) {
  const setId = GOOD_SET_TO_MONA[artifact.setKey];
  if (!setId) throw new GoodConversionError(`不支持圣遗物套装：${artifact.setKey}`);
  const position = GOOD_SLOT_TO_POSITION[artifact.slotKey];
  if (!position) throw new GoodConversionError(`不支持圣遗物部位：${artifact.slotKey}`);
  const mainName = GOOD_STAT_TO_MONA[artifact.mainStatKey];
  if (!mainName) throw new GoodConversionError(`不支持主词条：${artifact.mainStatKey}`);
  const mainValue = getMainStatValue(artifact.rarity, artifact.mainStatKey, artifact.level);

  const normalTags = [];
  for (const substat of artifact.substats || []) {
    const statName = GOOD_STAT_TO_MONA[substat.key];
    if (!statName) throw new GoodConversionError(`不支持副词条：${substat.key}`);
    const isPercentage = substat.key.endsWith('_');
    normalTags.push({
      name: statName,
      value: isPercentage ? Number(substat.value) / 100 : Number(substat.value),
    });
  }

  const id = index + 1;
  const mona = {
    id,
    setName: setId,
    position,
    mainTag: { name: mainName, value: mainValue },
    normalTags,
    level: artifact.level,
    star: artifact.rarity,
  };
  if (artifact.location) mona.equip = artifact.location;

  const record = {
    id,
    sourceIndex: index,
    setKey: artifact.setKey,
    monaSetName: setId,
    slotKey: artifact.slotKey,
    position,
    level: artifact.level,
    rarity: artifact.rarity,
    mainStatKey: artifact.mainStatKey,
    mainValue,
    substats: artifact.substats.map((substat) => ({ ...substat })),
    location: artifact.location,
    lock: artifact.lock,
    astralMark: artifact.astralMark,
    elixirCrafted: artifact.elixirCrafted,
    totalRolls: artifact.totalRolls,
  };

  return { mona, record };
}

export function convertGoodDataToMona(data, options = {}) {
  const minLevel = Number.isFinite(Number(options.minLevel)) ? Number(options.minLevel) : 16;
  const minRarity = Number.isFinite(Number(options.minRarity)) ? Number(options.minRarity) : 1;
  const allMona = [];
  const allRecords = [];
  const skipped = [];

  data.artifacts.forEach((artifact, index) => {
    try {
      const converted = convertGoodArtifact(artifact, index);
      allMona.push(converted.mona);
      allRecords.push(converted.record);
    } catch (error) {
      if (!(error instanceof GoodConversionError)) throw error;
      skipped.push({
        id: index + 1,
        setKey: artifact.setKey,
        slotKey: artifact.slotKey,
        mainStatKey: artifact.mainStatKey,
        message: error.message,
      });
    }
  });

  if (skipped.length > 0 && !options.allowSkipped) {
    throw new GoodConversionError(`有 ${skipped.length} 件圣遗物无法转换`, skipped);
  }

  const eligibleMona = allMona.filter((artifact) => artifact.level >= minLevel && artifact.star >= minRarity);
  const eligibleIds = new Set(eligibleMona.map((artifact) => artifact.id));
  const eligibleRecords = allRecords.filter((record) => eligibleIds.has(record.id));
  const recordById = new Map(allRecords.map((record) => [record.id, record]));

  const manualImport = { version: '1', flower: [], feather: [], sand: [], cup: [], head: [] };
  for (const artifact of allMona) manualImport[artifact.position].push(artifact);

  return {
    allCount: allMona.length,
    skipped,
    eligibleCount: eligibleMona.length,
    eligibleMona,
    eligibleRecords,
    recordById,
    manualImport,
  };
}
