import fs from 'node:fs';
import path from 'node:path';

const CATEGORY_KEYS = {
  characters: 'characters',
  weapons: 'weapons',
  artifactSets: 'sets',
};

const DISPLAY_OVERRIDES = {
  characters: new Map([
    ['TravelerAnemo', '旅行者（风）'],
    ['TravelerGeo', '旅行者（岩）'],
    ['TravelerElectro', '旅行者（雷）'],
    ['TravelerDendro', '旅行者（草）'],
    ['TravelerHydro', '旅行者（水）'],
    ['TravelerCryo', '旅行者（冰）'],
    ['TravelerPyro', '旅行者（火）'],
  ]),
};

export function createEmptyLocalizer() {
  return {
    version: '',
    characters: new Map(),
    weapons: new Map(),
    sets: new Map(),
  };
}

export function loadScannerLocalizer(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return createEmptyLocalizer();
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const data = raw?.data?.mappings ? raw.data : raw;
  const mappings = data.mappings || data;
  const localizer = createEmptyLocalizer();
  localizer.version = String(data.sourceRevision || raw?.data?.sourceRevision || '');

  for (const [sourceKey, targetKey] of Object.entries(CATEGORY_KEYS)) {
    const list = mappings[sourceKey];
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const id = entry?.id;
      if (!id) continue;
      const label = entry?.n?.zh || entry?.n?.en || id;
      localizer[targetKey].set(id, label);
    }
  }
  return localizer;
}

export function defaultScannerDataPath(scanPath) {
  if (!scanPath) return null;
  const scanDir = path.dirname(path.resolve(scanPath));
  const candidates = [
    path.join(scanDir, '..', 'data', 'genshin_scanner_data.json'),
    path.join(scanDir, 'genshin_scanner_data.json'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

export function localize(localizer, category, key, fallback = null) {
  if (!key) return fallback ?? '';
  if (DISPLAY_OVERRIDES[category]?.has(key)) return DISPLAY_OVERRIDES[category].get(key);
  const map = localizer?.[category];
  if (map instanceof Map && map.has(key)) return map.get(key);
  return fallback ?? key;
}

export function findLocalizedKey(localizer, category, input) {
  const normalized = String(input || '').trim();
  if (!normalized) return null;
  const overrides = DISPLAY_OVERRIDES[category];
  if (overrides) {
    if (overrides.has(normalized)) return normalized;
    for (const [key, label] of overrides.entries()) {
      if (label === normalized) return key;
    }
  }
  const map = localizer?.[category];
  if (map instanceof Map) {
    if (map.has(normalized)) return normalized;
    for (const [key, label] of map.entries()) {
      if (label === normalized) return key;
    }
  }
  return normalized;
}
