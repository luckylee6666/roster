import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { seedThemePresets } from '../src/terminal-theme-presets.js';

async function pngSize(url) {
  const data = await readFile(url);
  assert.deepEqual(Array.from(data.subarray(1, 4)), [80, 78, 71]);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

test('黛月华裳背景与图标满足主题资产规格', async () => {
  const background = await pngSize(new URL('../src/assets/term-bg-guofeng-beauty-retina.png', import.meta.url));
  const icon = await pngSize(new URL('../src/assets/theme-icon-guofeng-beauty.png', import.meta.url));

  assert.equal(background.width, 3584);
  assert.equal(background.height, 2240);
  assert.ok(background.width / background.height > 1.58);
  assert.ok(background.width / background.height < 1.62);
  assert.equal(icon.width, icon.height);
  assert.ok(icon.width >= 56 && icon.width <= 128);
});

test('国风预装主题完整接入 base、种子、DIY 和专属界面', async () => {
  const [main, css] = await Promise.all([
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  ]);

  assert.match(main, /'guofeng'\s*:\s*\{/);
  assert.match(main, /id:\s*'guofeng-beauty-default'/);
  assert.match(main, /'term-guofeng-beauty-seeded'/);
  assert.match(main, /\['guofeng',\s*'黛月华裳'\]/);
  assert.match(main, /`builtin:\$\{GUOFENG_BACKGROUND\}`/);
  assert.match(main, /GUOFENG_BACKGROUND\s*=\s*'assets\/term-bg-guofeng-beauty-retina\.png'/);
  assert.match(main, /LEGACY_GUOFENG_BACKGROUND\s*=\s*'assets\/term-bg-guofeng-beauty\.png'/);
  assert.match(main, /t\.image\s*===\s*`builtin:\$\{LEGACY_GUOFENG_BACKGROUND\}`[\s\S]*?t\.image\s*=\s*GUOFENG_PRESET\.image/);
  assert.match(main, /cursorFx:\s*'guofeng'/);
  assert.match(main, /cursorBlink:\s*false/);
  assert.match(main, /cursorBlink:\s*base\.cursorBlink\s*!==\s*false/);
  assert.match(main, /s\.term\.options\.cursorBlink\s*=\s*def\.cursorBlink\s*!==\s*false/);
  assert.match(css, /\[data-theme-ui="guofeng"\]/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /\.tree-splitter\s*\{\s*cursor:\s*ew-resize\s*!important;/);
});

test('预装主题首次保存成功后才写入一次性标记', async () => {
  const marked = [];
  let saved = null;
  const preset = { id: 'guofeng-beauty-default', name: '黛月华裳' };
  const result = await seedThemePresets({
    themes: [],
    entries: [['term-guofeng-beauty-seeded', preset]],
    hasMarker: () => false,
    markMarker: marker => marked.push(marker),
    saveThemes: async themes => { saved = themes; return themes; },
  });

  assert.equal(result.saved, true);
  assert.deepEqual(saved, [preset]);
  assert.deepEqual(marked, ['term-guofeng-beauty-seeded']);
});

test('预装主题保存失败时不写标记并保留下次重试条件', async () => {
  const marked = [];
  const result = await seedThemePresets({
    themes: [],
    entries: [['term-guofeng-beauty-seeded', { id: 'guofeng-beauty-default' }]],
    hasMarker: () => false,
    markMarker: marker => marked.push(marker),
    saveThemes: async () => { throw new Error('disk full'); },
  });

  assert.equal(result.saved, false);
  assert.match(result.error.message, /disk full/);
  assert.deepEqual(marked, []);
  assert.equal(result.themes[0].id, 'guofeng-beauty-default');
});

test('同 ID 用户主题不被覆盖，用户删除后的预装主题不复活', async () => {
  const existing = { id: 'guofeng-beauty-default', name: '我的国风', dim: 0.5 };
  let saveCalls = 0;
  const preserved = await seedThemePresets({
    themes: [existing],
    entries: [['term-guofeng-beauty-seeded', { id: existing.id, name: '默认国风' }]],
    hasMarker: () => false,
    markMarker: () => {},
    saveThemes: async themes => { saveCalls++; return themes; },
  });
  assert.deepEqual(preserved.themes, [existing]);

  const deleted = await seedThemePresets({
    themes: [],
    entries: [['term-guofeng-beauty-seeded', { id: existing.id }]],
    hasMarker: () => true,
    markMarker: () => {},
    saveThemes: async themes => { saveCalls++; return themes; },
  });
  assert.deepEqual(deleted.themes, []);
  assert.equal(saveCalls, 0);
});

test('主题切换保持原生鼠标可见并同步全工作台换肤（左栏、顶栏、右栏、项目总览与浮层）', async () => {
  const [main, styles, switcherCss] = await Promise.all([
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/terminal-switcher.css', import.meta.url), 'utf8'),
  ]);

  // 图片主题绝不能再用 cursor: none 隐藏系统原生指针；终端内提供高对比黑边亮色 I-beam。
  assert.doesNotMatch(styles, /cursor:\s*none\s*!important/);
  assert.match(styles, /\.term-body \.xterm\s*\{\s*cursor:\s*url\("data:image\/svg\+xml,/);
  assert.match(styles, /\.terminal-dock\[data-theme-ui="homebrew"\] \.term-body \.xterm/);

  // Homebrew 与无图 DIY 主题均接入 data-theme-ui，同步到 dock 与 html 根元素。
  assert.match(main, /'homebrew'\s*:\s*\{[\s\S]{0,200}?ui:\s*'homebrew'/);
  assert.match(main, /function syncThemeUiRoot\(def\)/);
  assert.match(main, /document\.documentElement/);
  assert.match(main, /dataset\.themeHasBg/);

  // 全工作台各区域均受主题控制，且项目总览页保留调色板按钮可见。
  assert.match(styles, /html\[data-theme-ui="homebrew"\]/);
  assert.match(styles, /border-left-color:\s*var\(--image-divider\)/);
  assert.match(styles, /html\[data-theme-has-bg="1"\], html\[data-theme-ui\]:not\(\[data-theme-ui=""\]\)\) \.tree-ctx-menu/);
  assert.match(switcherCss, /\.term-project-nav\s*\{[\s\S]*?background:\s*var\(--theme-sidebar-bg\)/);
  assert.match(switcherCss, /\.projects-hub\s*\{[\s\S]*?background:\s*var\(--theme-hub-bg\)/);
  assert.doesNotMatch(switcherCss, /\[data-center-view="projects"\]\s*\.term-theme-wrap/);
});

test('内置高颜值主题套装（东京夜色、摩卡奶咖、暮林苔绿、黑曜微光、素笺暖白）与专属 PNG 图标完整接入', async () => {
  const [main, styles, switcherCss] = await Promise.all([
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/terminal-switcher.css', import.meta.url), 'utf8'),
  ]);

  // 默认深色补齐完整 16 色 ANSI 调色板，菜单用分割线区隔内置主题与自定义主题。
  const themesBlock = main.slice(main.indexOf('const TERM_THEMES = {'), main.indexOf('let currentTheme ='));
  assert.match(themesBlock, /'classic'\s*:\s*\{[\s\S]{0,1000}?brightWhite:/);
  assert.match(main, /className = 'term-theme-sep'/);

  // 全部 7 套内置主题均具备 128x128 正方形流光专属图标。
  for (const id of ['classic', 'homebrew']) {
    const icon = await pngSize(new URL(`../src/assets/theme-icon-${id}.png`, import.meta.url));
    assert.equal(icon.width, icon.height, `${id} 图标须为正方形`);
    assert.ok(icon.width >= 64 && icon.width <= 256, `${id} 图标尺寸应在 64-256px 之间`);
  }
  // 5 套新内置主题均已定义、拥有 128x128 方形专属 PNG 图标、接入 DIY 配色基座与全工作台皮肤。
  for (const id of ['tokyo-night', 'catppuccin-mocha', 'everforest', 'obsidian', 'warm-paper']) {
    assert.match(themesBlock, new RegExp(`'${id}'\\s*:\\s*\\{[\\s\\S]{0,1100}?brightWhite:`), `${id} 需具备完整 ANSI 16 色`);
    assert.match(themesBlock, new RegExp(`'${id}'\\s*:\\s*\\{[\\s\\S]{0,200}?icon:\\s*'assets/theme-icon-${id}\\.png'`), `${id} 需绑定专属图标`);
    assert.match(main, new RegExp(`\\['${id}',`), `${id} 需加入 DIY_BASES`);
    assert.match(styles, new RegExp(`html\\[data-theme-ui="${id}"\\]`), `${id} 需具备全工作台 CSS 色板`);
    const icon = await pngSize(new URL(`../src/assets/theme-icon-${id}.png`, import.meta.url));
    assert.equal(icon.width, icon.height, `${id} 图标须为正方形`);
    assert.ok(icon.width >= 64 && icon.width <= 256, `${id} 图标尺寸应在 64-256px 之间`);
  }

  // 素笺暖白为完整浅色主题：同步 data-theme-tone="light"、白边黑芯 I-beam 与浅色语法高亮。
  assert.match(main, /'warm-paper'\s*:\s*\{[\s\S]{0,220}?tone:\s*'light'/);
  assert.match(main, /dataset\.themeTone\s*=\s*tone/);
  assert.match(styles, /\.terminal-dock\[data-theme-tone="light"\] \.term-body \.xterm\s*\{[\s\S]{0,260}?stroke='%23ffffff'/);
  assert.match(styles, /\.terminal-dock\[data-theme-tone="light"\] \.hljs-keyword/);
  assert.match(switcherCss, /\.terminal-dock\[data-theme-tone="light"\] #term-project-nav-count\.is-waiting/);
});

test('新增无人物背景预装主题（极光流影、松岚暮雾）完整接入资产、种子与 DIY 选项', async () => {
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  for (const [id, marker, bgConst, bgFile, iconFile] of [
    ['aurora-silk-default', 'term-aurora-silk-seeded', 'AURORA_SILK_BACKGROUND', 'term-bg-aurora-silk.jpg', 'theme-icon-aurora-silk.png'],
    ['misty-pine-default', 'term-misty-pine-seeded', 'MISTY_PINE_BACKGROUND', 'term-bg-misty-pine.jpg', 'theme-icon-misty-pine.png'],
  ]) {
    assert.match(main, new RegExp(`id:\\s*'${id}'`));
    assert.match(main, new RegExp(`'${marker}'`));
    assert.match(main, new RegExp(`\`builtin:\\$\\{${bgConst}\\}\``));
    const bgData = await readFile(new URL(`../src/assets/${bgFile}`, import.meta.url));
    assert.deepEqual(Array.from(bgData.subarray(0, 2)), [0xff, 0xd8], `${bgFile} 须为有效 JPEG 壁纸`);
    assert.ok(bgData.length > 50_000 && bgData.length < 1_500_000, `${bgFile} 体积应保持轻量高清`);
    const icon = await pngSize(new URL(`../src/assets/${iconFile}`, import.meta.url));
    assert.equal(icon.width, icon.height, `${iconFile} 须为正方形 PNG`);
    assert.ok(icon.width >= 64 && icon.width <= 256);
  }
});
