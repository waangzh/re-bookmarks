process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const sharp = require('sharp');

const root = path.resolve(__dirname, '../..');

const currentPageFixture = {
  title: 'Vite 中文文档',
  url: 'https://vite.dev/guide/',
  category: '开发文档',
  reason: '提供前端构建工具与开发服务器配置指南',
  keywords: ['前端构建', 'Vite 文档', '开发服务器'],
  confidence: 0.92,
  badge: ['V', '#646cff', '#ffd62e'],
};

const bookmarks = [
  ['React', 'https://react.dev/', '开发文档', '用于构建用户界面的 React 官方文档', ['前端开发', 'React 文档', '组件开发'], ['R', '#087ea4', '#58c4dc']],
  ['MDN Web Docs', 'https://developer.mozilla.org/zh-CN/', '开发文档', '提供 HTML、CSS 与 JavaScript 的开发参考', ['Web 文档', '前端开发', 'JavaScript'], ['M', '#1d4ed8', '#60a5fa']],
  ['TypeScript', 'https://www.typescriptlang.org/docs/', '开发文档', '提供 TypeScript 类型系统与语言使用指南', ['类型系统', '开发文档', 'TypeScript'], ['TS', '#3178c6', '#93c5fd']],
  ['Figma', 'https://www.figma.com/', '设计灵感', '用于界面设计、原型制作与团队协作', ['界面设计', '交互原型', '设计工具'], ['F', '#f24e1e', '#ff9f80']],
  ['Dribbble', 'https://dribbble.com/', '设计灵感', '汇集设计作品，可用于创作参考和寻找灵感', ['设计灵感', '作品展示', '界面参考'], ['D', '#ea4c89', '#fbcfe8']],
  ['Unsplash', 'https://unsplash.com/', '设计灵感', '提供摄影图片素材，可用于设计与创作参考', ['图片素材', '摄影图片', '设计素材'], ['U', '#111827', '#94a3b8']],
  ['Squoosh', 'https://squoosh.app/', '实用工具', '在浏览器中压缩图片并转换图像格式', ['图片压缩', '图像优化', 'WebP 转换'], ['S', '#db2777', '#f9a8d4']],
  ['TinyPNG', 'https://tinypng.com/', '实用工具', '在线压缩 PNG 与 JPEG，减少图片体积', ['图片压缩', 'PNG 压缩', '图像优化'], ['T', '#16a34a', '#86efac']],
  ['Excalidraw', 'https://excalidraw.com/', '实用工具', '绘制手绘风格流程图、草图和架构示意图', ['在线白板', '流程图', '架构图'], ['E', '#6965db', '#c4b5fd']],
];

function xmlEscape(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function getAllSiteRecords() {
  return [
    currentPageFixture,
    ...bookmarks.map(([title, url, category, reason, keywords, badge]) => ({
      title,
      url,
      category,
      reason,
      keywords,
      confidence: 0.88,
      badge,
    })),
  ];
}

async function renderBadgePng([letter, bgHex, accentHex]) {
  const fontSize = letter.length > 1 ? 14 : 18;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgHex}"/>
        <stop offset="100%" stop-color="${accentHex}"/>
      </linearGradient>
    </defs>
    <rect width="32" height="32" rx="8" fill="${bgHex}"/>
    <rect x="0" y="0" width="32" height="32" rx="8" fill="url(#g)" fill-opacity="0.28"/>
    <circle cx="25" cy="7" r="2.6" fill="${accentHex}" fill-opacity="0.9"/>
    <text x="16" y="21.5" text-anchor="middle" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="${fontSize}" font-weight="800" fill="#ffffff">${xmlEscape(letter)}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function buildSiteFixtures() {
  const records = getAllSiteRecords();
  const byHost = new Map();
  const htmlByHost = {};

  for (const item of records) {
    const host = new URL(item.url).hostname;
    const pngBuffer = await renderBadgePng(item.badge);
    const faviconDataUri = `data:image/png;base64,${pngBuffer.toString('base64')}`;
    const safeReason = xmlEscape(item.reason);
    const safeName = xmlEscape(item.title);
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${safeName}</title><meta name="description" content="${safeReason}"><meta property="og:title" content="${safeName}"><meta property="og:description" content="${safeReason}"><link rel="icon" type="image/png" href="${faviconDataUri}"></head><body><h1>${safeName}</h1><p>${safeReason}</p></body></html>`;
    byHost.set(host, { item, pngBuffer, html });
    htmlByHost[host] = html;
  }

  return { records, byHost, htmlByHost };
}

function loadPlaywright() {
  if (process.env.REMARKS_PLAYWRIGHT_MODULE) return require(process.env.REMARKS_PLAYWRIGHT_MODULE);
  const searchPaths = [root, ...(process.env.PATH || '').split(path.delimiter)
    .filter((entry) => /node_modules[\\/]\.bin[\\/]?$/.test(entry))
    .map((entry) => path.resolve(entry, '..'))];
  return require(require.resolve('playwright', { paths: searchPaths }));
}

async function createDemoServer() {
  const workDir = path.join(root, 'output/playwright');
  await fs.mkdir(workDir, { recursive: true });
  const fixtures = await buildSiteFixtures();
  const requests = [];

  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url && req.url.endsWith('/models')) {
      res.end(JSON.stringify({ data: [{ id: 'openai-compatible', owned_by: 'local-fixture' }] }));
      return;
    }
    try {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text);
      const userMessage = body.messages.findLast((message) => message.role === 'user');
      const content = userMessage?.content || '';
      const input = JSON.parse(content.slice(content.indexOf('\n') + 1));
      if (!Array.isArray(input) || input.some((item) => !item.id || !item.sanitizedUrl)) {
        throw new Error('Unexpected fixture request');
      }
      requests.push({ count: input.length, ids: input.map((item) => item.id) });
      const results = input.map((item) => {
        const hostname = new URL(item.sanitizedUrl).hostname;
        const entry = fixtures.byHost.get(hostname)?.item;
        if (!entry) throw new Error(`No fixture for demo bookmark: ${hostname}`);
        return {
          id: item.id,
          decision: entry.category === '开发文档' ? 'existing_folder' : 'new_folder',
          categoryPath: [entry.category],
          confidence: entry.confidence || 0.88,
          reason: entry.reason,
          keywords: entry.keywords,
        };
      });
      const delayMs = input.length <= 1 ? 650 : 1400;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      const promptTokens = input.length * 92;
      const completionTokens = input.length * 34;
      res.end(JSON.stringify({
        id: 'chatcmpl-demo-fixture',
        object: 'chat.completion',
        model: 'openai-compatible',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: JSON.stringify({ results }) },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
          prompt_tokens_details: {
            cached_tokens: input.length > 1 ? 240 : 0,
          },
        },
      }));
    } catch (error) {
      console.error('Fixture request failed:', error.message);
      res.writeHead(400);
      res.end(JSON.stringify({ error: { message: error.message } }));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
  const profile = await fs.mkdtemp(path.join(workDir, 'profile-'));

  return {
    endpoint,
    profile,
    requests,
    fixtures,
    workDir,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function installServiceWorkerFetchInterceptor(htmlMap) {
  if (globalThis.__remarksDemoFetchInstalled) return;
  globalThis.__remarksDemoFetchInstalled = true;
  const origFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    try {
      const rawUrl = typeof input === 'string' ? input : input?.url;
      if (rawUrl && /^https:\/\//i.test(rawUrl)) {
        const hostname = new URL(rawUrl).hostname;
        if (Object.hasOwn(htmlMap, hostname)) {
          return new Response(htmlMap[hostname], {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
      }
    } catch {
      // Fall through to original fetch if URL parsing fails.
    }
    return origFetch(input, init);
  };
}

async function installTabsQueryAndOverlay(page) {
  await page.evaluate(() => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.query && !chrome.tabs.__remarksDemoPatched) {
      const origQuery = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.__remarksDemoPatched = true;
      chrome.tabs.query = (queryInfo, callback) => {
        const normalizeResult = (tabs) => {
          const webTabs = (tabs || []).filter((tab) => tab.url && /^https?:\/\//i.test(tab.url));
          if (webTabs.length > 0) return [webTabs[webTabs.length - 1]];
          return tabs || [];
        };
        if (queryInfo && queryInfo.active && queryInfo.currentWindow) {
          const promise = new Promise((resolve) => {
            origQuery({ url: ['http://*/*', 'https://*/*'] }, (tabs) => {
              const picked = normalizeResult(tabs);
              if (typeof callback === 'function') callback(picked);
              resolve(picked);
            });
          });
          return typeof callback === 'function' ? undefined : promise;
        }
        return origQuery(queryInfo, callback);
      };
    }

    if (!document.getElementById('remarks-demo-pointer')) {
      const pointer = document.createElement('div');
      pointer.id = 'remarks-demo-pointer';
      pointer.style.cssText = 'position:fixed;left:0;top:0;width:25px;height:30px;pointer-events:none;z-index:2147483647;transform:translate(24px,24px);filter:drop-shadow(0 2px 3px #18396a55)';
      pointer.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 30"><path d="M3 2L3 24L9 18L14 28L18 26L13 16L22 15Z" fill="#2349a9" stroke="white" stroke-width="2" stroke-linejoin="round"/></svg>';
      document.documentElement.append(pointer);
    }

    if (!document.getElementById('remarks-demo-sync')) {
      const sync = document.createElement('div');
      sync.id = 'remarks-demo-sync';
      sync.style.cssText = 'display:none;position:fixed;left:0;top:0;width:14px;height:14px;pointer-events:none;z-index:2147483647';
      document.documentElement.append(sync);
    }

    if (!window.__remarksDemoOverlayBound) {
      window.__remarksDemoOverlayBound = true;
      window.addEventListener('mousemove', (event) => {
        const pointer = document.getElementById('remarks-demo-pointer');
        if (pointer) pointer.style.transform = `translate(${event.clientX}px,${event.clientY}px)`;
      });
      window.addEventListener('mousedown', (event) => {
        const ring = document.createElement('div');
        ring.style.cssText = `position:fixed;left:${event.clientX - 16}px;top:${event.clientY - 16}px;width:32px;height:32px;border:2px solid #527cf4;border-radius:50%;background:#527cf422;pointer-events:none;z-index:2147483646`;
        document.documentElement.append(ring);
        const animation = ring.animate(
          [{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(1.7)', opacity: 0 }],
          { duration: 650 }
        );
        animation.onfinish = () => ring.remove();
      });
    }
  });
}

async function launchStageContext({
  profile,
  endpoint,
  fixtures,
  workDir,
  viewport,
  targetPagePath,
  seedBookmarks = false,
  warmFavicons = false,
  headless = true,
  executablePath,
  playwright,
}) {
  const { chromium } = playwright || loadPlaywright();
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless,
    executablePath,
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    colorScheme: 'light',
    recordVideo: { dir: path.join(workDir, 'raw'), size: viewport },
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      `--disable-extensions-except=${path.join(root, 'dist')}`,
      `--load-extension=${path.join(root, 'dist')}`,
      '--disable-background-networking',
    ],
  });

  try {
    context.setDefaultTimeout(20000);

    await context.route('https://**/*', (route) => {
      try {
        const url = new URL(route.request().url());
        const fixture = fixtures.byHost.get(url.hostname);
        if (fixture) {
          if (url.pathname.endsWith('.png') || url.pathname.endsWith('.ico')) {
            return route.fulfill({ status: 200, contentType: 'image/png', body: fixture.pngBuffer });
          }
          return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fixture.html });
        }
      } catch {
        // Ignore malformed URL.
      }
      return route.fulfill({ status: 204, body: '' });
    });

    const attachWorkerInterceptor = async (worker) => {
      await worker.evaluate(installServiceWorkerFetchInterceptor, fixtures.htmlByHost).catch(() => undefined);
    };

    const existingWorker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 20000 });
    await attachWorkerInterceptor(existingWorker);
    context.on('serviceworker', (worker) => {
      void attachWorkerInterceptor(worker);
    });

    const extensionId = new URL(existingWorker.url()).host;
    const webPage = context.pages()[0] || await context.newPage();

    if (seedBookmarks) {
      await existingWorker.evaluate(async ({ endpointUrl, items }) => {
        await chrome.storage.local.set({
          'remarks.settings': {
            onboardingCompleted: true,
            enableHistory: false,
            sendFullUrl: false,
            provider: {
              type: 'custom',
              apiKey: 'demo-placeholder-not-a-real-key',
              model: 'openai-compatible',
              endpoint: endpointUrl,
              enabled: false,
            },
          },
        });
        const tree = await chrome.bookmarks.getTree();
        const parentId = tree[0].children.find((node) => node.id === '1')?.id || tree[0].children[0].id;
        const source = await chrome.bookmarks.create({ parentId, title: '待整理' });
        await chrome.bookmarks.create({ parentId, title: '开发文档' });
        for (const [title, url] of items) {
          await chrome.bookmarks.create({ parentId: source.id, title, url });
        }
        const deadline = Date.now() + 6000;
        while (Date.now() < deadline) {
          const pending = (await chrome.storage.local.get('remarks.pendingRecommendations'))['remarks.pendingRecommendations'];
          if (Array.isArray(pending) && pending.length >= items.length) break;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
        await chrome.storage.local.set({ 'remarks.pendingRecommendations': [] });
        await chrome.action.setBadgeText({ text: '' }).catch(() => undefined);
        const settings = (await chrome.storage.local.get('remarks.settings'))['remarks.settings'];
        await chrome.storage.local.set({
          'remarks.settings': {
            ...settings,
            provider: { ...settings.provider, enabled: true },
          },
        });
      }, { endpointUrl: endpoint, items: bookmarks });
    } else {
      // Ensure endpoint reflects current local server port in case server restarted.
      await existingWorker.evaluate(async (endpointUrl) => {
        const settings = (await chrome.storage.local.get('remarks.settings'))['remarks.settings'];
        if (settings?.provider) {
          await chrome.storage.local.set({
            'remarks.settings': {
              ...settings,
              provider: { ...settings.provider, endpoint: endpointUrl, enabled: true },
            },
          });
        }
      }, endpoint);
    }

    if (warmFavicons) {
      for (const [, url] of bookmarks) {
        await webPage.goto(url, { waitUntil: 'load' });
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    }
    await webPage.goto(currentPageFixture.url, { waitUntil: 'load' });
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Create a dedicated page in the persistent context for clean extension recording.
    const extPage = await context.newPage();
    await extPage.setViewportSize(viewport);
    await extPage.addInitScript(() => {
      if (typeof chrome !== 'undefined' && chrome.tabs?.query && !chrome.tabs.__remarksDemoPatched) {
        const origQuery = chrome.tabs.query.bind(chrome.tabs);
        chrome.tabs.__remarksDemoPatched = true;
        chrome.tabs.query = (queryInfo, callback) => {
          const normalizeResult = (tabs) => {
            const webTabs = (tabs || []).filter((tab) => tab.url && /^https?:\/\//i.test(tab.url));
            if (webTabs.length > 0) return [webTabs[webTabs.length - 1]];
            return tabs || [];
          };
          if (queryInfo && queryInfo.active && queryInfo.currentWindow) {
            const promise = new Promise((resolve) => {
              origQuery({ url: ['http://*/*', 'https://*/*'] }, (tabs) => {
                const picked = normalizeResult(tabs);
                if (typeof callback === 'function') callback(picked);
                resolve(picked);
              });
            });
            return typeof callback === 'function' ? undefined : promise;
          }
          return origQuery(queryInfo, callback);
        };
      }
    });

    await extPage.goto(`chrome-extension://${extensionId}/${targetPagePath}`);
    await extPage.locator('#root > *').waitFor({ state: 'attached' });
    await installTabsQueryAndOverlay(extPage);
    await webPage.reload({ waitUntil: 'load' });
    await new Promise((resolve) => setTimeout(resolve, 250));

    return {
      context,
      page: extPage,
      webPage,
      worker: existingWorker,
      extensionId,
      async close() {
        const warmupVideoPath = await webPage.video()?.path().catch(() => null);
        await context.close();
        if (warmupVideoPath) await fs.unlink(warmupVideoPath).catch(() => undefined);
      },
    };
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
}

module.exports = {
  createDemoServer,
  launchStageContext,
  installTabsQueryAndOverlay,
  root,
  bookmarks,
  currentPageFixture,
};
