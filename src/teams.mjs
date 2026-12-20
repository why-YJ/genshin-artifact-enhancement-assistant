import fs from 'node:fs';
import { GOOD_SET_TO_MONA } from './constants.mjs';
import { findLocalizedKey, localize } from './localizer.mjs';

export function loadTeamConfig(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { teams: [], additionalCharacters: [], characterConstraints: {} };
  }
  const config = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return {
    teams: Array.isArray(config.teams) ? config.teams : [],
    additionalCharacters: Array.isArray(config.additionalCharacters) ? config.additionalCharacters : [],
    characterConstraints: config.characterConstraints && typeof config.characterConstraints === 'object'
      ? config.characterConstraints
      : {},
  };
}

function resolveCharacter(rawName, goodData, localizer) {
  const direct = String(rawName || '').trim();
  if (!direct) return null;
  const localizedKey = findLocalizedKey(localizer, 'characters', direct);
  const candidates = [direct, localizedKey].filter(Boolean);
  return goodData.characters.find((character) => candidates.includes(character.key)) || null;
}

function resolveConstraint(characterKey, constraints, localizer) {
  if (!constraints || typeof constraints !== 'object') return null;
  let rawConstraint = constraints[characterKey] || null;
  if (!rawConstraint) {
    const localizedCharacter = localize(localizer, 'characters', characterKey);
    rawConstraint = constraints[localizedCharacter] || null;
  }
  if (!rawConstraint) {
    for (const [configKey, value] of Object.entries(constraints)) {
      if (findLocalizedKey(localizer, 'characters', configKey) === characterKey) {
        rawConstraint = value;
        break;
      }
    }
  }
  if (!rawConstraint || !rawConstraint.set4) return null;
  const setInput = String(rawConstraint.set4).trim();
  const goodSetKey = findLocalizedKey(localizer, 'sets', setInput) || setInput;
  const monaSetKey = GOOD_SET_TO_MONA[goodSetKey] || goodSetKey;
  return {
    set4: goodSetKey,
    set4MonaKey: monaSetKey,
    set4Label: localize(localizer, 'sets', goodSetKey),
  };
}

export function buildOptimizationJobs(goodData, localizer, options = {}) {
  const jobs = [];
  const warnings = [];
  const seen = new Set();
  const teamConfig = options.teamConfig || { teams: [], additionalCharacters: [], characterConstraints: {} };

  const addJob = (rawName, meta) => {
    const character = resolveCharacter(rawName, goodData, localizer);
    if (!character) {
      warnings.push(`账号数据中未找到角色：${rawName}`);
      return;
    }
    if (seen.has(character.key)) return;
    seen.add(character.key);
    const constraint = resolveConstraint(character.key, teamConfig.characterConstraints, localizer);
    jobs.push({
      characterKey: character.key,
      ...meta,
      ...(constraint ? { constraint } : {}),
    });
  };

  if (Array.isArray(options.characters) && options.characters.length > 0) {
    options.characters.forEach((characterKey) => addJob(characterKey, { role: 'custom', teamId: 'custom', teamName: '自定义角色' }));
  } else if (options.all) {
    [...goodData.characters]
      .sort((a, b) => (b.level - a.level) || (b.constellation - a.constellation) || a.key.localeCompare(b.key))
      .forEach((character) => addJob(character.key, { role: 'all', teamId: 'all', teamName: '全部角色' }));
  } else {
    teamConfig.teams.forEach((team) => {
      (team.characters || []).forEach((characterKey) => addJob(characterKey, {
        role: 'team',
        teamId: team.id || team.name || 'team',
        teamName: team.name || team.id || '队伍',
      }));
    });
    if (options.includeExtras !== false) {
      teamConfig.additionalCharacters.forEach((characterKey) => addJob(characterKey, {
        role: 'extra',
        teamId: 'additional',
        teamName: '额外角色独立最优',
      }));
    }
  }

  return { jobs, warnings };
}
