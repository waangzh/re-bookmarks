// Run with: npm exec --yes --package=playwright@1.65.1 -- node scripts/record-demo.cjs
const { createDemoServer, launchStageContext, installTabsQueryAndOverlay, root } = require('./demo/support.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const sharp = require('sharp');

const workDir = path.join(root, 'output/playwright');
const outputDir = path.join(root, 'pic');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 10 distinct colors: 2 for popup stage (start/end) + 8 for sidebar stage (7 starts + final end).
const syncColors = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
  [255, 128, 0],
  [128, 0, 255],
  [0, 180, 90],
  [220, 40, 120],
];

function command(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: root, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${executable} exited ${code}: ${stderr.slice(-3000)}`));
    });
  });
}

function xml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

async function ensurePopupMask() {
  const maskPath = path.join(workDir, 'popup-mask.png');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="548">
    <rect x="0" y="0" width="360" height="548" rx="10" ry="10" fill="#ffffff"/>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(maskPath);
  return maskPath;
}

async function makeFrame(segment, index, total) {
  const icon = (await fs.readFile(path.join(root, 'public/icons/icon128.png'))).toString('base64');
  const isPopup = segment.mode === 'popup';
  const progressBars = Array.from({ length: total }, (_, i) => {
    const x = 34 + i * 33;
    const fill = i === index ? '#315fda' : i < index ? '#9cb7f5' : '#d8e2f3';
    return `<rect x="${x}" y="388" width="27" height="4" rx="2" fill="${fill}"/>`;
  }).join('');

  const viteHeroLeft = isPopup ? 460 : 352;
  const viteHeroWidth = isPopup ? 520 : 492;
  const viteCardWidth = isPopup ? 160 : 152;
  const viteCardGap = 16;

  const viteCards = [
    ['极速冷启动', '按需原生 ESM 服务'],
    ['闪电热更新', '改后即现无需等待'],
    ['开箱即用', 'TS · JSX · CSS 支持'],
  ].map(([title, desc], idx) => {
    const cx = viteHeroLeft + idx * (viteCardWidth + viteCardGap);
    return `<g>
      <rect x="${cx}" y="472" width="${viteCardWidth}" height="106" rx="10" fill="#ffffff" stroke="#e4ebf7"/>
      <circle cx="${cx + 22}" cy="500" r="9" fill="#eef2ff"/>
      <text x="${cx + 16}" y="528" font-size="13" font-weight="700" fill="#1e293b">${xml(title)}</text>
      <text x="${cx + 16}" y="551" font-size="11.5" fill="#64748b">${xml(desc)}</text>
    </g>`;
  }).join('');

  const popupChrome = `
    <g>
      <rect x="1348" y="34" width="32" height="32" rx="8" fill="#dfeaff" stroke="#b9d0fb"/>
      <image href="data:image/png;base64,${icon}" x="1354" y="40" width="20" height="20"/>
      <path d="M1356 82 L1364 73 L1372 82 Z" fill="#ffffff" stroke="#cfdbf0" stroke-linejoin="round"/>
      <rect x="1017" y="83" width="366" height="554" rx="12" fill="#0f172a" fill-opacity="0.12"/>
      <rect x="1019" y="85" width="362" height="550" rx="11" fill="#ffffff" stroke="#cfdbf0"/>
      <path d="M1357 86 L1364 78 L1371 86 Z" fill="#ffffff"/>
    </g>`;

  const sidebarChrome = `
    <g>
      <rect x="324" y="74" width="548" height="800" fill="#f4f7fd" fill-opacity="0.54"/>
      <rect x="1348" y="34" width="32" height="32" rx="8" fill="#ffffff" stroke="#d9e3f4"/>
      <image href="data:image/png;base64,${icon}" x="1354" y="40" width="20" height="20"/>
      <rect x="872" y="74" width="540" height="800" fill="#f6f8fc"/>
      <rect x="872" y="74" width="540" height="36" fill="#ffffff"/>
      <line x1="872" y1="74" x2="872" y2="874" stroke="#d5deed"/>
      <line x1="872" y1="110" x2="1412" y2="110" stroke="#e5eaf3"/>
      <image href="data:image/png;base64,${icon}" x="886" y="83" width="18" height="18"/>
      <text x="912" y="97" font-size="13" font-weight="700" fill="#17233b">ReMarks</text>
      <text x="974" y="96.5" font-size="11.5" fill="#63728b">侧边栏</text>
      <path d="M1388 87 L1397 96 M1397 87 L1388 96" stroke="#64748b" stroke-width="1.6" stroke-linecap="round"/>
    </g>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900">
    <defs>
      <linearGradient id="stageBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f3f6fd"/>
        <stop offset="100%" stop-color="#e7effd"/>
      </linearGradient>
      <linearGradient id="viteGlow" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#646cff"/>
        <stop offset="100%" stop-color="#bd34fe"/>
      </linearGradient>
      <clipPath id="browserClip">
        <rect x="324" y="26" width="1088" height="848" rx="14"/>
      </clipPath>
    </defs>

    <rect width="1440" height="900" fill="url(#stageBg)"/>

    <!-- Left Editorial Rail -->
    <image href="data:image/png;base64,${icon}" x="34" y="42" width="44" height="44"/>
    <g font-family="Microsoft YaHei, PingFang SC, Segoe UI, sans-serif">
      <text x="90" y="73" font-size="29" font-weight="700" fill="#142847">ReMarks</text>
      <text x="36" y="116" font-size="14.5" fill="#5e708b">AI 辅助书签整理</text>

      <text x="34" y="232" font-size="40" font-weight="700" fill="#142847">收藏有序</text>
      <text x="34" y="289" font-size="40" font-weight="700" fill="#315fda">找回轻松</text>
      <path d="M34 345 H294" stroke="#cfdcf2"/>

      <text x="34" y="375" font-size="13" font-weight="700" letter-spacing="1.5" fill="#5a7299">${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</text>
      ${progressBars}

      <rect x="34" y="420" width="${segment.badgeWidth || 168}" height="28" rx="14" fill="${isPopup ? '#e4ecff' : '#e6f4ef'}" stroke="${isPopup ? '#c5d7fb' : '#bde3d0'}"/>
      <text x="48" y="438.5" font-size="12" font-weight="700" fill="${isPopup ? '#2350be' : '#16775e'}">${xml(segment.badge)}</text>

      <text x="34" y="492" font-size="25" font-weight="700" fill="#142847">${xml(segment.title)}</text>
      ${segment.lines.map((line, n) => `<text x="34" y="${532 + n * 28}" font-size="15.5" fill="#526785">${xml(line)}</text>`).join('')}

      <rect x="34" y="742" width="260" height="1" fill="#d7e2f4"/>
      <text x="34" y="772" font-size="12" fill="#647792">示例书签 · 本地分类响应</text>
      <text x="34" y="794" font-size="12" fill="#647792">收藏、备份、移动与撤销实际执行</text>
      <text x="34" y="838" font-size="12" fill="#7f91ab">Chrome · Edge · Firefox</text>
    </g>

    <!-- Browser Window Stage Shadow -->
    <rect x="322" y="28" width="1092" height="850" rx="16" fill="#0f172a" fill-opacity="0.06"/>
    <rect x="324" y="26" width="1088" height="848" rx="14" fill="#ffffff" stroke="#cdd9ee"/>

    <g clip-path="url(#browserClip)" font-family="Microsoft YaHei, PingFang SC, Segoe UI, sans-serif">
      <!-- Browser Top Chrome -->
      <rect x="324" y="26" width="1088" height="48" fill="#eef3fb"/>
      <line x1="324" y1="74" x2="1412" y2="74" stroke="#dce5f4"/>

      <!-- Window Controls -->
      <circle cx="348" cy="50" r="5.5" fill="#ff605c"/>
      <circle cx="366" cy="50" r="5.5" fill="#ffbd44"/>
      <circle cx="384" cy="50" r="5.5" fill="#00ca4e"/>

      <!-- Active Tab -->
      <rect x="404" y="34" width="214" height="40" rx="10" fill="#ffffff"/>
      <rect x="418" y="44" width="16" height="16" rx="4" fill="#646cff"/>
      <text x="426" y="56" text-anchor="middle" font-size="10.5" font-weight="800" fill="#ffd62e">V</text>
      <text x="442" y="56.5" font-size="12.5" font-weight="600" fill="#1e293b">Vite 中文文档</text>

      <!-- Address Bar -->
      <rect x="634" y="35" width="698" height="30" rx="15" fill="#ffffff" stroke="#dce5f4"/>
      <circle cx="654" cy="50" r="4" fill="#22c55e"/>
      <text x="668" y="54.5" font-size="12.5" fill="#475569">https://vite.dev/guide/</text>

      <!-- Simulated Vite Webpage Content -->
      <rect x="324" y="74" width="1088" height="800" fill="#fbfcff"/>
      <rect x="${viteHeroLeft}" y="124" width="${viteHeroWidth}" height="74" fill="none"/>
      <rect x="${viteHeroLeft}" y="128" width="54" height="54" rx="14" fill="url(#viteGlow)"/>
      <path d="M${viteHeroLeft + 29} 139 L${viteHeroLeft + 17} 157 H${viteHeroLeft + 27} L${viteHeroLeft + 23} 171 L${viteHeroLeft + 38} 151 H${viteHeroLeft + 28} Z" fill="#ffd62e"/>
      <text x="${viteHeroLeft + 70}" y="154" font-size="25" font-weight="800" fill="#1e293b">Vite 中文文档</text>
      <text x="${viteHeroLeft + 70}" y="178" font-size="13.5" fill="#64748b">下一代前端开发与构建工具</text>

      <text x="${viteHeroLeft}" y="238" font-size="28" font-weight="800" fill="#17233b">为现代 Web 项目提供更快的</text>
      <text x="${viteHeroLeft}" y="276" font-size="28" font-weight="800" fill="#4f46e5">即时开发服务器与构建体验</text>
      <text x="${viteHeroLeft}" y="312" font-size="14" fill="#64748b">基于原生 ES 模块与 Rollup 打包，保持大型应用毫秒级热更新响应。</text>

      <!-- Terminal Command Card -->
      <rect x="${viteHeroLeft}" y="344" width="${viteHeroWidth}" height="96" rx="12" fill="#17233b"/>
      <circle cx="${viteHeroLeft + 20}" cy="364" r="4" fill="#64748b"/>
      <circle cx="${viteHeroLeft + 34}" cy="364" r="4" fill="#64748b"/>
      <circle cx="${viteHeroLeft + 48}" cy="364" r="4" fill="#64748b"/>
      <text x="${viteHeroLeft + 20}" y="402" font-family="Consolas, monospace" font-size="15" fill="#93c5fd">$ npm create vite@latest my-app</text>
      <text x="${viteHeroLeft + 20}" y="424" font-family="Consolas, monospace" font-size="12.5" fill="#94a3b8">ready in 142 ms · Local: http://localhost:5173/</text>

      ${viteCards}

      ${isPopup ? popupChrome : sidebarChrome}
    </g>
  </svg>`;

  const frame = path.join(workDir, `frame-${index}.png`);
  await sharp(Buffer.from(svg)).png().toFile(frame);
  return frame;
}

function createRunner(page) {
  const click = async (locator, hold = 550) => {
    await locator.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await pause(380);
    const box = await locator.boundingBox();
    if (!box) throw new Error('Demo control is not visible');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 });
    await pause(140);
    await locator.click();
    await pause(hold);
  };

  const dismissReviewToastIfVisible = async () => {
    const closeBtn = page.locator('button[aria-label="关闭提示"]');
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click();
      await pause(220);
    }
  };

  return { click, dismissReviewToastIfVisible };
}

async function pulseSync(page, color) {
  await page.evaluate((rgb) => {
    const sync = document.getElementById('remarks-demo-sync');
    if (!sync) return;
    sync.style.display = 'block';
    sync.style.background = `rgb(${rgb.join(',')})`;
  }, color);
  await pause(240);
  await page.evaluate(() => {
    const sync = document.getElementById('remarks-demo-sync');
    if (sync) sync.style.display = 'none';
  });
  await pause(90);
}

async function recoverPulseWindows(rawPath, expectedColors, label) {
  const syncFile = path.join(workDir, `sync-${label}.rgb`);
  await command('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', rawPath,
    '-vf', 'fps=25,crop=4:4:3:3,format=rgb24',
    '-f', 'rawvideo',
    syncFile,
  ]);
  const samples = await fs.readFile(syncFile);
  const frameStride = 4 * 4 * 3;
  const totalFrames = Math.floor(samples.length / frameStride);
  const windows = [];
  let searchFrom = 0;

  for (let colorIdx = 0; colorIdx < expectedColors.length; colorIdx++) {
    const expected = expectedColors[colorIdx];
    let firstFrame = -1;
    let lastFrame = -1;

    for (let frame = searchFrom; frame < totalFrames; frame++) {
      const rgb = [0, 0, 0];
      const base = frame * frameStride;
      for (let pixel = 0; pixel < 16; pixel++) {
        rgb[0] += samples[base + pixel * 3] / 16;
        rgb[1] += samples[base + pixel * 3 + 1] / 16;
        rgb[2] += samples[base + pixel * 3 + 2] / 16;
      }
      const matched = rgb.every((val, ch) => Math.abs(val - expected[ch]) < 55);
      if (matched) {
        if (firstFrame === -1) firstFrame = frame;
        lastFrame = frame;
      } else if (firstFrame !== -1) {
        break;
      }
    }

    if (firstFrame === -1) {
      throw new Error(`Could not recover sync pulse #${colorIdx} (${expected.join(',')}) for ${label}`);
    }
    windows.push({
      startSec: firstFrame / 25,
      endSec: (lastFrame + 1) / 25,
    });
    searchFrom = lastFrame + 1;
  }

  return windows;
}

async function main() {
  await fs.mkdir(workDir, { recursive: true });
  const server = await createDemoServer();
  const segments = [];
  const evidence = { fixture: true, bookmarkCount: 9, currentPage: 'Vite 中文文档' };
  let stage1;
  let stage2;

  try {
    // Stage 1: Toolbar Popup (360 x 548) - Chapter 1
    stage1 = await launchStageContext({
      profile: server.profile,
      endpoint: server.endpoint,
      fixtures: server.fixtures,
      workDir,
      viewport: { width: 360, height: 548 },
      targetPagePath: 'popup/index.html',
      seedBookmarks: true,
      warmFavicons: true,
    });

    const popupPage = stage1.page;
    const popupRunner = createRunner(popupPage);
    await popupPage.getByText('Vite 中文文档', { exact: true }).waitFor();
    await popupPage.getByRole('button', { name: '收藏', exact: true }).waitFor();
    await pause(350);

    await pulseSync(popupPage, syncColors[0]);
    const ch1Start = Date.now();
    await pause(900);
    await popupRunner.click(popupPage.getByRole('button', { name: '收藏', exact: true }), 400);
    await popupPage.getByText('建议归档：开发文档', { exact: true }).waitFor({ timeout: 20000 });
    await pause(1400);
    await popupRunner.click(popupPage.getByRole('button', { name: '归档', exact: true }), 400);
    await popupPage.getByText(/已归档至 开发文档/).waitFor({ timeout: 20000 });
    await pause(1800);

    evidence.popupArchive = await popupPage.evaluate(async () => {
      const tree = await chrome.bookmarks.getTree();
      const devFolder = tree[0].children.flatMap((n) => n.children || []).find((n) => n.title === '开发文档');
      return {
        folderTitle: devFolder?.title,
        count: devFolder?.children?.length || 0,
        titles: (devFolder?.children || []).map((c) => c.title),
      };
    });
    if (evidence.popupArchive.count !== 1) {
      throw new Error(`Expected 1 bookmark in 开发文档 after popup archive, got ${evidence.popupArchive.count}`);
    }

    segments.push({
      stage: 'popup',
      mode: 'popup',
      badge: '工具栏弹窗 · 快捷归档',
      badgeWidth: 168,
      title: '工具栏快捷收藏与归档',
      lines: ['浏览网页时点击工具栏图标', '收藏当前页，当场采纳归档建议'],
      targetSeconds: 7.5,
      start: ch1Start,
      end: Date.now(),
    });
    console.log('Captured: 工具栏快捷收藏与归档');

    await pulseSync(popupPage, syncColors[1]);
    const popupRawPath = await popupPage.video().path();
    await popupPage.close();
    await stage1.close();
    stage1 = null;

    // Stage 2: Docked Browser Side Panel (540 x 764) - Chapters 2..8
    stage2 = await launchStageContext({
      profile: server.profile,
      endpoint: server.endpoint,
      fixtures: server.fixtures,
      workDir,
      viewport: { width: 540, height: 764 },
      targetPagePath: 'sidebar/index.html',
      seedBookmarks: false,
      warmFavicons: false,
    });

    const page = stage2.page;
    const runner = createRunner(page);
    await page.getByText('9 个书签，等待归档', { exact: true }).waitFor();
    await page.getByRole('region', { name: '当前网页' }).getByText('Vite 中文文档', { exact: true }).waitFor();
    await pause(350);

    const recordSidebarChapter = async (spec, action) => {
      const color = syncColors[2 + (segments.length - 1)];
      await pulseSync(page, color);
      const start = Date.now();
      await action();
      segments.push({
        stage: 'sidebar',
        mode: 'sidebar',
        badgeWidth: 176,
        ...spec,
        start,
        end: Date.now(),
      });
      console.log(`Captured: ${spec.title}`);
    };

    // Chapter 2: Search by purpose
    await recordSidebarChapter({
      badge: '浏览器侧边栏 · 印象搜索',
      title: '按用途找回书签',
      lines: ['忘记网站名字也没关系', '输入「图片压缩」即可本地查找'],
      targetSeconds: 6.5,
    }, async () => {
      await pause(800);
      const input = page.locator('input[aria-label="搜索书签"]');
      await runner.click(input, 200);
      await input.pressSequentially('图片压缩', { delay: 230 });
      await page.getByText('查看全部 2 条结果', { exact: true }).waitFor();
      await pause(2300);
      await page.screenshot({ path: path.join(workDir, 'search.png') });
    });

    // Chapter 3: Folder selection & generate plan
    await recordSidebarChapter({
      badge: '浏览器侧边栏 · 生成方案',
      title: '按目录选择并生成方案',
      lines: ['可按文件夹勾选本次整理范围', '生成建议时不会改动任何书签'],
      targetSeconds: 6.5,
    }, async () => {
      await runner.click(page.getByRole('button', { name: '清除搜索', exact: true }), 200);
      await runner.click(page.getByRole('link', { name: '开始智能整理', exact: true }), 900);
      const devFolderCheckbox = page
        .locator('.selection-tree-row--folder')
        .filter({ hasText: '开发文档' })
        .locator('label.selection-tree-row__checkbox');
      await runner.click(devFolderCheckbox, 650);
      await runner.click(page.getByRole('button', { name: '开始分类 (9 个书签)', exact: true }), 200);
      await page.getByText('审核整理方案', { exact: true }).waitFor({ timeout: 60000 });
      await pause(1100);
    });

    // Chapter 4: Approve new top-level folder structure first
    await recordSidebarChapter({
      badge: '浏览器侧边栏 · 目录审核',
      title: '先确认新目录结构',
      lines: ['新增一级目录需先独立审核', '采用目录结构后，再审核书签'],
      targetSeconds: 5.5,
    }, async () => {
      await pause(700);
      await runner.click(page.getByRole('button', { name: '采用此目录', exact: true }).first(), 950);
      await runner.click(page.getByRole('button', { name: '采用此目录', exact: true }).first(), 1100);
    });

    // Chapter 5: Inspect classification evidence
    await recordSidebarChapter({
      badge: '浏览器侧边栏 · 依据核对',
      title: '逐条核对分类依据',
      lines: ['展开建议查看分类原因与信号', '支持修改目标目录或保留原位'],
      targetSeconds: 5.2,
    }, async () => {
      await runner.dismissReviewToastIfVisible();
      const card = page
        .locator('article.review-item')
        .filter({ has: page.getByRole('heading', { name: 'Dribbble', exact: true }) });
      const summary = card.locator('summary').filter({ hasText: '查看依据' });
      await runner.click(summary, 500);
      const evidenceText = await card.locator('.review-evidence').innerText();
      if (!evidenceText.includes('已结合网页元数据') || /empty page content|网页元数据不可用/.test(evidenceText)) {
        throw new Error(`Unexpected Dribbble evidence text: ${evidenceText}`);
      }
      evidence.evidenceClean = true;
      await pause(2100);
      await runner.click(summary, 350);
    });

    // Chapter 6: Batch approve & inspect execution tree
    await recordSidebarChapter({
      badge: '浏览器侧边栏 · 清单复核',
      title: '批量批准并核对目标树',
      lines: ['支持一键批量处理待决定建议', '执行前可展开检查完整移动清单'],
      targetSeconds: 6.2,
    }, async () => {
      await runner.click(page.getByRole('button', { name: '全选待决定', exact: true }), 750);
      await runner.click(page.getByRole('button', { name: '同意移动所选', exact: true }), 700);
      await runner.dismissReviewToastIfVisible();
      const treeToggle = page.locator('summary').filter({ hasText: '执行清单与目标树' });
      await runner.click(treeToggle, 400);
      const usageSummary = page.locator('.ai-usage-bar__summary');
      await usageSummary.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      await pause(2000);
      const tree = await page.evaluate(() => chrome.bookmarks.getTree());
      const source = tree[0].children.flatMap((node) => node.children || []).find((node) => node.title === '待整理');
      if (source?.children?.length !== 9) {
        throw new Error('Bookmarks changed before final confirmation');
      }
      evidence.unchangedBeforeConfirmation = true;
    });

    // Chapter 7: Confirm dialog, auto backup, execute & view report
    await recordSidebarChapter({
      badge: '浏览器侧边栏 · 备份执行',
      title: '先备份再执行与报告',
      lines: ['二次确认变更范围，自动创建备份', '执行后记录移动明细与目标目录'],
      targetSeconds: 6.8,
    }, async () => {
      await runner.click(page.getByRole('button', { name: '检查并应用（9 条）', exact: true }), 1800);
      await page.screenshot({ path: path.join(workDir, 'confirm-dialog.png') });
      await runner.click(page.getByRole('button', { name: '确认移动 9 个书签', exact: true }), 250);
      await page.waitForURL(/#\/report$/);
      await page.getByText('整理完成', { exact: true }).waitFor();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await pause(1200);
      const designFolderRow = page.locator('button.report-target-tree-row--folder').filter({ hasText: '设计灵感' });
      await runner.click(designFolderRow, 1500);
      await page.screenshot({ path: path.join(workDir, 'report.png') });

      const state = await page.evaluate(async () => {
        const storage = await chrome.storage.local.get(['remarks.backupHistory', 'remarks.lastReport']);
        const report = storage['remarks.lastReport'];
        const tree = await chrome.bookmarks.getTree();
        const folders = tree[0].children.flatMap((node) => node.children || []).filter((node) => !node.url);
        return {
          backupCount: storage['remarks.backupHistory']?.length || 0,
          movedCount: report.movedCount,
          failedCount: report.failedItems.length,
          folders: folders.map((node) => ({ title: node.title, bookmarkCount: node.children?.length || 0 })),
        };
      });
      const devCount = state.folders.find((f) => f.title === '开发文档')?.bookmarkCount;
      const designCount = state.folders.find((f) => f.title === '设计灵感')?.bookmarkCount;
      const utilCount = state.folders.find((f) => f.title === '实用工具')?.bookmarkCount;
      if (state.backupCount < 2 || state.failedCount !== 0 || state.movedCount !== 9 || devCount !== 4 || designCount !== 3 || utilCount !== 3) {
        throw new Error(`Organize verification failed: ${JSON.stringify(state)}`);
      }
      evidence.organize = state;
    });

    // Chapter 8: Undo & real-click navigation to backups
    await recordSidebarChapter({
      badge: '浏览器侧边栏 · 安全回退',
      title: '一键撤销与本地备份',
      lines: ['最近一次整理支持随时移回原位', '每次变更前自动留存完整书签快照'],
      targetSeconds: 7.5,
    }, async () => {
      page.once('dialog', (dialog) => dialog.accept());
      await runner.click(page.getByRole('button', { name: '撤销本次整理', exact: true }), 350);
      await page.getByText('撤销完成', { exact: true }).waitFor();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await pause(1500);
      await page.screenshot({ path: path.join(workDir, 'undo.png') });

      evidence.undo = await page.evaluate(async () => {
        const tree = await chrome.bookmarks.getTree();
        const folders = tree[0].children.flatMap((node) => node.children || []).filter((node) => !node.url);
        const source = folders.find((node) => node.title === '待整理');
        const dev = folders.find((node) => node.title === '开发文档');
        const report = (await chrome.storage.local.get('remarks.lastReport'))['remarks.lastReport'];
        return {
          sourceTitle: source?.title,
          restoredCount: source?.children?.length || 0,
          devCount: dev?.children?.length || 0,
          failedCount: report.failedItems.length,
        };
      });
      if (evidence.undo.restoredCount !== 9 || evidence.undo.devCount !== 1 || evidence.undo.failedCount !== 0) {
        throw new Error(`Undo verification failed: ${JSON.stringify(evidence.undo)}`);
      }

      // Real-click navigation: Report -> Home -> More Tools -> Backups -> Expand details
      await runner.click(page.getByRole('link', { name: '返回首页', exact: true }), 500);
      await installTabsQueryAndOverlay(page);
      await runner.click(page.getByRole('button', { name: '更多工具', exact: true }), 450);
      await runner.click(page.locator('#home-tool-list').getByRole('link', { name: '书签备份', exact: true }), 650);
      await page.getByRole('heading', { name: '书签备份', exact: true }).waitFor();
      const firstOrganizeBackup = page.locator('article.backup-card').filter({ hasText: '整理前备份' }).first();
      await runner.click(firstOrganizeBackup.getByRole('button', { name: '详情', exact: true }), 1800);
    });

    await pulseSync(page, syncColors[9]);
    evidence.fixtureRequests = server.requests;
    const sidebarRawPath = await page.video().path();
    await page.close();
    await stage2.close();
    stage2 = null;

    // Recover exact pulse windows from both raw recordings
    const popupPulses = await recoverPulseWindows(popupRawPath, [syncColors[0], syncColors[1]], 'popup');
    const sidebarPulses = await recoverPulseWindows(sidebarRawPath, syncColors.slice(2, 10), 'sidebar');

    evidence.rawVideos = { popup: popupRawPath, sidebar: sidebarRawPath };
    evidence.pulseWindows = { popup: popupPulses, sidebar: sidebarPulses };

    const popupMaskPath = await ensurePopupMask();
    const chapterFiles = [];

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const windowPair = i === 0
        ? [popupPulses[0], popupPulses[1]]
        : [sidebarPulses[i - 1], sidebarPulses[i]];
      const rawPath = i === 0 ? popupRawPath : sidebarRawPath;
      const startSec = windowPair[0].endSec + 0.04;
      const endSec = windowPair[1].startSec - 0.04;
      const duration = endSec - startSec;
      if (duration <= 0.5) {
        throw new Error(`Invalid segment duration for chapter ${i}: ${duration}`);
      }
      const speed = Math.max(1, duration / segment.targetSeconds);
      const clipDuration = duration / speed;
      segment.sourceDuration = duration;
      segment.outputDuration = clipDuration;

      const framePath = await makeFrame(segment, i, segments.length);
      const outFile = path.join(workDir, `chapter-${i}.mp4`);

      if (segment.mode === 'popup') {
        await command('ffmpeg', [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-ss', startSec.toFixed(3),
          '-t', duration.toFixed(3),
          '-i', rawPath,
          '-loop', '1', '-i', framePath,
          '-loop', '1', '-i', popupMaskPath,
          '-filter_complex',
          `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=30,format=rgba[fg];[2:v]format=gray[mask];[fg][mask]alphamerge[fg_round];[1:v][fg_round]overlay=1020:86:shortest=1,format=yuv420p[out]`,
          '-map', '[out]',
          '-t', clipDuration.toFixed(3),
          '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-r', '30',
          outFile,
        ]);
      } else {
        await command('ffmpeg', [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-ss', startSec.toFixed(3),
          '-t', duration.toFixed(3),
          '-i', rawPath,
          '-loop', '1', '-i', framePath,
          '-filter_complex',
          `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=30[page];[1:v][page]overlay=872:110:shortest=1,format=yuv420p[out]`,
          '-map', '[out]',
          '-t', clipDuration.toFixed(3),
          '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-r', '30',
          outFile,
        ]);
      }

      chapterFiles.push(outFile);
      console.log(`Rendered: ${segment.title} (${clipDuration.toFixed(2)}s)`);
    }

    const concatListPath = path.join(workDir, 'concat.txt');
    await fs.writeFile(concatListPath, chapterFiles.map((file) => `file '${file.replaceAll('\\', '/')}'`).join('\n'));
    const masterPath = path.join(outputDir, 'demo.mp4');
    await command('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'concat', '-safe', '0', '-i', concatListPath,
      '-c', 'copy', '-movflags', '+faststart',
      masterPath,
    ]);

    // Generate compact GIF preview (Popup -> Search -> Report)
    await command('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', chapterFiles[0],
      '-i', chapterFiles[1],
      '-i', chapterFiles[6],
      '-filter_complex',
      '[0:v]trim=start=1.2:duration=4.2,setpts=PTS-STARTPTS[a];[1:v]trim=start=1.5:duration=3.8,setpts=PTS-STARTPTS[b];[2:v]trim=start=2.2:duration=3.5,setpts=PTS-STARTPTS[c];[a][b][c]concat=n=3:v=1:a=0,fps=10,scale=896:-1:flags=lanczos,split[v][p];[p]palettegen=max_colors=128:stats_mode=diff[palette];[v][palette]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle[out]',
      '-map', '[out]', '-loop', '0',
      path.join(outputDir, 'demo.gif'),
    ]);

    // Extract cover from Chapter 1 when Popup recommendation card is visible
    await command('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', '3.0', '-i', masterPath,
      '-frames:v', '1',
      path.join(outputDir, 'demo-cover.png'),
    ]);

    const metadata = JSON.parse(await command('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate',
      '-of', 'json',
      masterPath,
    ]));

    await fs.writeFile(
      path.join(workDir, 'verification.json'),
      JSON.stringify({ ...evidence, metadata, segments }, null, 2)
    );
    console.log(JSON.stringify({ output: masterPath, metadata, verification: path.join(workDir, 'verification.json') }, null, 2));
  } finally {
    if (stage1) await stage1.close().catch(() => undefined);
    if (stage2) await stage2.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
