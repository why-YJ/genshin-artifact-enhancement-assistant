import { SLOT_LABELS, STAT_LABELS } from './constants.mjs';
import { localize } from './localizer.mjs';
import { assertNoSensitiveKeys } from './good-data.mjs';
import { verifyDisjoint } from './allocator.mjs';

const PLAN_SLOTS = [
  ['flower', 'flower'],
  ['feather', 'feather'],
  ['sand', 'sand'],
  ['goblet', 'goblet'],
  ['head', 'head'],
];

export const KNOWN_LIMITATION = '当前优化器使用莫娜默认输出目标函数，适合主 C / 输出向角色；盾辅、奶妈、充能/精通辅助等功能位可能被错误按输出配置（例如盾辅钟离可能被分配到攻击主词条），必须人工按角色定位复核。';

function formatNumber(value, digits = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  return number.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatPercentPoints(value) {
  const number = Number(value) * 100;
  return `${Number(number.toFixed(1))}%`;
}

function formatGoodStat(key, value, isMain = false) {
  if (String(key).endsWith('_')) {
    const percentage = isMain ? Number(value) * 100 : Number(value);
    return `${Number(percentage.toFixed(1))}%`;
  }
  const number = Number(value);
  if (Number.isInteger(number)) return String(number);
  return String(Number(number.toFixed(1)));
}

function statLabel(key) {
  return STAT_LABELS[key] || key;
}

function artifactDetail(record, localizer) {
  if (!record) return null;
  return {
    id: record.id,
    sourceIndex: record.sourceIndex,
    setKey: record.setKey,
    setName: localize(localizer, 'sets', record.setKey),
    slotKey: record.slotKey,
    slotName: SLOT_LABELS[record.slotKey] || record.slotKey,
    level: record.level,
    rarity: record.rarity,
    mainStat: {
      key: record.mainStatKey,
      name: statLabel(record.mainStatKey),
      value: record.mainValue,
      display: `${statLabel(record.mainStatKey)} ${formatGoodStat(record.mainStatKey, record.mainValue, true)}`,
    },
    substats: record.substats.map((substat) => ({
      key: substat.key,
      name: statLabel(substat.key),
      value: substat.value,
      display: `${statLabel(substat.key)}+${formatGoodStat(substat.key, substat.value, false)}`,
    })),
    locationKey: record.location || '',
    locationName: record.location ? localize(localizer, 'characters', record.location) : '',
    lock: Boolean(record.lock),
    elixirCrafted: Boolean(record.elixirCrafted),
  };
}

function setSummary(artifacts, localizer) {
  const counts = new Map();
  for (const artifact of artifacts) {
    if (!artifact) continue;
    const key = artifact.setKey;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([setKey, count]) => `${localize(localizer, 'sets', setKey)}×${count}`)
    .join(' + ');
}

function buildPlan(result, conversion, localizer) {
  if (!result) return null;
  const artifacts = PLAN_SLOTS.map(([slot, property]) => {
    const id = result[property] ?? null;
    return id === null ? null : artifactDetail(conversion.recordById.get(Number(id)), localizer);
  });
  return {
    ids: PLAN_SLOTS.map(([, property]) => result[property] ?? null),
    value: Number(result.value),
    ratio: Number(result.ratio),
    setSummary: setSummary(artifacts.filter(Boolean), localizer),
    artifacts,
  };
}

function teamCharactersForReport(team, optimizerByCharacter) {
  return (team.characters || [])
    .map((key) => optimizerByCharacter.get(key))
    .filter(Boolean);
}

function weaponText(optimizerResult, localizer) {
  const weapon = optimizerResult.weapon;
  const actualKey = weapon.equippedKey || weapon.rawKey;
  const actualName = localize(localizer, 'weapons', actualKey);
  const usedName = localize(localizer, 'weapons', weapon.rawKey);
  const level = optimizerResult.weapon.interface?.level;
  const refine = optimizerResult.weapon.interface?.refine;
  if (weapon.source === 'fallback' && actualKey && actualKey !== weapon.rawKey) {
    return `${actualName}（Lv.${level} · R${refine}；莫娜计算改用 ${usedName}）`;
  }
  return `${usedName}（Lv.${level} · R${refine}）`;
}

function markdownArtifact(artifact) {
  const substats = artifact.substats.length > 0
    ? artifact.substats.map((substat) => substat.display).join(' / ')
    : '无副词条';
  const equipped = artifact.locationName ? ` · 当前：${artifact.locationName}` : '';
  return `- **${artifact.slotName}**｜${artifact.setName}｜${artifact.mainStat.display}｜${substats}｜+${artifact.level} · ${artifact.rarity}★${equipped}`;
}

function renderPlanMarkdown(plan, heading) {
  const lines = [`${heading}（评分 ${formatNumber(plan.value)} · 效率 ${formatNumber(plan.ratio * 100, 1)}%）`, '', `- 套装：${plan.setSummary}`];
  for (const artifact of plan.artifacts) {
    if (artifact) lines.push(markdownArtifact(artifact));
  }
  lines.push('');
  return lines;
}

function normalizePlanForJson(plan) {
  if (!plan) return null;
  return plan;
}

export function buildReport(params) {
  const {
    scanPath,
    scanMtime,
    goodData,
    summary,
    conversion,
    localizer,
    monaRun,
    optimizerJobs,
    teamConfig,
    allocation,
    generatedAt = new Date().toISOString(),
    supplementNotes = [],
    options = {},
  } = params;

  const optimizerByCharacter = new Map(monaRun.results.map((result) => [result.characterKey, result]));
  const goodCharacterByKey = new Map(goodData.characters.map((character) => [character.key, character]));

  const allocationByCharacter = new Map(
    (allocation?.assignments || []).map((assignment) => [assignment.characterKey, assignment]),
  );

  const teamGroups = [];
  if (Array.isArray(options.characters) && options.characters.length > 0) {
    teamGroups.push({
      id: 'custom',
      name: '自定义角色',
      characters: optimizerJobs.map((job) => job.characterKey),
    });
  } else if (options.all) {
    teamGroups.push({
      id: 'all',
      name: '全部角色',
      characters: optimizerJobs.map((job) => job.characterKey),
    });
  } else {
    for (const team of teamConfig.teams || []) {
      const found = teamCharactersForReport(team, optimizerByCharacter);
      if (found.length > 0) teamGroups.push(team);
    }
  }

  const teams = teamGroups.map((team) => ({
    id: team.id || team.name || 'team',
    name: team.name || team.id || '队伍',
    characters: (team.characters || [])
      .map((characterKey) => optimizerByCharacter.get(characterKey))
      .filter(Boolean)
      .map((character) => {
        const assignment = allocationByCharacter.get(character.characterKey);
        const personalBestPlan = buildPlan(character.results[0], conversion, localizer);
        const allocatedPlan = assignment
          ? buildPlan(assignment.combo, conversion, localizer)
          : null;
        const personalBestIds = personalBestPlan?.ids || [];
        const allocatedIds = allocatedPlan?.ids || [];
        const sameAsPersonalBest = assignment
          ? personalBestIds.length === allocatedIds.length
            && personalBestIds.every((id, index) => id === allocatedIds[index])
          : false;
        const goodCharacter = goodCharacterByKey.get(character.characterKey) || {};
        const forcedSet = character.constraint?.set4 ? {
          key: character.constraint.set4.rawKey || character.constraint.set4.monaKey,
          name: character.constraint.set4.label
            || localize(localizer, 'sets', character.constraint.set4.rawKey || character.constraint.set4.monaKey),
          pieces: 4,
        } : null;
        return {
          characterKey: character.characterKey,
          name: localize(localizer, 'characters', character.characterKey),
          level: goodCharacter.level,
          constellation: goodCharacter.constellation,
          talent: goodCharacter.talent,
          weaponText: weaponText(character, localizer),
          weapon: character.weapon,
          targetFunction: character.targetFunction.name,
          forcedSet,
          elapsedMs: character.elapsedMs,
          personalBest: {
            plan: normalizePlanForJson(personalBestPlan),
            value: character.results[0]?.value ?? null,
            ratio: 1,
          },
          allocated: assignment ? {
            plan: normalizePlanForJson(allocatedPlan),
            value: assignment.value,
            ratioToPersonalBest: assignment.ratioToPersonalBest,
            valueLossFromPersonalBest: assignment.valueLossFromPersonalBest,
            sameAsPersonalBest,
          } : null,
          alternatives: character.results.slice(0, 3).map((result) => ({
            value: result.value,
            ratio: result.ratio,
            ids: PLAN_SLOTS.map(([, property]) => result[property]),
          })),
        };
      }),
  }));

  const additionalCharacters = optimizerJobs
    .filter((job) => job.role === 'extra')
    .map((job) => optimizerByCharacter.get(job.characterKey))
    .filter(Boolean)
    .map((character) => {
      const goodCharacter = goodCharacterByKey.get(character.characterKey) || {};
      const forcedSet = character.constraint?.set4 ? {
        key: character.constraint.set4.rawKey || character.constraint.set4.monaKey,
        name: character.constraint.set4.label
          || localize(localizer, 'sets', character.constraint.set4.rawKey || character.constraint.set4.monaKey),
        pieces: 4,
      } : null;
      return {
        characterKey: character.characterKey,
        name: localize(localizer, 'characters', character.characterKey),
        level: goodCharacter.level,
        constellation: goodCharacter.constellation,
        talent: goodCharacter.talent,
        weaponText: weaponText(character, localizer),
        targetFunction: character.targetFunction.name,
        forcedSet,
        personalBest: {
          plan: buildPlan(character.results[0], conversion, localizer),
          value: character.results[0]?.value ?? null,
          ratio: 1,
        },
        alternatives: character.results.slice(0, 3).map((result) => ({
          value: result.value,
          ratio: result.ratio,
          ids: PLAN_SLOTS.map(([, property]) => result[property]),
        })),
      };
    });

  const allocationCheck = allocation
    ? verifyDisjoint(allocation.assignments)
    : { ok: true, uniqueCount: 0, conflicts: [] };

  const teamPersonalBestIds = [];
  for (const team of teams) {
    for (const character of team.characters) {
      for (const id of character.personalBest.plan?.ids || []) {
        if (id !== null) teamPersonalBestIds.push({ characterKey: character.characterKey, id });
      }
    }
  }
  const seenPersonalBest = new Map();
  let personalBestConflicts = 0;
  for (const entry of teamPersonalBestIds) {
    if (seenPersonalBest.has(entry.id)) personalBestConflicts += 1;
    else seenPersonalBest.set(entry.id, entry.characterKey);
  }

  const warnings = [
    ...(monaRun.errors || []).map((error) => `${error.characterKey}：${error.error || '优化失败'}`),
    ...monaRun.results
      .filter((result) => result.weapon.warning)
      .map((result) => `${localize(localizer, 'characters', result.characterKey)}：${result.weapon.warning}`),
  ];

  const artifactsById = {};
  for (const record of conversion.eligibleRecords) {
    artifactsById[record.id] = artifactDetail(record, localizer);
  }

  const reportData = {
    schemaVersion: 1,
    meta: {
      generatedAt,
      scanFile: scanPath,
      scanModifiedAt: scanMtime || null,
      goodVersion: goodData.version,
      goodSource: goodData.source,
      monaVersion: monaRun.metadata.monaVersion,
      monaWebDir: monaRun.metadata.monaWebDir,
      algorithm: options.algorithm || 'AStarV2',
      minArtifactLevel: options.minLevel ?? 16,
      minArtifactRarity: options.minRarity ?? 1,
      supplementNotes: Array.isArray(supplementNotes) ? supplementNotes : [],
      disclaimer: KNOWN_LIMITATION,
    },
    summary: {
      ...summary,
      eligibleFiveStarArtifacts: conversion.eligibleRecords.filter((record) => record.rarity === 5).length,
      convertedArtifacts: conversion.allCount,
      eligibleArtifactsForOptimization: conversion.eligibleCount,
      skippedArtifacts: conversion.skipped.length,
    },
    teams,
    additionalCharacters,
    disjointAllocation: allocation ? {
      ok: allocationCheck.ok,
      objective: allocation.objective,
      repairedCharacters: allocation.repairedCharacters || [],
      pairwiseImprovements: allocation.pairwiseImprovements || [],
      totalRatio: allocation.totalRatio,
      averageRatio: allocation.averageRatio,
      assignedCharacters: allocation.assignments.length,
      requiredArtifacts: allocation.requiredArtifactIds,
      uniqueArtifacts: allocation.uniqueArtifactIds,
      conflicts: allocationCheck.conflicts,
      personalBestTop1ConflictCount: personalBestConflicts,
    } : null,
    warnings,
    optimizerErrors: monaRun.errors,
    artifactCatalog: artifactsById,
    optimizerRaw: monaRun.results.map((result) => ({
      characterKey: result.characterKey,
      role: result.role,
      teamId: result.teamId,
      teamName: result.teamName,
      elapsedMs: result.elapsedMs,
      character: result.character,
      weapon: result.weapon,
      targetFunction: result.targetFunction,
      constraint: result.constraint || null,
      algorithm: result.algorithm || null,
      resultCount: result.resultCount,
      results: result.results,
    })),
  };

  const markdown = renderMarkdown(reportData);
  assertNoSensitiveKeys(reportData);
  return { reportData, markdown };
}

function renderMarkdown(reportData) {
  const lines = [];
  const { meta, summary, teams, additionalCharacters, disjointAllocation, warnings } = reportData;
  lines.push('# 原神圣遗物最优配装报告');
  lines.push('');
  lines.push(`> **重要限制：辅助角色结果可能不准确。** ${KNOWN_LIMITATION}`);
  lines.push('');
  lines.push(`- 生成时间：${meta.generatedAt}`);
  lines.push(`- 扫描数据：\`${meta.scanFile}\`（GOOD v${meta.goodVersion} · ${meta.goodSource}）`);
  lines.push(`- 优化引擎：莫娜占卜铺 ${meta.monaVersion} · 算法 ${meta.algorithm}`);
  lines.push(`- 候选范围：+${meta.minArtifactLevel} 及以上圣遗物（${summary.eligibleArtifactsForOptimization} 件）`);
  lines.push('');
  lines.push('## 数据概览');
  lines.push('');
  lines.push('| 项目 | 数量 |');
  lines.push('| --- | ---: |');
  lines.push(`| 角色 | ${summary.characters} |`);
  lines.push(`| 武器（副本 / 不同种类） | ${summary.weapons} / ${summary.uniqueWeaponKeys} |`);
  lines.push(`| 圣遗物总数 | ${summary.artifacts} |`);
  lines.push(`| 参与计算的 +16 以上圣遗物 | ${summary.eligibleArtifactsForOptimization} |`);
  lines.push(`| 其中五星 | ${summary.eligibleFiveStarArtifacts} |`);
  lines.push('');

  if (meta.supplementNotes?.length > 0) {
    lines.push('## 数据补充说明');
    lines.push('');
    for (const note of meta.supplementNotes) lines.push(`- ${note}`);
    lines.push('');
  }

  const forcedCharacters = [
    ...teams.flatMap((team) => team.characters),
    ...additionalCharacters,
  ].filter((character) => character.forcedSet);
  if (forcedCharacters.length > 0) {
    lines.push('## 强制套装约束');
    lines.push('');
    for (const character of forcedCharacters) {
      lines.push(`- ${character.name}：${character.forcedSet.name} ${character.forcedSet.pieces} 件`);
    }
    lines.push('');
  }

  if (disjointAllocation) {
    const pct = formatNumber(disjointAllocation.averageRatio * 100, 1);
    lines.push('## 不重叠分配结论');
    lines.push('');
    lines.push(`- 共为 ${disjointAllocation.assignedCharacters} 名角色分配 ${disjointAllocation.requiredArtifacts} 件圣遗物，实际使用 ${disjointAllocation.uniqueArtifacts} 件，重复数为 ${disjointAllocation.conflicts.length}。`);
    lines.push(`- 综合效率：${pct}%（各角色“当前分配评分 / 个人最优评分”的平均值，用于在共享仓库下公平取舍）。`);
    lines.push(`- 若直接采用每名角色的独立最优，当前 ${disjointAllocation.assignedCharacters} 名受分配角色之间会有 ${disjointAllocation.personalBestTop1ConflictCount} 次圣遗物复用；下面的方案已经消除这些冲突。`);
    if (disjointAllocation.repairedCharacters.length > 0) {
      lines.push(`- 其中 ${disjointAllocation.repairedCharacters.length} 名角色在原候选池冲突后，已排除已占用圣遗物重新调用莫娜优化器计算。`);
    }
    if (disjointAllocation.pairwiseImprovements.length > 0) {
      lines.push(`- 已完成局部两两互换提升：${disjointAllocation.pairwiseImprovements.length} 对角色组合获得更高总效率。`);
    }
    lines.push('');
  }

  lines.push('## 不重叠配装方案');
  lines.push('');
  lines.push('> 说明：以下队伍与角色组参与同一轮无冲突分配，所有列出的角色之间不共用同一件圣遗物。每名角色先给出“无冲突可用方案”，若它不同于独立最优，再折叠列出个人最优供参考。');
  lines.push('');

  for (const team of teams) {
    lines.push(`### ${team.name}`);
    lines.push('');
    lines.push('| 角色 | 武器 | 队伍方案套装 | 评分 | 个人最优效率 |');
    lines.push('| --- | --- | --- | ---: | ---: |');
    for (const character of team.characters) {
      const plan = character.allocated?.plan || character.personalBest.plan;
      const efficiency = character.allocated ? character.allocated.ratioToPersonalBest * 100 : 100;
      lines.push(`| ${character.name} | ${character.weaponText} | ${plan.setSummary} | ${formatNumber(plan.value)} | ${formatNumber(efficiency, 1)}% |`);
    }
    lines.push('');

    for (const character of team.characters) {
      lines.push(`#### ${character.name}（Lv.${character.level} · C${character.constellation} · 天赋 ${character.talent?.auto}/${character.talent?.skill}/${character.talent?.burst}）`);
      lines.push('');
      lines.push(`- 武器：${character.weaponText}`);
      lines.push(`- 莫娜目标函数：\`${character.targetFunction}\``);
      if (character.forcedSet) {
        lines.push(`- 强制套装：${character.forcedSet.name} ${character.forcedSet.pieces} 件（优化时已约束）`);
      }
      lines.push('');
      if (character.allocated) {
        const allocatedPlan = character.allocated.plan;
        lines.push(`**队伍不重叠方案**（评分 ${formatNumber(allocatedPlan.value)} · 相对个人最优 ${formatNumber(character.allocated.ratioToPersonalBest * 100, 1)}%）`);
        lines.push('');
        lines.push(`- 套装：${allocatedPlan.setSummary}`);
        for (const artifact of allocatedPlan.artifacts) {
          if (artifact) lines.push(markdownArtifact(artifact));
        }
        lines.push('');
        if (character.allocated.sameAsPersonalBest) {
          lines.push('该方案与角色独立最优相同。');
          lines.push('');
        } else {
          lines.push('<details>');
          lines.push('<summary>查看个人最优方案（独立计算，可能与其他角色冲突）</summary>');
          lines.push('');
          lines.push(`- 评分：${formatNumber(character.personalBest.value)}`);
          lines.push(`- 套装：${character.personalBest.plan.setSummary}`);
          for (const artifact of character.personalBest.plan.artifacts) {
            if (artifact) lines.push(markdownArtifact(artifact));
          }
          lines.push('');
          lines.push('</details>');
          lines.push('');
        }
      } else {
        lines.push(`**独立最优方案**（评分 ${formatNumber(character.personalBest.value)}）`);
        lines.push('');
        lines.push(`- 套装：${character.personalBest.plan.setSummary}`);
        for (const artifact of character.personalBest.plan.artifacts) {
          if (artifact) lines.push(markdownArtifact(artifact));
        }
        lines.push('');
      }
    }
  }

  if (additionalCharacters.length > 0) {
    lines.push('## 其他高投入角色：独立最优方案');
    lines.push('');
    lines.push('> 这些角色未纳入上面的无冲突配装组，以下为各自独立最优方案，可能与已分配方案共用圣遗物，实际装备时需要自行取舍。');
    lines.push('');
    for (const character of additionalCharacters) {
      lines.push(`### ${character.name}（Lv.${character.level} · C${character.constellation} · 天赋 ${character.talent?.auto}/${character.talent?.skill}/${character.talent?.burst}）`);
      lines.push('');
      lines.push(`- 武器：${character.weaponText}`);
      lines.push(`- 莫娜目标函数：\`${character.targetFunction}\``);
      if (character.forcedSet) {
        lines.push(`- 强制套装：${character.forcedSet.name} ${character.forcedSet.pieces} 件（优化时已约束）`);
      }
      lines.push(`- 评分：${formatNumber(character.personalBest.value)}`);
      lines.push(`- 套装：${character.personalBest.plan.setSummary}`);
      for (const artifact of character.personalBest.plan.artifacts) {
        if (artifact) lines.push(markdownArtifact(artifact));
      }
      lines.push('');
    }
  }

  const disjointCharacterCount = teams
    .flatMap((team) => team.characters || [])
    .filter((character) => Boolean(character.allocated)).length;
  const independentCharacterCount = additionalCharacters.length;
  lines.push('## 方案保存与自动装备');
  lines.push('');
  lines.push(`- 精确配装已保存为同目录 \`loadouts.json\`，包含 ${disjointCharacterCount} 名无冲突角色与 ${independentCharacterCount} 名额外独立角色的五件套清单。`);
  lines.push(`- 针对 ${disjointCharacterCount} 名无冲突角色已生成 \`ggscanner-equip-request.json\`，共 ${disjointCharacterCount * 5} 条精确装备指令。`);
  lines.push('- 本流程默认不修改游戏内装备；如需让 GGScanner 自动逐件替换，启动其 Manager/管理页本地服务后执行 `node src/cli.mjs equip --apply`。');
  lines.push('- 原神 5.7+ 的“快速装备 → 自定义方案”每名角色可保存两套，但保存的是套装/主属性等筛选条件，不能由外部接口直接写入精确五件圣遗物；精确方案以本项目的 `loadouts.json` 为准。');
  lines.push('');

  lines.push('## 说明与限制');
  lines.push('');
  lines.push(`- **辅助角色结果可能不准确**：${KNOWN_LIMITATION}`);
  lines.push('- 只使用等级 ≥ +16 的圣遗物，与莫娜占卜铺“计算”页面的默认候选范围一致。');
  lines.push('- 评分来自每名角色在莫娜占卜铺中的默认目标函数与自动圣遗物效果配置；这是同一角色方案间的排序指标，不同角色之间的原始分值不可直接比较。');
  lines.push('- 带有强制套装约束的角色，其“个人最优”也是在相同强制套装条件下计算出的最高分，因此效率仍按同一约束比较。');
  if (forcedCharacters.length > 0) {
    lines.push('- 强制四件套角色若默认 AStarV2 候选过少，会自动回退到 AStar 补充备选方案；两者返回的最高分一致。');
  }
  lines.push('- 无冲突方案按“各角色相对个人最优效率之和最大”进行分配；如果更看重主 C，可在 `config/teams.json` 调整角色或改用 `--characters` 单独计算。');
  lines.push('- 本报告只写入清洗后的角色、武器和圣遗物数据，不写入 UID 或登录凭据。');
  if (warnings.length > 0) {
    lines.push('');
    lines.push('### 警告');
    lines.push('');
    for (const warning of warnings) lines.push(`- ${warning}`);
  }
  lines.push('');
  return lines.join('\n');
}
