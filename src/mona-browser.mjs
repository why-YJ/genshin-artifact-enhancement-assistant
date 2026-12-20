import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function existingPath(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return path.resolve(candidate);
  }
  return null;
}

export function findMonaWebDir(explicitPath = null) {
  const candidates = [
    explicitPath,
    process.env.MONA_WEB_DIR,
    path.join(PROJECT_ROOT, 'vendor', 'mona-web'),
    path.join(PROJECT_ROOT, 'third_party', 'mona-web'),
    path.join(PROJECT_ROOT, 'mona-web'),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(candidate);
    const index = path.join(resolved, 'index.html');
    if (fs.existsSync(index) && fs.readdirSync(resolved).some((name) => name.endsWith('.wasm'))) {
      return resolved;
    }
  }
  return null;
}

export function findEdgeExecutable(explicitPath = null) {
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localAppData = process.env.LOCALAPPDATA;
  const candidates = [
    explicitPath,
    process.env.EDGE_PATH,
    path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    localAppData ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
  ];
  return existingPath(candidates);
}

export function doctorEnvironment(options = {}) {
  const monaWebDir = findMonaWebDir(options.monaWeb);
  const edgePath = findEdgeExecutable(options.edgePath);
  const ggOutputDir = path.resolve(options.ggOutputDir || process.env.GGSCANNER_OUTPUT_DIR || path.join(PROJECT_ROOT, 'data', 'ggscanner-output'));
  const ggDataPath = path.resolve(options.ggData || process.env.GGSCANNER_DATA || path.join(PROJECT_ROOT, 'data', 'genshin_scanner_data.json'));
  return {
    node: process.version,
    projectRoot: PROJECT_ROOT,
    monaWebDir,
    monaWebReady: Boolean(monaWebDir),
    edgePath,
    edgeReady: Boolean(edgePath),
    ggOutputDir,
    ggOutputReady: fs.existsSync(ggOutputDir),
    ggDataPath,
    ggDataReady: fs.existsSync(ggDataPath),
  };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function startStaticServer(rootDir) {
  const root = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400); res.end('bad request'); return;
    }
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(root, relative);
    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    fs.stat(filePath, (statError, stat) => {
      if (statError || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      });
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: typeof address === 'object' && address ? address.port : 0 });
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPageTarget(debugPort, appPort, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((response) => response.json());
      const page = targets.find((entry) => entry.type === 'page' && entry.url.includes(`127.0.0.1:${appPort}`));
      if (page?.webSocketDebuggerUrl) return page;
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error(`等待 Edge 调试页面超时${lastError ? `：${lastError.message}` : ''}`);
}

function connectCdp(webSocketUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketUrl);
    const pending = new Map();
    let sequence = 0;

    socket.onopen = () => resolve({
      send(method, params = {}, timeoutMs = 600000) {
        return new Promise((resolveSend, rejectSend) => {
          const id = ++sequence;
          const timer = setTimeout(() => {
            pending.delete(id);
            rejectSend(new Error(`CDP command timed out: ${method}`));
          }, timeoutMs);
          pending.set(id, {
            resolve: (value) => { clearTimeout(timer); resolveSend(value); },
            reject: (error) => { clearTimeout(timer); rejectSend(error); },
          });
          socket.send(JSON.stringify({ id, method, params }));
        });
      },
      close() { try { socket.close(); } catch {} },
    });

    socket.onmessage = (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message.id) return;
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message || JSON.stringify(message.error)));
      else entry.resolve(message.result);
    };
    socket.onerror = () => reject(new Error('CDP WebSocket connection failed'));
    socket.onclose = () => {
      for (const entry of pending.values()) entry.reject(new Error('CDP connection closed'));
      pending.clear();
    };
  });
}

async function evaluate(cdp, expression, options = {}) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: options.awaitPromise !== false,
    returnByValue: options.returnByValue !== false,
  }, options.timeoutMs || 600000);
  if (result.exceptionDetails) {
    const description = result.exceptionDetails.exception?.description
      || result.exceptionDetails.text
      || 'Unknown JavaScript evaluation error';
    throw new Error(description);
  }
  return result.result?.value;
}

async function waitForMonaApp(cdp, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await evaluate(cdp, `Boolean(window.monaApp && Array.isArray(window.webpackChunkgenshin_artifacts) && document.querySelector('#app')?.children.length)`, {
      awaitPromise: false,
      timeoutMs: 5000,
    });
    if (ready) return;
    await sleep(250);
  }
  throw new Error('等待莫娜占卜铺页面初始化超时（可能无法加载 CDN 脚本）');
}

function closeEdgeTree(edgeProcess) {
  if (!edgeProcess || edgeProcess.exitCode !== null) return;
  try { edgeProcess.kill(); } catch {}
  if (process.platform === 'win32' && edgeProcess.pid) {
    spawnSync('taskkill', ['/PID', String(edgeProcess.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
  }
}

export async function openMonaSession(params) {
  const monaWebDir = findMonaWebDir(params.monaWebDir);
  const edgePath = findEdgeExecutable(params.edgePath);
  if (!monaWebDir) throw new Error('找不到莫娜占卜铺前端目录；请用 --mona-web 指定，或设置 MONA_WEB_DIR');
  if (!edgePath) throw new Error('找不到 Microsoft Edge；请用 --edge 指定，或设置 EDGE_PATH');

  const runtimeDir = path.resolve(params.runtimeDir || path.join(PROJECT_ROOT, 'runtime'));
  const profileDir = path.join(runtimeDir, `edge-profile-${process.pid}-${Date.now()}`);
  const cacheDir = path.join(runtimeDir, 'edge-cache');
  const crashDir = path.join(runtimeDir, 'edge-crash');
  const tempDir = path.join(runtimeDir, 'temp');
  for (const dir of [runtimeDir, profileDir, cacheDir, crashDir, tempDir]) fs.mkdirSync(dir, { recursive: true });

  const { server, port: appPort } = await startStaticServer(monaWebDir);
  const debugPort = await getFreePort();
  let edgeProcess = null;
  let cdp = null;
  let edgeStdErr = '';
  let closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    if (cdp) {
      try { await cdp.send('Browser.close', {}, 3000); } catch {}
      cdp.close();
    }
    if (edgeProcess) {
      await sleep(250);
      closeEdgeTree(edgeProcess);
    }
    server.close();
  };

  try {
    edgeProcess = spawn(edgePath, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      `--disk-cache-dir=${cacheDir}`,
      `--crash-dumps-dir=${crashDir}`,
      '--window-size=1440,1000',
      `http://127.0.0.1:${appPort}/#/artifacts`,
    ], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        TEMP: tempDir,
        TMP: tempDir,
      },
    });
    edgeProcess.stderr?.on('data', (chunk) => {
      edgeStdErr = (edgeStdErr + chunk.toString()).slice(-8000);
    });

    const target = await waitForPageTarget(debugPort, appPort, params.startupTimeoutMs || 30000);
    cdp = await connectCdp(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForMonaApp(cdp, params.startupTimeoutMs || 30000);

    const runtimeSourcePath = path.join(PROJECT_ROOT, 'src', 'page-runtime.js');
    const runtimeSource = fs.readFileSync(runtimeSourcePath, 'utf8');
    await evaluate(cdp, runtimeSource, { awaitPromise: false, returnByValue: false });

    const bridgeInput = {
      artifacts: params.artifacts,
      characters: params.characters,
      weapons: params.weapons,
      options: params.options || {},
      aliases: params.aliases || {},
    };
    await evaluate(cdp, `window.__monaInput = ${JSON.stringify(bridgeInput)}; true`, { awaitPromise: false });
    const initResult = await evaluate(cdp, 'window.__monaBridge.init(window.__monaInput)', {
      timeoutMs: params.initTimeoutMs || 120000,
    });

    const browserInfo = await evaluate(cdp, `JSON.stringify({ title: document.title, href: location.href })`, {
      awaitPromise: false,
      timeoutMs: 5000,
    }).catch(() => null);

    return {
      metadata: {
        monaWebDir,
        monaVersion: initResult.monaVersion,
        artifactCount: initResult.artifactCount,
        browser: browserInfo ? JSON.parse(browserInfo) : null,
      },
      async optimize(job, options = {}) {
        await evaluate(cdp, `window.__monaJob = ${JSON.stringify(job)}; true`, { awaitPromise: false });
        return evaluate(cdp, 'window.__monaBridge.optimize(window.__monaJob)', {
          timeoutMs: options.timeoutMs || params.jobTimeoutMs || 600000,
        });
      },
      close,
    };
  } catch (error) {
    if (edgeStdErr) error.message += `\nEdge stderr tail:\n${edgeStdErr.slice(-1500)}`;
    await close();
    throw error;
  }
}

export async function runMonaOptimization(params) {
  const session = await openMonaSession(params);
  const results = [];
  const errors = [];
  const total = params.jobs.length;
  try {
    for (let index = 0; index < total; index++) {
      const job = params.jobs[index];
      const result = await session.optimize(job, { timeoutMs: params.jobTimeoutMs || 600000 });
      if (result?.ok) results.push(result);
      else errors.push(result || { ok: false, characterKey: job.characterKey, error: 'Unknown optimizer failure' });
      if (typeof params.progress === 'function') {
        params.progress({ index: index + 1, total, job, result });
      }
    }
    if (results.length === 0 && errors.length > 0) {
      throw new Error(`所有角色优化均失败。首个错误：${errors[0].error || 'unknown'}`);
    }
    return { metadata: session.metadata, results, errors };
  } finally {
    await session.close();
  }
}
