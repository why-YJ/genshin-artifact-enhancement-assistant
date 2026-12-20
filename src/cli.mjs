#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CHARACTER_ALIASES,
  WEAPON_ALIASES,
} from './constants.mjs';
import {
  applyScanSupplements,
  assertNoSensitiveKeys,
  findLatestGoodExport,
  readJsonFile,
  summarizeGoodData,
  validateGoodData,
} from './good-data.mjs';
import { convertGoodDataToMona, GoodConversionError } from './good-to-mona.mjs';
import {
  defaultScannerDataPath,
  loadScannerLocalizer,
  localize,
} from './localizer.mjs';
import {
  allocateAdaptiveWithRepair,
  allocateDisjointArtifacts,
  AllocationError,
  improveAllocationPairwise,
} from './allocator.mjs';
import {
  buildGgscannerEquipRequest,
  buildLoadoutPlan,
  submitEquipRequest,
} from './equip-plan.mjs';
import { doctorEnvironment, openMonaSession } from './mona-browser.mjs';
import { buildReport } from './report.mjs';
import { buildOptimizationJobs, loadTeamConfig } from './teams.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadLocalPaths() {
  const filePath = path.join(PROJECT_ROOT, 'config', 'local-paths.json');
  if (!fs.existsSync(filePath)) return {};
  const raw = readJsonFile(filePath);
  assertNoSensitiveKeys(raw);
  const resolved = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    resolved[key] = path.isAbsolute(value) ? path.resolve(value) : path.resolve(PROJECT_ROOT, value);
  }
  return resolved;
}

const LOCAL_PATHS = loadLocalPaths();
const DEFAULT_GG_OUTPUT = process.env.GGSCANNER_OUTPUT_DIR || LOCAL_PATHS.ggOutputDir || path.join(PROJECT_ROOT, 'data', 'ggscanner-output');
const DEFAULT_GG_DATA = process.env.GGSCANNER_DATA || LOCAL_PATHS.ggData || path.join(PROJECT_ROOT, 'data', 'genshin_scanner_data.json');
const DEFAULT_MONA_WEB = process.env.MONA_WEB_DIR || LOCAL_PATHS.monaWebDir || null;
const DEFAULT_EDGE_PATH = process.env.EDGE_PATH || LOCAL_PATHS.edgePath || null;
const USER_TEAM_CONFIG = path.join(PROJECT_ROOT, 'config', 'teams.json');
const EXAMPLE_TEAM_CONFIG = path.join(PROJECT_ROOT, 'config', 'teams.example.json');
const USER_SUPPLEMENTS = path.join(PROJECT_ROOT, 'config', 'scan-supplements.json');

function parseCli(argv) {
  const args = argv.slice(2);
  const command = args[0] && !args[0].startsWith('-') ? args.shift() : 'help';
  const options = {};
  const positional = [];
  const booleanFlags = new Set([
    'help', 'json', 'all', 'allow-skipped', 'allow-partial', 'no-allocate', 'allocate', 'no-extras', 'no-pairwise', 'no-supplements', 'apply', 'debug',
  ]);

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const withoutPrefix = token.slice(2);
    const equalsIndex = withoutPrefix.indexOf('=');
    const key = equalsIndex >= 0 ? withoutPrefix.slice(0, equalsIndex) : withoutPrefix;
    if (equalsIndex >= 0) {
      options[key] = withoutPrefix.slice(equalsIndex + 1);
    } else if (booleanFlags.has(key)) {
      options[key] = true;
    } else {
      if (i + 1 >= args.length) throw new Error(`参数 --${key} 缺少值`);
      options[key] = args[++i];
    }
  }
  return { command, options, positional };
}

function resolvePathOption(value, base = PROJECT_ROOT) {
  if (!value) return null;
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(base, value);
}

function resolveScanPath(options, positional) {
  const explicit = positional[0] || options.scan;
  if (explicit) return path.resolve(explicit);
  const outputDir = path.resolve(options['gg-output'] || DEFAULT_GG_OUTPUT);
  return findLatestGoodExport(outputDir, { allowPartial: Boolean(options['allow-partial']) });
}

function loadValidatedScan(scanPath, options) {
  const raw = readJsonFile(scanPath);
  const validation = validateGoodData(raw, {
    filePath: scanPath,
    allowPartialFile: Boolean(options['allow-partial']),
  });
  if (!validation.ok) {
    const errorText = validation.errors.map((error, index) => `${index + 1}. ${error}`).join('\n');
    throw new Error(`扫描数据校验失败：\n${errorText}`);
  }
  return {
    raw,
    data: validation.data,
    warnings: validation.warnings,
    mtime: fs.statSync(scanPath).mtime.toISOString(),
  };
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function writeJson(filePath, value) {
  assertNoSensitiveKeys(value);
  writeText(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function printHelp() {
  console.log(`原神圣遗物配装助手（GGScanner → 莫娜占卜铺）

命令：
  node src/cli.mjs doctor                 检查本地依赖和目录
  node src/cli.mjs verify-scan [文件]      校验 GOOD v3 扫描结果并统计库存
  node src/cli.mjs optimize [选项]         运行莫娜本地优化并生成无冲突配装报告
  node src/cli.mjs equip [--apply]         检查或提交 GGScanner 精确装备请求

optimize 常用选项：
  --scan <文件>               指定 GOOD 扫描 JSON（默认取 GGScanner 输出目录最新完整文件）
  --characters a,b,c          只优化指定角色（可用 GOOD key 或中文名）
  --all                       优化账号内全部角色
  --no-extras                 不优化 config/teams.json 中的额外角色
  --teams <文件>              指定队伍配置，默认 config/teams.json
  --output <目录>             输出目录，默认 outputs/latest
  --gg-output <目录>          GGScanner 输出目录，默认 data/ggscanner-output 或本地路径配置
  --mona-web <目录>           莫娜占卜铺静态前端目录，默认 vendor/mona-web 或本地路径配置
  --edge <文件>               Edge 可执行文件，默认自动查找
  --gg-data <文件>            GGScanner 中文映射数据，默认自动查找
  --supplements <文件>        角色/武器补充数据，默认 config/scan-supplements.json（如存在）
  --no-supplements            不使用补充数据
  --beam-width <数字>         无冲突分配的束搜索宽度，默认 600
  --max-pairs <数字>          局部两两互换测试的最大角色对数，默认 10
  --no-pairwise               跳过局部两两互换提升
  --apply                     equip 命令：向已启动的 GGScanner 本地管理服务真正提交装备任务
  --request <文件>            equip 命令：指定装备请求，默认 outputs/latest/ggscanner-equip-request.json
  --port <端口>               equip 命令：GGScanner 管理服务端口，默认 8765
  --algorithm <名称>          莫娜算法，默认 AStarV2
  --min-level <数字>          参与计算的最低圣遗物等级，默认 16
  --min-rarity <数字>         参与计算的最低圣遗物星级，默认 1
  --allow-skipped             遇到未映射套装/词条时跳过并继续（默认严格报错）
  --allow-partial             允许读取 partial 扫描文件（不推荐）
  --no-allocate               不做跨角色无冲突分配，只输出各自独立最优
  --json                      doctor / verify-scan 输出 JSON
`);
}

function commandDoctor(options) {
  const info = doctorEnvironment({
    monaWeb: options['mona-web'] || DEFAULT_MONA_WEB,
    edgePath: options.edge || DEFAULT_EDGE_PATH,
    ggOutputDir: options['gg-output'] || DEFAULT_GG_OUTPUT,
    ggData: options['gg-data'] || DEFAULT_GG_DATA,
  });
  if (options.json) {
    console.log(JSON.stringify(info, null, 2));
  } else {
    console.log(`Node: ${info.node}`);
    console.log(`项目目录: ${info.projectRoot}`);
    console.log(`莫娜前端: ${info.monaWebDir || '未找到'}（${info.monaWebReady ? '可用' : '缺失'}）`);
    console.log(`Edge: ${info.edgePath || '未找到'}（${info.edgeReady ? '可用' : '缺失'}）`);
    console.log(`GGScanner 输出: ${info.ggOutputDir}（${info.ggOutputReady ? '存在' : '缺失'}）`);
    console.log(`GGScanner 映射: ${info.ggDataPath}（${info.ggDataReady ? '存在' : '缺失'}）`);
  }
  if (!info.monaWebReady || !info.edgeReady) process.exitCode = 1;
}

function commandVerifyScan(options, positional) {
  const scanPath = resolveScanPath(options, positional);
  const loaded = loadValidatedScan(scanPath, options);
  const summary = summarizeGoodData(loaded.data);
  let conversion = null;
  let conversionError = null;
  try {
    conversion = convertGoodDataToMona(loaded.data, {
      minLevel: 16,
      minRarity: 1,
      allowSkipped: Boolean(options['allow-skipped']),
    });
  } catch (error) {
    conversionError = error;
  }

  const result = {
    ok: !conversionError,
    scanFile: scanPath,
    modifiedAt: loaded.mtime,
    warnings: loaded.warnings,
    summary,
    conversion: conversion ? {
      convertedArtifacts: conversion.allCount,
      eligibleArtifacts: conversion.eligibleCount,
      skippedArtifacts: conversion.skipped.length,
    } : null,
    conversionError: conversionError ? conversionError.message : null,
    conversionDetails: conversionError?.details || null,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`扫描文件: ${scanPath}`);
    console.log(`修改时间: ${loaded.mtime}`);
    console.log(`格式: GOOD v${loaded.data.version}（${loaded.data.source}）`);
    console.log(`角色: ${summary.characters}`);
    console.log(`武器: ${summary.weapons}（${summary.uniqueWeaponKeys} 种）`);
    console.log(`圣遗物: ${summary.artifacts}`);
    console.log(`+16 以上: ${summary.eligibleArtifacts}（五星 ${summary.eligibleFiveStarArtifacts}）`);
    console.log(`套装种类: ${summary.artifactSetCount}`);
    if (conversion) {
      console.log(`莫娜转换: ${conversion.allCount}/${summary.artifacts}，可用于计算 ${conversion.eligibleCount} 件，跳过 ${conversion.skipped.length} 件`);
    } else {
      console.error(`莫娜转换失败: ${conversionError.message}`);
      if (conversionError.details) {
        for (const item of conversionError.details.slice(0, 20)) {
          console.error(`- #${item.id} ${item.setKey}/${item.slotKey}/${item.mainStatKey}: ${item.message}`);
        }
      }
    }
    for (const warning of loaded.warnings) console.warn(`警告: ${warning}`);
  }
  if (conversionError) process.exitCode = 1;
}

function formatDuration(milliseconds) {
  return `${(milliseconds / 1000).toFixed(1)}s`;
}

async function commandOptimize(options) {
  const scanPath = resolveScanPath(options, []);
  const loaded = loadValidatedScan(scanPath, options);
  let goodData = loaded.data;
  const defaultSupplement = fs.existsSync(USER_SUPPLEMENTS) ? USER_SUPPLEMENTS : null;
  const supplementPath = options['no-supplements']
    ? null
    : resolvePathOption(options.supplements || defaultSupplement);
  if (options.supplements && supplementPath && !fs.existsSync(supplementPath)) {
    throw new Error(`找不到补充数据文件：${supplementPath}`);
  }
  let supplementNotes = [];
  if (supplementPath && fs.existsSync(supplementPath)) {
    const supplement = readJsonFile(supplementPath);
    assertNoSensitiveKeys(supplement);
    const applied = applyScanSupplements(goodData, supplement);
    goodData = applied.data;
    supplementNotes = applied.notes;
    for (const note of supplementNotes) console.log(`补充数据：${note}`);
  }
  const summary = summarizeGoodData(goodData);

  const localizerPath = resolvePathOption(options['gg-data'])
    || defaultScannerDataPath(scanPath)
    || (fs.existsSync(DEFAULT_GG_DATA) ? DEFAULT_GG_DATA : null);
  const localizer = loadScannerLocalizer(localizerPath);

  const minLevel = Number.isFinite(Number(options['min-level'])) ? Number(options['min-level']) : 16;
  const minRarity = Number.isFinite(Number(options['min-rarity'])) ? Number(options['min-rarity']) : 1;
  let conversion;
  try {
    conversion = convertGoodDataToMona(goodData, {
      minLevel,
      minRarity,
      allowSkipped: Boolean(options['allow-skipped']),
    });
  } catch (error) {
    if (error instanceof GoodConversionError) {
      const details = (error.details || []).slice(0, 20)
        .map((item) => `- #${item.id} ${item.setKey}/${item.slotKey}/${item.mainStatKey}: ${item.message}`)
        .join('\n');
      throw new Error(`GOOD → 莫娜转换失败：${error.message}${details ? `\n${details}` : ''}`);
    }
    throw error;
  }

  const characters = options.characters
    ? String(options.characters).split(',').map((item) => item.trim()).filter(Boolean)
    : null;
  const defaultTeamConfig = fs.existsSync(USER_TEAM_CONFIG) ? USER_TEAM_CONFIG : EXAMPLE_TEAM_CONFIG;
  const teamConfigPath = resolvePathOption(options.teams || defaultTeamConfig);
  const teamConfig = loadTeamConfig(teamConfigPath);
  const jobSelection = buildOptimizationJobs(goodData, localizer, {
    characters,
    all: Boolean(options.all),
    includeExtras: !options['no-extras'],
    teamConfig,
  });

  if (jobSelection.jobs.length === 0) {
    throw new Error('没有可优化的角色；请检查 --characters、config/teams.json 或 config/teams.example.json');
  }
  for (const warning of jobSelection.warnings) console.warn(`警告: ${warning}`);

  console.log(`扫描数据：角色 ${summary.characters}，武器 ${summary.weapons}，圣遗物 ${summary.artifacts}（+${minLevel} 以上 ${conversion.eligibleCount} 件）`);
  console.log('重要限制：当前优化器适合主 C / 输出向角色；盾辅、奶妈、充能/精通辅助等功能位结果可能不准确，必须人工复核。');
  console.log(`开始优化 ${jobSelection.jobs.length} 名角色（莫娜算法 ${options.algorithm || 'AStarV2'}）...`);

  const session = await openMonaSession({
    monaWebDir: options['mona-web'] || DEFAULT_MONA_WEB,
    edgePath: options.edge || DEFAULT_EDGE_PATH,
    artifacts: conversion.eligibleMona,
    characters: goodData.characters,
    weapons: goodData.weapons,
    jobs: jobSelection.jobs,
    options: {
      algorithm: options.algorithm || 'AStarV2',
      minRecharge: 1,
      minEM: 0,
      minCritRate: 0,
      minCritDamage: 0,
      autoMainStatFilter: true,
    },
    aliases: {
      characters: CHARACTER_ALIASES,
      weapons: WEAPON_ALIASES,
    },
    runtimeDir: path.join(PROJECT_ROOT, 'runtime'),
    jobTimeoutMs: Number(options['job-timeout']) || 600000,
  });
  const monaResults = [];
  const monaErrors = [];
  let allocation = null;

  try {
    const total = jobSelection.jobs.length;
    for (let index = 0; index < total; index++) {
      const job = jobSelection.jobs[index];
      let result = await session.optimize(job, { timeoutMs: Number(options['job-timeout']) || 600000 });
      if (job.constraint?.set4 && (!result?.ok || !result.resultCount)) {
        result = await session.optimize({ ...job, autoMainStatFilter: false }, {
          timeoutMs: Number(options['job-timeout']) || 600000,
        });
      }
      if (result?.ok) monaResults.push(result);
      else monaErrors.push(result || { ok: false, characterKey: job.characterKey, error: '未知错误' });
      const name = localize(localizer, 'characters', job.characterKey);
      if (result?.ok) {
        console.log(`[${index + 1}/${total}] ${name}（${job.teamName}）：完成，${formatDuration(result.elapsedMs)}，${result.resultCount} 套候选`);
      } else {
        console.error(`[${index + 1}/${total}] ${name}（${job.teamName}）：失败，${result?.error || '未知错误'}`);
      }
    }

    const teamResults = monaResults.filter((result) => result.role === 'team' || result.role === 'custom');
    const shouldAllocate = options.allocate
      ? true
      : options['no-allocate']
        ? false
        : teamResults.length > 1;

    if (shouldAllocate && teamResults.length > 0) {
      const beamWidth = Number(options['beam-width']) || 600;
      const jobByCharacter = new Map(jobSelection.jobs.map((job) => [job.characterKey, job]));
      const personalBestValue = new Map(teamResults.map((result) => [result.characterKey, result.results[0]?.value || 0]));
      const repairCache = new Map();
      const reoptimizeForAllocation = async (characterKey, excludedIds) => {
        const sortedExcluded = [...new Set(excludedIds.map((id) => Number(id)))].sort((a, b) => a - b);
        const cacheKey = `${characterKey}|${sortedExcluded.join(',')}`;
        if (repairCache.has(cacheKey)) return repairCache.get(cacheKey);
        const job = jobByCharacter.get(characterKey);
        const name = localize(localizer, 'characters', characterKey);
        const bestBefore = personalBestValue.get(characterKey) || 0;
        console.log(`  ↳ 重算 ${name}（排除 ${sortedExcluded.length} 件已占用圣遗物）...`);
        let repaired = await session.optimize({ ...job, excludedIds: sortedExcluded }, {
          timeoutMs: Number(options['job-timeout']) || 600000,
        });
        if (job.constraint?.set4 && (!repaired?.ok || !repaired.results?.length)) {
          console.log(`    ${name} 在默认主词条筛选下无可用方案，放宽主词条筛选后重算...`);
          repaired = await session.optimize({ ...job, excludedIds: sortedExcluded, autoMainStatFilter: false }, {
            timeoutMs: Number(options['job-timeout']) || 600000,
          });
        }
        if (repaired?.ok && repaired.results?.[0]) {
          const efficiency = bestBefore > 0 ? (repaired.results[0].value / bestBefore) * 100 : 100;
          console.log(`    完成，${formatDuration(repaired.elapsedMs)}，相对个人最优 ${efficiency.toFixed(1)}%`);
        }
        repairCache.set(cacheKey, repaired);
        return repaired;
      };
      try {
        allocation = allocateDisjointArtifacts(teamResults, { beamWidth, candidateLimit: 100 });
      } catch (error) {
        if (!(error instanceof AllocationError)) throw error;
        console.log(`候选池束搜索未找到完整方案（${error.message}）；启用排除已占用圣遗物的自适应分配...`);
        allocation = await allocateAdaptiveWithRepair(teamResults, {
          candidateLimit: 100,
          reoptimize: reoptimizeForAllocation,
        });
      }

      if (!options['no-pairwise'] && allocation.assignments.length > 1) {
        const efficiencyBefore = allocation.averageRatio;
        allocation = await improveAllocationPairwise(allocation, teamResults, {
          reoptimize: reoptimizeForAllocation,
          maxPairs: Number(options['max-pairs']) || 10,
          pairsPerLowCharacter: 2,
        });
        const improvements = allocation.pairwiseImprovements || [];
        if (improvements.length > 0) {
          console.log(`局部两两互换：${improvements.length} 对提升，综合效率 ${(efficiencyBefore * 100).toFixed(1)}% → ${(allocation.averageRatio * 100).toFixed(1)}%`);
        }
      }
    }
  } finally {
    await session.close();
  }

  if (monaResults.length === 0 && monaErrors.length > 0) {
    throw new Error(`所有角色优化均失败。首个错误：${monaErrors[0].error || 'unknown'}`);
  }
  const monaRun = {
    metadata: session.metadata,
    results: monaResults,
    errors: monaErrors,
  };

  const generatedAt = new Date().toISOString();
  const { reportData, markdown } = buildReport({
    scanPath,
    scanMtime: loaded.mtime,
    goodData,
    summary,
    conversion,
    localizer,
    monaRun,
    optimizerJobs: jobSelection.jobs,
    teamConfig,
    allocation,
    generatedAt,
    supplementNotes,
    options: {
      characters,
      all: Boolean(options.all),
      algorithm: options.algorithm || 'AStarV2',
      minLevel,
      minRarity,
    },
  });

  const loadoutPlan = buildLoadoutPlan(reportData, goodData);
  const equipRequest = buildGgscannerEquipRequest(loadoutPlan);

  const outputDir = path.resolve(options.output || path.join(PROJECT_ROOT, 'outputs', 'latest'));
  const reportMdPath = path.join(outputDir, 'report.md');
  const reportJsonPath = path.join(outputDir, 'report.json');
  const monaImportPath = path.join(outputDir, 'mona-import.json');
  const goodSanitizedPath = path.join(outputDir, 'good-sanitized.json');
  const loadoutsPath = path.join(outputDir, 'loadouts.json');
  const equipRequestPath = path.join(outputDir, 'ggscanner-equip-request.json');
  writeText(reportMdPath, markdown);
  writeJson(reportJsonPath, reportData);
  writeJson(monaImportPath, conversion.manualImport);
  writeJson(goodSanitizedPath, goodData);
  writeJson(loadoutsPath, loadoutPlan);
  writeJson(equipRequestPath, equipRequest);

  console.log('');
  console.log(`完成：成功 ${monaRun.results.length}/${jobSelection.jobs.length} 名角色`);
  if (allocation) {
    console.log(`无冲突分配：${allocation.uniqueArtifactIds}/${allocation.requiredArtifactIds} 件唯一，综合效率 ${(allocation.averageRatio * 100).toFixed(1)}%`);
    if (allocation.repairedCharacters?.length > 0) {
      console.log(`其中 ${allocation.repairedCharacters.length} 名角色在剩余仓库中重新优化。`);
    }
  }
  if (monaRun.errors.length > 0) {
    console.log(`有 ${monaRun.errors.length} 名角色失败，详情已写入报告。`);
  }
  console.log(`Markdown 报告：${reportMdPath}`);
  console.log(`JSON 报告：${reportJsonPath}`);
  console.log(`莫娜导入文件：${monaImportPath}`);
  console.log(`清洗后的扫描数据：${goodSanitizedPath}`);
  console.log(`精确方案文件：${loadoutsPath}`);
  console.log(`GGScanner 装备请求：${equipRequestPath}（${equipRequest.equip.length} 件）`);
  for (const warning of loadoutPlan.warnings) console.warn(`警告: ${warning}`);
  if (monaRun.errors.length > 0) process.exitCode = 2;
}

async function commandEquip(options) {
  const requestPath = resolvePathOption(options.request || 'outputs/latest/ggscanner-equip-request.json');
  if (!fs.existsSync(requestPath)) {
    throw new Error(`找不到装备请求文件：${requestPath}；请先运行 node src/cli.mjs optimize`);
  }
  const request = readJsonFile(requestPath);
  if (!Array.isArray(request.equip) || request.equip.length === 0) {
    throw new Error('装备请求文件为空');
  }
  const locations = new Set(request.equip.map((item) => item.location));
  console.log(`装备请求：${requestPath}`);
  console.log(`目标角色：${locations.size}，装备指令：${request.equip.length}`);
  if (!options.apply) {
    console.log('当前仅检查请求文件，未修改游戏内装备。');
    console.log('实际装备步骤：');
    console.log('1. 打开 GGScanner 的 Manager/管理页并启动本地服务（默认端口 8765）；');
    console.log('2. 保持原神窗口可操作，不要有其他弹窗；');
    console.log('3. 执行 node src/cli.mjs equip --apply。');
    return;
  }

  const result = await submitEquipRequest({
    request,
    port: Number(options.port) || 8765,
    pollMs: Number(options['poll-ms']) || 1000,
    timeoutMs: Number(options.timeout) || 1800000,
    onProgress(status) {
      if (status?.state === 'running' && status.progress) {
        const progress = status.progress;
        console.log(`[装备进度] ${progress.completed}/${progress.total} ${progress.currentId || ''} ${progress.phase || ''}`.trim());
      }
    },
  });
  const summary = result.result?.summary || {};
  console.log(`完成：成功 ${summary.success || 0}，已正确 ${summary.already_correct || 0}，未找到 ${summary.not_found || 0}，错误 ${summary.errors || 0}，中止 ${summary.aborted || 0}`);
  const failed = (result.result?.results || []).filter((item) => !['success', 'already_correct'].includes(item.status));
  for (const item of failed.slice(0, 20)) {
    console.log(`- ${item.id}: ${item.status}${item.message ? ` — ${item.message}` : ''}`);
  }
  if ((summary.not_found || 0) + (summary.errors || 0) + (summary.aborted || 0) > 0) process.exitCode = 2;
}

async function main() {
  const { command, options, positional } = parseCli(process.argv);
  if (options.help || command === 'help') {
    printHelp();
    return;
  }
  if (command === 'doctor') return commandDoctor(options);
  if (command === 'verify-scan' || command === 'verify') return commandVerifyScan(options, positional);
  if (command === 'optimize') return commandOptimize(options);
  if (command === 'equip') return commandEquip(options);
  throw new Error(`未知命令：${command}`);
}

main().catch((error) => {
  console.error(error?.message || String(error));
  if (process.argv.includes('--debug') && error?.stack) console.error(error.stack);
  process.exitCode = 1;
});
