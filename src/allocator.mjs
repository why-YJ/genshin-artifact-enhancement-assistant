const SLOTS = ['flower', 'feather', 'sand', 'goblet', 'head'];

export class AllocationError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'AllocationError';
    this.details = details;
  }
}

function comboIds(result) {
  return SLOTS.map((slot) => result?.[slot]).filter((id) => id !== null && id !== undefined);
}

function normalizeCandidates(characterResult, candidateLimit) {
  const seen = new Set();
  const candidates = [];
  for (const result of characterResult.results || []) {
    const ids = comboIds(result);
    if (ids.length !== SLOTS.length) continue;
    const key = ids.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      flower: result.flower,
      feather: result.feather,
      sand: result.sand,
      goblet: result.goblet,
      head: result.head,
      value: Number(result.value),
      ratio: Number(result.ratio),
    });
    if (candidates.length >= candidateLimit) break;
  }
  if (candidates.length === 0) {
    throw new AllocationError(`角色 ${characterResult.characterKey} 没有可用的五件套候选方案`);
  }
  return candidates;
}

export function verifyDisjoint(assignments) {
  const seen = new Map();
  const conflicts = [];
  for (const assignment of assignments) {
    const ids = assignment.ids || comboIds(assignment.combo || assignment);
    for (const id of ids) {
      if (seen.has(id)) {
        conflicts.push({ artifactId: id, first: seen.get(id), second: assignment.characterKey });
      } else {
        seen.set(id, assignment.characterKey);
      }
    }
  }
  return { ok: conflicts.length === 0, uniqueCount: seen.size, conflicts };
}

export function allocateDisjointArtifacts(characterResults, options = {}) {
  const beamWidth = Math.max(1, Number(options.beamWidth) || 600);
  const candidateLimit = Math.max(1, Number(options.candidateLimit) || 100);
  if (!Array.isArray(characterResults) || characterResults.length === 0) {
    return {
      ok: true,
      objective: 'sumRatio',
      totalRatio: 0,
      averageRatio: 0,
      assignments: [],
      uniqueArtifactIds: 0,
    };
  }

  const characters = characterResults.map((character) => {
    const candidates = normalizeCandidates(character, candidateLimit);
    return {
      characterKey: character.characterKey,
      candidates,
      best: candidates[0],
    };
  });

  const allIds = new Set();
  for (const character of characters) {
    for (const candidate of character.candidates) {
      for (const id of comboIds(candidate)) allIds.add(id);
    }
  }
  const idToBit = new Map([...allIds].map((id, index) => [id, index]));

  for (const character of characters) {
    for (const candidate of character.candidates) {
      let mask = 0n;
      for (const id of comboIds(candidate)) mask |= (1n << BigInt(idToBit.get(id)));
      candidate.mask = mask;
    }
  }

  let beam = [{ mask: 0n, score: 0, minRatio: 1, picks: [] }];

  for (let charIndex = 0; charIndex < characters.length; charIndex++) {
    const character = characters[charIndex];
    const expanded = [];
    for (const state of beam) {
      for (let candidateIndex = 0; candidateIndex < character.candidates.length; candidateIndex++) {
        const candidate = character.candidates[candidateIndex];
        if ((state.mask & candidate.mask) !== 0n) continue;
        expanded.push({
          mask: state.mask | candidate.mask,
          score: state.score + candidate.ratio,
          minRatio: Math.min(state.minRatio, candidate.ratio),
          picks: [...state.picks, candidateIndex],
        });
      }
    }

    if (expanded.length === 0) {
      const prefix = characters.slice(0, charIndex).map((item) => item.characterKey);
      throw new AllocationError(
        `无法在候选池内为 ${character.characterKey} 找到不重复的圣遗物方案（已分配：${prefix.join('、')}）`,
        { failedCharacter: character.characterKey, assignedBefore: prefix },
      );
    }

    expanded.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.minRatio !== a.minRatio) return b.minRatio - a.minRatio;
      for (let i = 0; i < a.picks.length; i++) {
        if (a.picks[i] !== b.picks[i]) return a.picks[i] - b.picks[i];
      }
      return 0;
    });

    const seenMasks = new Set();
    const nextBeam = [];
    for (const state of expanded) {
      const maskKey = state.mask.toString(36);
      if (seenMasks.has(maskKey)) continue;
      seenMasks.add(maskKey);
      nextBeam.push(state);
      if (nextBeam.length >= beamWidth) break;
    }
    beam = nextBeam;
  }

  const best = beam[0];
  const assignments = characters.map((character, index) => {
    const candidateIndex = best.picks[index];
    const combo = character.candidates[candidateIndex];
    return {
      characterKey: character.characterKey,
      candidateIndex,
      combo,
      ids: comboIds(combo),
      ratio: combo.ratio,
      value: combo.value,
      personalBestRatio: character.best.ratio,
      personalBestValue: character.best.value,
      ratioToPersonalBest: character.best.value ? combo.value / character.best.value : combo.ratio,
      valueLossFromPersonalBest: character.best.value - combo.value,
    };
  });

  const check = verifyDisjoint(assignments);
  if (!check.ok) throw new AllocationError('内部错误：分配结果出现重复圣遗物', check);

  return {
    ok: true,
    objective: 'sumRatio',
    totalRatio: best.score,
    averageRatio: best.score / characters.length,
    assignments,
    uniqueArtifactIds: check.uniqueCount,
    requiredArtifactIds: characters.length * SLOTS.length,
  };
}

function overlaps(combo, usedIds) {
  for (const id of comboIds(combo)) {
    if (usedIds.has(id)) return true;
  }
  return false;
}

export async function allocateAdaptiveWithRepair(characterResults, options = {}) {
  const candidateLimit = Math.max(1, Number(options.candidateLimit) || 100);
  const reoptimize = options.reoptimize;
  if (typeof reoptimize !== 'function') {
    throw new AllocationError('自适应无冲突分配需要提供 reoptimize 回调');
  }

  const pool = characterResults.map((character, orderIndex) => ({
    characterKey: character.characterKey,
    orderIndex,
    candidates: normalizeCandidates(character, candidateLimit),
    personalBest: normalizeCandidates(character, 1)[0],
  }));

  const remaining = new Set(pool.map((_, index) => index));
  const usedIds = new Set();
  const assignments = [];
  const repairedCharacters = [];

  while (remaining.size > 0) {
    let selected = null;

    for (const poolIndex of remaining) {
      const character = pool[poolIndex];
      const feasibleCandidates = character.candidates.filter((candidate) => !overlaps(candidate, usedIds));
      const bestAvailable = feasibleCandidates[0] || null;
      const personalBestValue = character.personalBest.value;
      const bestAvailableRatio = bestAvailable && personalBestValue > 0
        ? bestAvailable.value / personalBestValue
        : 0;
      const regret = bestAvailable ? Math.max(0, 1 - bestAvailableRatio) : 1.1;
      const candidate = {
        poolIndex,
        character,
        feasibleCandidates,
        bestAvailable,
        regret,
        feasibleCount: feasibleCandidates.length,
      };

      if (!selected) {
        selected = candidate;
        continue;
      }
      const regretDelta = candidate.regret - selected.regret;
      if (regretDelta > 1e-12) {
        selected = candidate;
      } else if (Math.abs(regretDelta) <= 1e-12) {
        if (candidate.feasibleCount !== selected.feasibleCount) {
          if (candidate.feasibleCount < selected.feasibleCount) selected = candidate;
        } else if (candidate.character.orderIndex < selected.character.orderIndex) {
          selected = candidate;
        }
      }
    }

    const character = selected.character;
    let combo = selected.bestAvailable;
    let candidateIndex = combo ? character.candidates.indexOf(combo) : -1;
    let repaired = false;

    if (!combo) {
      const fresh = await reoptimize(character.characterKey, [...usedIds]);
      if (!fresh?.ok || !Array.isArray(fresh.results) || fresh.results.length === 0) {
        throw new AllocationError(
          `排除已占用圣遗物后，无法为 ${character.characterKey} 找到可用方案`,
          { failedCharacter: character.characterKey, fresh },
        );
      }
      const freshCandidate = normalizeCandidates({ characterKey: character.characterKey, results: fresh.results }, 1)[0];
      if (overlaps(freshCandidate, usedIds)) {
        throw new AllocationError(`重新优化结果仍与已占用圣遗物冲突：${character.characterKey}`);
      }
      combo = freshCandidate;
      candidateIndex = -1;
      repaired = true;
      repairedCharacters.push(character.characterKey);
    }

    for (const id of comboIds(combo)) usedIds.add(id);
    remaining.delete(selected.poolIndex);
    const personalBestValue = character.personalBest.value;
    const ratioToPersonalBest = personalBestValue > 0 ? combo.value / personalBestValue : combo.ratio;
    assignments.push({
      characterKey: character.characterKey,
      candidateIndex,
      combo,
      ids: comboIds(combo),
      ratio: combo.ratio,
      value: combo.value,
      personalBestRatio: 1,
      personalBestValue,
      ratioToPersonalBest,
      valueLossFromPersonalBest: personalBestValue - combo.value,
      repaired,
    });
  }

  assignments.sort((a, b) => {
    const orderA = pool.find((item) => item.characterKey === a.characterKey)?.orderIndex ?? 0;
    const orderB = pool.find((item) => item.characterKey === b.characterKey)?.orderIndex ?? 0;
    return orderA - orderB;
  });

  const check = verifyDisjoint(assignments);
  if (!check.ok) throw new AllocationError('内部错误：自适应分配出现重复圣遗物', check);
  const totalRatio = assignments.reduce((sum, assignment) => sum + assignment.ratioToPersonalBest, 0);

  return {
    ok: true,
    objective: 'adaptiveRepairSumRatio',
    totalRatio,
    averageRatio: totalRatio / assignments.length,
    assignments,
    uniqueArtifactIds: check.uniqueCount,
    requiredArtifactIds: assignments.length * SLOTS.length,
    repairedCharacters,
  };
}

function resultValue(result) {
  return Number(result?.value || 0);
}

function resultIds(result) {
  return SLOTS.map((slot) => result?.[slot] ?? null);
}

function scorePair(assignmentA, assignmentB, personalBestById) {
  const bestA = personalBestById.get(assignmentA.characterKey) || 0;
  const bestB = personalBestById.get(assignmentB.characterKey) || 0;
  const ratioA = bestA > 0 ? assignmentA.value / bestA : Number(assignmentA.ratio || 0);
  const ratioB = bestB > 0 ? assignmentB.value / bestB : Number(assignmentB.ratio || 0);
  return ratioA + ratioB;
}

export async function improveAllocationPairwise(allocation, characterResults, options = {}) {
  const reoptimize = options.reoptimize;
  if (typeof reoptimize !== 'function') throw new AllocationError('局部互换提升需要 reoptimize 回调');
  if (!allocation?.assignments?.length) return allocation;

  const maxPairs = Math.max(0, Number(options.maxPairs) || 8);
  const pairsPerLowCharacter = Math.max(1, Number(options.pairsPerLowCharacter) || 2);
  const minGain = Number.isFinite(Number(options.minGain)) ? Number(options.minGain) : 1e-4;
  if (maxPairs === 0) return allocation;

  const personalBestById = new Map();
  const topIdsById = new Map();
  for (const character of characterResults) {
    const top = character.results?.[0];
    personalBestById.set(character.characterKey, resultValue(top));
    topIdsById.set(character.characterKey, new Set(resultIds(top).filter((id) => id !== null)));
  }

  const assignmentByKey = new Map(allocation.assignments.map((assignment) => [assignment.characterKey, {
    ...assignment,
    ids: [...assignment.ids],
  }]));
  const order = allocation.assignments.map((assignment) => assignment.characterKey);
  const orderIndex = new Map(order.map((key, index) => [key, index]));
  const improvedPairs = [];

  const overlapCount = (a, b) => {
    let count = 0;
    for (const id of topIdsById.get(a) || []) {
      if (topIdsById.get(b)?.has(id)) count += 1;
    }
    return count;
  };
  const ratioOf = (key) => {
    const assignment = assignmentByKey.get(key);
    const best = personalBestById.get(key) || 0;
    return best > 0 ? assignment.value / best : Number(assignment.ratio || 0);
  };
  const pairPriority = (a, b) => {
    const efficiencyGap = Math.max(0, 1 - ratioOf(a)) + Math.max(0, 1 - ratioOf(b));
    return overlapCount(a, b) * 1.5 + efficiencyGap * 2;
  };

  const pairMap = new Map();
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      const a = order[i];
      const b = order[j];
      const priority = pairPriority(a, b);
      if (priority > 0) pairMap.set(`${a}\u0000${b}`, { a, b, priority });
    }
  }

  const lowest = [...order]
    .sort((a, b) => ratioOf(a) - ratioOf(b) || orderIndex.get(a) - orderIndex.get(b))
    .slice(0, Math.min(4, order.length));
  for (const lowKey of lowest) {
    const partners = order
      .filter((key) => key !== lowKey)
      .sort((a, b) => pairPriority(lowKey, b) - pairPriority(lowKey, a))
      .slice(0, pairsPerLowCharacter);
    for (const partner of partners) {
      const [a, b] = orderIndex.get(lowKey) < orderIndex.get(partner) ? [lowKey, partner] : [partner, lowKey];
      const mapKey = `${a}\u0000${b}`;
      if (!pairMap.has(mapKey)) pairMap.set(mapKey, { a, b, priority: pairPriority(a, b) });
    }
  }

  const candidates = [...pairMap.values()]
    .sort((x, y) => y.priority - x.priority || orderIndex.get(x.a) - orderIndex.get(y.a) || orderIndex.get(x.b) - orderIndex.get(y.b))
    .slice(0, maxPairs);

  for (const pair of candidates) {
    const assignmentA = assignmentByKey.get(pair.a);
    const assignmentB = assignmentByKey.get(pair.b);
    const currentScore = scorePair(assignmentA, assignmentB, personalBestById);
    const lowerFirst = ratioOf(pair.a) <= ratioOf(pair.b) ? pair.a : pair.b;
    const second = lowerFirst === pair.a ? pair.b : pair.a;
    const otherIds = new Set();
    for (const job of characterResults) {
      if (job.characterKey === pair.a || job.characterKey === pair.b) continue;
      for (const id of assignmentByKey.get(job.characterKey)?.ids || []) otherIds.add(id);
    }

    const firstRun = await reoptimize(lowerFirst, [...otherIds]);
    if (!firstRun?.ok || !firstRun.results?.length) continue;
    const firstCombo = firstRun.results[0];
    const firstIds = resultIds(firstCombo);
    const usedWithFirst = new Set([...otherIds, ...firstIds]);
    const secondRun = await reoptimize(second, [...usedWithFirst]);
    if (!secondRun?.ok || !secondRun.results?.length) continue;
    const secondCombo = secondRun.results[0];

    const firstBest = personalBestById.get(lowerFirst) || 0;
    const secondBest = personalBestById.get(second) || 0;
    const firstRatio = firstBest > 0 ? firstCombo.value / firstBest : Number(firstCombo.ratio || 0);
    const secondRatio = secondBest > 0 ? secondCombo.value / secondBest : Number(secondCombo.ratio || 0);
    const newScore = firstRatio + secondRatio;
    if (newScore <= currentScore + minGain) continue;

    const firstResult = {
      ...firstCombo,
      characterKey: lowerFirst,
      ids: firstIds,
      combo: {
        flower: firstCombo.flower,
        feather: firstCombo.feather,
        sand: firstCombo.sand,
        goblet: firstCombo.goblet,
        head: firstCombo.head,
        value: Number(firstCombo.value),
        ratio: Number(firstCombo.ratio),
      },
      value: Number(firstCombo.value),
      personalBestRatio: 1,
      personalBestValue: firstBest,
      ratioToPersonalBest: firstRatio,
      valueLossFromPersonalBest: firstBest - Number(firstCombo.value),
      candidateIndex: -1,
      repaired: true,
      pairImproved: true,
    };
    const secondResult = {
      ...secondCombo,
      characterKey: second,
      ids: resultIds(secondCombo),
      combo: {
        flower: secondCombo.flower,
        feather: secondCombo.feather,
        sand: secondCombo.sand,
        goblet: secondCombo.goblet,
        head: secondCombo.head,
        value: Number(secondCombo.value),
        ratio: Number(secondCombo.ratio),
      },
      value: Number(secondCombo.value),
      personalBestRatio: 1,
      personalBestValue: secondBest,
      ratioToPersonalBest: secondRatio,
      valueLossFromPersonalBest: secondBest - Number(secondCombo.value),
      candidateIndex: -1,
      repaired: true,
      pairImproved: true,
    };

    assignmentByKey.set(lowerFirst, firstResult);
    assignmentByKey.set(second, secondResult);
    improvedPairs.push({
      pair: [lowerFirst, second],
      previousScore: currentScore,
      newScore,
      gain: newScore - currentScore,
    });
  }

  const assignments = order.map((key) => assignmentByKey.get(key));
  const check = verifyDisjoint(assignments);
  if (!check.ok) throw new AllocationError('内部错误：局部互换后出现重复圣遗物', check);
  const totalRatio = assignments.reduce((sum, assignment) => {
    const best = personalBestById.get(assignment.characterKey) || 0;
    return sum + (best > 0 ? assignment.value / best : Number(assignment.ratio || 0));
  }, 0);

  return {
    ...allocation,
    objective: `${allocation.objective || 'greedy'}+pairwise`,
    totalRatio,
    averageRatio: totalRatio / assignments.length,
    assignments,
    uniqueArtifactIds: check.uniqueCount,
    requiredArtifactIds: assignments.length * SLOTS.length,
    repairedCharacters: [...new Set([
      ...(allocation.repairedCharacters || []),
      ...assignments.filter((assignment) => assignment.repaired).map((assignment) => assignment.characterKey),
    ].filter(Boolean))],
    pairwiseImprovements: improvedPairs,
  };
}
