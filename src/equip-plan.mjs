const GGSCANNER_CHARACTER_LOCATIONS = Object.freeze({
  TravelerAnemo: 'Traveler',
  TravelerGeo: 'Traveler',
  TravelerElectro: 'Traveler',
  TravelerDendro: 'Traveler',
  TravelerHydro: 'Traveler',
  TravelerCryo: 'Traveler',
  TravelerPyro: 'Traveler',
});

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadoutArtifact(artifact, goodData) {
  const raw = goodData.artifacts[artifact.sourceIndex];
  if (!raw) throw new Error(`找不到圣遗物源数据：id=${artifact.id}, sourceIndex=${artifact.sourceIndex}`);
  return {
    slotKey: artifact.slotKey,
    slotName: artifact.slotName,
    id: artifact.id,
    sourceIndex: artifact.sourceIndex,
    setKey: artifact.setKey,
    setName: artifact.setName,
    mainStat: artifact.mainStat.display,
    substats: artifact.substats.map((substat) => substat.display),
    level: artifact.level,
    rarity: artifact.rarity,
    currentLocationKey: raw.location || '',
    goodArtifact: cloneJson(raw),
  };
}

function buildCharacterLoadout(character, plan, mode, goodData, extra = {}) {
  const equipLocation = GGSCANNER_CHARACTER_LOCATIONS[character.characterKey] || character.characterKey;
  return {
    characterKey: character.characterKey,
    equipLocation,
    name: character.name,
    mode,
    teamId: extra.teamId || 'additional',
    teamName: extra.teamName || '额外角色',
    score: Number(plan.value),
    efficiency: extra.efficiency ?? 1,
    forcedSet: character.forcedSet || null,
    weapon: character.weaponText,
    targetFunction: character.targetFunction,
    artifacts: plan.artifacts.filter(Boolean).map((artifact) => loadoutArtifact(artifact, goodData)),
  };
}

export function buildLoadoutPlan(reportData, goodData) {
  const characters = [];
  for (const team of reportData.teams || []) {
    for (const character of team.characters || []) {
      const plan = character.allocated?.plan || character.personalBest.plan;
      const mode = character.allocated ? 'disjoint' : 'independent';
      characters.push(buildCharacterLoadout(character, plan, mode, goodData, {
        teamId: team.id,
        teamName: team.name,
        efficiency: character.allocated?.ratioToPersonalBest ?? 1,
      }));
    }
  }
  for (const character of reportData.additionalCharacters || []) {
    characters.push(buildCharacterLoadout(character, character.personalBest.plan, 'independent', goodData, {
      teamId: 'additional',
      teamName: '额外角色独立最优',
      efficiency: 1,
    }));
  }

  const loadoutPlan = {
    schemaVersion: 1,
    generatedAt: reportData.meta?.generatedAt || new Date().toISOString(),
    scanFile: reportData.meta?.scanFile || '',
    description: 'disjoint 角色之间圣遗物互不重复；independent 方案可能与已分配方案共用圣遗物。',
    characters,
    warnings: [],
  };

  const disjointCharacters = characters.filter((character) => character.mode === 'disjoint');
  const seenSignatures = new Map();
  for (const character of disjointCharacters) {
    for (const artifact of character.artifacts) {
      const raw = artifact.goodArtifact;
      const signature = JSON.stringify([
        raw.setKey,
        raw.slotKey,
        raw.rarity,
        raw.level,
        raw.mainStatKey,
        raw.substats.map((substat) => [substat.key, Number(substat.value.toFixed(1))]),
      ]);
      if (seenSignatures.has(signature)) {
        loadoutPlan.warnings.push(
          `存在完全相同的圣遗物属性，自动装备可能无法区分：${seenSignatures.get(signature)} 与 ${character.characterKey}（${artifact.setName}/${artifact.slotName}）`,
        );
      } else {
        seenSignatures.set(signature, character.characterKey);
      }
    }
  }

  return loadoutPlan;
}

export function buildGgscannerEquipRequest(loadoutPlan) {
  const equip = [];
  for (const character of loadoutPlan.characters || []) {
    if (character.mode !== 'disjoint') continue;
    for (const artifact of character.artifacts) {
      equip.push({
        artifact: cloneJson(artifact.goodArtifact),
        location: character.equipLocation,
      });
    }
  }
  return { equip };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(fetchImpl, url, options = {}) {
  let response;
  try {
    response = await fetchImpl(url, options);
  } catch (error) {
    throw new Error(`无法连接 GGScanner 本地管理服务（${url}）：${error.message}`);
  }
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch {}
  if (!response.ok) {
    throw new Error(`GGScanner API ${response.status}：${body?.error || text || '请求失败'}`);
  }
  return body;
}

export async function submitEquipRequest(options) {
  const request = options.request;
  if (!request || !Array.isArray(request.equip) || request.equip.length === 0) {
    throw new Error('装备请求为空');
  }
  const host = options.host || '127.0.0.1';
  const port = Number(options.port) || 8765;
  const baseUrl = `http://${host}:${port}`;
  const fetchImpl = options.fetchImpl || fetch;
  const pollMs = Number(options.pollMs) || 1000;
  const timeoutMs = Number(options.timeoutMs) || 1800000;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const headers = {
    'Content-Type': 'application/json',
    Origin: baseUrl,
  };

  const health = await fetchJson(fetchImpl, `${baseUrl}/health`, { headers });
  if (health?.enabled === false) throw new Error('GGScanner 管理器处于暂停状态，请先在 Manager/管理页启用本地服务');
  if (health?.busy) throw new Error('GGScanner 当前正在执行其他任务，请稍后重试');

  const accepted = await fetchJson(fetchImpl, `${baseUrl}/equip`, {
    method: 'POST',
    headers,
    body: JSON.stringify(request),
  });
  if (!accepted?.jobId) throw new Error('GGScanner 未返回装备任务 jobId');

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await fetchJson(fetchImpl, `${baseUrl}/status`, { headers });
    onProgress(status, accepted);
    if (status?.state === 'completed') {
      const result = await fetchJson(fetchImpl, `${baseUrl}/result?jobId=${encodeURIComponent(accepted.jobId)}`, { headers });
      return { jobId: accepted.jobId, accepted, result };
    }
    if (status?.state === 'failed' || status?.state === 'error') {
      throw new Error(`GGScanner 装备任务失败：${status.error || status.message || '未知错误'}`);
    }
    await sleep(pollMs);
  }
  throw new Error('等待 GGScanner 装备任务超时');
}
