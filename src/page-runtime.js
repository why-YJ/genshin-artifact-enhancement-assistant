// Runtime bridge for a separately installed Mona web frontend. No Mona
// frontend or WASM source is bundled in this repository; see THIRD_PARTY_NOTICES.md.
(() => {
  const PAGE_SLOTS = ['flower', 'feather', 'sand', 'goblet', 'head'];
  let runtime = null;

  function getWebpackRequire() {
    if (window.__wr) return window.__wr;
    if (!Array.isArray(window.webpackChunkgenshin_artifacts)) {
      throw new Error('Mona webpack runtime is not available');
    }
    let captured = null;
    window.webpackChunkgenshin_artifacts.push([[Date.now()], {}, (req) => { captured = req; }]);
    if (!captured) throw new Error('Failed to capture Mona webpack require');
    window.__wr = captured;
    return captured;
  }

  function moduleSource(wr, id) {
    try { return String(wr.m[id] || ''); } catch { return ''; }
  }

  function inspectExports(value) {
    const values = [];
    if (!value || (typeof value !== 'object' && typeof value !== 'function')) return values;
    values.push(value);
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') values.push(child);
    }
    return values;
  }

  function findCharacterData(wr) {
    for (const id of Object.keys(wr.m)) {
      const source = moduleSource(wr, id);
      if (!source.includes('Sandrone') || !source.includes('Anastasya') || !source.includes('Amber_splash')) continue;
      let exports;
      try { exports = wr(id); } catch { continue; }
      for (const candidate of inspectExports(exports)) {
        if (candidate?.Sandrone && candidate?.Anastasya && candidate?.Amber && candidate.Amber.weapon && candidate.Amber.element) {
          return candidate;
        }
      }
    }
    throw new Error('Unable to locate Mona character data module');
  }

  function findWeaponData(wr) {
    for (const id of Object.keys(wr.m)) {
      const source = moduleSource(wr, id);
      if (!source.includes('MistsplitterReforged') || !source.includes('Silverdawn')) continue;
      let exports;
      try { exports = wr(id); } catch { continue; }
      for (const candidate of inspectExports(exports)) {
        if (candidate?.MistsplitterReforged && candidate?.Silverdawn && candidate.MistsplitterReforged.type && candidate.MistsplitterReforged.star) {
          return candidate;
        }
      }
    }
    throw new Error('Unable to locate Mona weapon data module');
  }

  function findTargetFunctionData(wr) {
    for (const id of Object.keys(wr.m)) {
      const source = moduleSource(wr, id);
      if (!source.includes('AmberDefault') || !source.includes('SandroneDefault')) continue;
      let exports;
      try { exports = wr(id); } catch { continue; }
      let data = null;
      let byCharacter = null;
      for (const candidate of inspectExports(exports)) {
        if (candidate?.AmberDefault && candidate?.SandroneDefault) data = candidate;
        if (candidate?.common && Array.isArray(candidate.common) && candidate.common[0]?.name) byCharacter = candidate;
      }
      if (data && byCharacter) return { data, byCharacter };
    }
    throw new Error('Unable to locate Mona target-function module');
  }

  function findArtifactData(wr) {
    for (const id of Object.keys(wr.m)) {
      const source = moduleSource(wr, id);
      if (!source.includes('DisenchantmentInDeepShadow') || !source.includes('EmblemOfSeveredFate')) continue;
      let exports;
      try { exports = wr(id); } catch { continue; }
      for (const candidate of inspectExports(exports)) {
        if (candidate?.emblemOfSeveredFate?.flower && candidate?.DisenchantmentInDeepShadow?.flower && candidate?.heartOfTheFurnace) {
          return candidate;
        }
      }
    }
    throw new Error('Unable to locate Mona artifact-set data module');
  }

  function findArtifactConverter(wr) {
    const sample = {
      id: 1,
      setName: 'EmblemOfSeveredFate',
      position: 'flower',
      mainTag: { name: 'lifeStatic', value: 4780 },
      normalTags: [{ name: 'critical', value: 0.1 }],
      level: 20,
      star: 5,
    };
    for (const id of Object.keys(wr.m)) {
      const source = moduleSource(wr, id);
      if (!source.includes('HPFixed') || !source.includes('Goblet')) continue;
      let exports;
      try { exports = wr(id); } catch { continue; }
      for (const fn of Object.values(exports || {})) {
        if (typeof fn !== 'function') continue;
        try {
          const converted = fn(sample);
          if (converted && converted.set_name && converted.slot && converted.main_stat && Array.isArray(converted.sub_stats)) {
            return fn;
          }
        } catch {}
      }
    }
    throw new Error('Unable to locate Mona artifact converter module');
  }

  async function findWasmModule(wr) {
    for (const id of Object.keys(wr.m)) {
      const source = moduleSource(wr, id);
      if (!source.includes('OptimizeSingleWasm') || !source.includes('TeamOptimizationWasm')) continue;
      try {
        const exports = await wr(id);
        if (exports?.OptimizeSingleWasm?.optimize) return exports;
      } catch {}
    }
    throw new Error('Unable to load Mona optimizer WASM module');
  }

  function buildConfig(definition) {
    if (!Array.isArray(definition) || definition.length === 0) return 'NoConfig';
    const result = {};
    for (const item of definition) result[item.name] = item.default;
    return result;
  }

  function wrapConfig(name, definition) {
    const inner = buildConfig(definition);
    return inner === 'NoConfig' ? 'NoConfig' : { [name]: inner };
  }

  function mappedKey(rawKey, aliases) {
    return aliases?.[rawKey] || rawKey;
  }

  function chooseWeapon(characterKey, characterMeta, input) {
    const mapKey = (key) => mappedKey(key, input.aliases?.weapons || {});
    if (input.overrideWeapon) {
      const records = input.weapons.filter((weapon) => weapon.key === input.overrideWeapon);
      const record = records.sort((a, b) => b.level - a.level || b.refinement - a.refinement)[0];
      if (!record) throw new Error(`账号中没有武器：${input.overrideWeapon}`);
      const key = mapKey(record.key);
      if (!runtime.weaponData[key]) throw new Error(`莫娜数据不支持武器：${record.key}`);
      return { source: 'manual', record, mappedKey: key, equippedKey: null, warning: '' };
    }

    const equipped = input.weapons.find((weapon) => weapon.location === characterKey);
    if (equipped) {
      const key = mapKey(equipped.key);
      if (runtime.weaponData[key]) {
        return { source: 'equipped', record: equipped, mappedKey: key, equippedKey: equipped.key, warning: '' };
      }
    }

    const candidates = input.weapons
      .map((record) => ({
        record,
        mappedKey: mapKey(record.key),
        meta: runtime.weaponData[mapKey(record.key)],
      }))
      .filter((entry) => entry.meta && entry.meta.type === characterMeta.weapon)
      .sort((a, b) => (b.meta.star - a.meta.star) || (b.record.level - a.record.level) || (b.record.refinement - a.record.refinement));

    const seen = new Set();
    for (const candidate of candidates) {
      if (seen.has(candidate.mappedKey)) continue;
      seen.add(candidate.mappedKey);
      const warning = equipped
        ? `莫娜数据不支持当前装备武器 ${equipped.key}，计算时改用同类型已拥有武器 ${candidate.record.key}`
        : `角色未装备武器，计算时采用同类型已拥有武器 ${candidate.record.key}`;
      return {
        source: 'fallback',
        record: candidate.record,
        mappedKey: candidate.mappedKey,
        equippedKey: equipped?.key || null,
        warning,
      };
    }
    throw new Error(`找不到可用于 ${characterKey} 的已拥有${characterMeta.weapon}武器`);
  }

  function inferAscend(level, ascension) {
    const requiredByLevel = new Map([[20, 1], [40, 2], [50, 3], [60, 4], [70, 5], [80, 6]]);
    const numericLevel = Number(level);
    const numericAscension = Number(ascension || 0);
    if (requiredByLevel.has(numericLevel)) return numericAscension >= requiredByLevel.get(numericLevel);
    if (numericLevel >= 90) return numericAscension >= 6;
    return true;
  }

  async function init(input) {
    const wr = getWebpackRequire();
    const characterData = findCharacterData(wr);
    const weaponData = findWeaponData(wr);
    const targetFunction = findTargetFunctionData(wr);
    const artifactData = findArtifactData(wr);
    const convertArtifact = findArtifactConverter(wr);
    const wasm = await findWasmModule(wr);

    const invalidArtifacts = input.artifacts.filter((artifact) => !artifactData[artifact.setName]);
    if (invalidArtifacts.length > 0) {
      const names = [...new Set(invalidArtifacts.map((artifact) => artifact.setName))].join(', ');
      throw new Error(`Mona artifact data is missing sets: ${names}`);
    }
    const wasmArtifacts = input.artifacts.map((artifact) => convertArtifact(artifact));
    if (wasmArtifacts.length !== input.artifacts.length) {
      throw new Error('Artifact conversion count mismatch');
    }

    const footerText = document.body?.innerText || '';
    const versionMatch = footerText.match(/#([0-9a-f]{7,40})/i);
    runtime = {
      wr,
      characterData,
      weaponData,
      targetFunctionData: targetFunction.data,
      targetFunctionByCharacter: targetFunction.byCharacter,
      artifactData,
      wasm,
      wasmArtifacts,
      input,
      version: versionMatch ? `#${versionMatch[1]}` : 'unknown',
    };

    return {
      ok: true,
      monaVersion: runtime.version,
      artifactCount: wasmArtifacts.length,
      characterDataCount: Object.keys(characterData).length,
      weaponDataCount: Object.keys(weaponData).length,
      targetFunctionCount: Object.keys(targetFunction.data).length,
      artifactSetCount: Object.keys(artifactData).length,
    };
  }

  async function optimize(job) {
    if (!runtime) throw new Error('Mona runtime has not been initialized');
    const started = performance.now();
    try {
      const input = runtime.input;
      const rawCharacter = input.characters.find((character) => character.key === job.characterKey);
      if (!rawCharacter) throw new Error(`Character not found in GOOD data: ${job.characterKey}`);

      const characterName = mappedKey(rawCharacter.key, input.aliases?.characters || {});
      const characterMeta = runtime.characterData[characterName];
      if (!characterMeta) throw new Error(`Mona character data does not support: ${rawCharacter.key}`);

      const weaponChoice = chooseWeapon(rawCharacter.key, characterMeta, input);
      const weaponMeta = runtime.weaponData[weaponChoice.mappedKey];
      const characterInterface = {
        name: characterName,
        level: rawCharacter.level,
        ascend: inferAscend(rawCharacter.level, rawCharacter.ascension),
        constellation: rawCharacter.constellation || 0,
        skill1: Math.max(0, (rawCharacter.talent?.auto || 1) - 1),
        skill2: Math.max(0, (rawCharacter.talent?.skill || 1) - 1),
        skill3: Math.max(0, (rawCharacter.talent?.burst || 1) - 1),
        params: wrapConfig(characterName, characterMeta.config),
      };
      const weaponInterface = {
        name: weaponChoice.mappedKey,
        level: weaponChoice.record.level,
        ascend: inferAscend(weaponChoice.record.level, weaponChoice.record.ascension),
        refine: weaponChoice.record.refinement || 1,
        params: wrapConfig(weaponChoice.mappedKey, weaponMeta.configs),
      };

      let targetFunctionMeta = null;
      if (job.targetFunction) {
        targetFunctionMeta = runtime.targetFunctionData[job.targetFunction];
        if (!targetFunctionMeta) throw new Error(`Unknown target function: ${job.targetFunction}`);
      } else {
        const list = runtime.targetFunctionByCharacter[characterName] || runtime.targetFunctionByCharacter.common;
        targetFunctionMeta = list?.[0];
      }
      if (!targetFunctionMeta) throw new Error(`No target function available for ${characterName}`);

      const targetFunctionInterface = {
        name: targetFunctionMeta.name,
        params: wrapConfig(targetFunctionMeta.name, targetFunctionMeta.config),
        use_dsl: false,
        dsl_source: '',
      };

      let setMode = 'Any';
      let resolvedSet4 = null;
      const requestedSet4 = job.constraint?.set4MonaKey || job.constraint?.set4;
      if (requestedSet4) {
        let monaKey = requestedSet4;
        let meta = runtime.artifactData[monaKey];
        if (!meta) {
          for (const [key, value] of Object.entries(runtime.artifactData)) {
            if (value.name2 === requestedSet4) {
              monaKey = key;
              meta = value;
              break;
            }
          }
        }
        if (!meta) throw new Error(`Unknown artifact set constraint: ${requestedSet4}`);
        const wasmSetName = meta.name2 || requestedSet4;
        setMode = { Set4: wasmSetName };
        resolvedSet4 = {
          rawKey: job.constraint?.set4 || monaKey,
          monaKey,
          wasmName: wasmSetName,
          label: job.constraint?.set4Label || '',
          pieces: 4,
        };
      }

      const options = input.options || {};
      const autoMainStatFilter = job.autoMainStatFilter !== undefined
        ? Boolean(job.autoMainStatFilter)
        : options.autoMainStatFilter !== false;
      const optimizeConfig = {
        character: characterInterface,
        weapon: weaponInterface,
        target_function: targetFunctionInterface,
        constraint: {
          set_mode: setMode,
          hp_min: null,
          atk_min: null,
          def_min: null,
          recharge_min: options.minRecharge ?? 1,
          em_min: options.minEM ?? 0,
          crit_min: options.minCritRate ?? 0,
          crit_dmg_min: options.minCritDamage ?? 0,
        },
        buffs: [],
        artifact_config: null,
        algorithm: options.algorithm || 'AStarV2',
        filter: { auto_by_target_function: autoMainStatFilter },
        worker_id: 0,
        worker_count: 1,
      };

      const excludedIds = new Set((job.excludedIds || []).map((id) => Number(id)));
      const candidateArtifacts = excludedIds.size > 0
        ? runtime.wasmArtifacts.filter((artifact) => !excludedIds.has(Number(artifact.id)))
        : runtime.wasmArtifacts;
      const normalizeId = (value) => (value === null || value === undefined ? null : Number(value));
      const normalizeResults = (rawResults) => rawResults.map((item) => ({
        flower: normalizeId(item.flower),
        feather: normalizeId(item.feather),
        sand: normalizeId(item.sand),
        goblet: normalizeId(item.goblet),
        head: normalizeId(item.head),
        value: Number(item.value),
        ratio: Number(item.ratio),
      }));
      let algorithmUsed = optimizeConfig.algorithm;
      let results = normalizeResults(runtime.wasm.OptimizeSingleWasm.optimize(optimizeConfig, candidateArtifacts));
      // AStarV2 can prune heavily under strict Set4 constraints and return only one candidate.
      // Fall back to AStar when that happens so the global allocator still receives alternatives.
      if (job.constraint?.set4 && results.length < 10 && optimizeConfig.algorithm === 'AStarV2') {
        const fallbackConfig = { ...optimizeConfig, algorithm: 'AStar' };
        const fallbackResults = normalizeResults(runtime.wasm.OptimizeSingleWasm.optimize(fallbackConfig, candidateArtifacts));
        if (fallbackResults.length > results.length) {
          results = fallbackResults;
          algorithmUsed = 'AStar';
        }
      }

      return {
        ok: true,
        characterKey: rawCharacter.key,
        role: job.role || 'custom',
        teamId: job.teamId || 'custom',
        teamName: job.teamName || '自定义角色',
        elapsedMs: Math.round(performance.now() - started),
        character: characterInterface,
        weapon: {
          interface: weaponInterface,
          source: weaponChoice.source,
          rawKey: weaponChoice.record.key,
          mappedKey: weaponChoice.mappedKey,
          equippedKey: weaponChoice.equippedKey,
          warning: weaponChoice.warning,
        },
        targetFunction: targetFunctionInterface,
        constraint: resolvedSet4 ? { set4: resolvedSet4 } : null,
        algorithm: algorithmUsed,
        autoMainStatFilter,
        consideredArtifactCount: candidateArtifacts.length,
        excludedArtifactCount: runtime.wasmArtifacts.length - candidateArtifacts.length,
        resultCount: results.length,
        results,
      };
    } catch (error) {
      return {
        ok: false,
        characterKey: job.characterKey,
        role: job.role || 'custom',
        teamId: job.teamId || 'custom',
        teamName: job.teamName || '自定义角色',
        elapsedMs: Math.round(performance.now() - started),
        error: error?.message || String(error),
        stack: error?.stack || '',
      };
    }
  }

  window.__monaBridge = { init, optimize, slots: PAGE_SLOTS };
})();
