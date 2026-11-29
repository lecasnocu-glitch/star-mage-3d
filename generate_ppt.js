/**
 * 《星辰小法师 3D》企业级发布会路演 PowerPoint (.pptx) 自动生成脚本
 * 视觉体系：Apple Keynote / 瑞士网格深炭黑与纯净白交替版式（零硬件照片、极简少字、大幅游戏实机）
 */
const path = require('path');
const PptxGenJS = require('pptxgenjs');

const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_16x9'; // 13.333 x 7.5
pptx.author = '星辰小法师团队';
pptx.title = '星辰小法师 3D · 企业级发布会路演';

const ASSETS = path.join(__dirname, 'public', 'ppt_assets');
const MODELS = path.join(__dirname, 'public', 'models');
const TEX = path.join(__dirname, 'public', 'textures');

const IMG = {
  lv1: path.join(ASSETS, 'lv1_island_ref.jpg'),
  lv2: path.join(ASSETS, 'lv2_ocean_live.png'),
  wings: path.join(ASSETS, 'demon_wings_live.png'),
  sky: path.join(TEX, 'skybox.jpg'),
  mage: path.join(MODELS, 'mage_ref.jpg'),
  boss: path.join(MODELS, 'boss_ref.jpg'),
};

const C = {
  dark: '090A0F',
  darkCard: '12141D',
  light: 'F7F7F5',
  white: 'FFFFFF',
  inkDark: '111318',
  mutedLight: '5C6270',
  inkLight: 'F5F6FA',
  mutedDark: '949BAA',
  gold: 'D9A75A',
  goldDeep: 'B47B2B',
  blue: '38BDF8',
  lineDark: '222634',
  lineLight: 'E2E4E9',
};
const FONT = 'Microsoft YaHei';

function header(slide, dark, leftText, rightText, numText) {
  slide.background = { color: dark ? C.dark : C.light };
  slide.addText(leftText, {
    x: 0.65, y: 0.32, w: 5.5, h: 0.3,
    fontFace: FONT, fontSize: 10, bold: true, color: dark ? C.gold : C.goldDeep, charSpacing: 1.5,
  });
  slide.addText(rightText, {
    x: 7.0, y: 0.32, w: 5.68, h: 0.3,
    fontFace: FONT, fontSize: 9.5, color: dark ? C.mutedDark : C.mutedLight, align: 'right', charSpacing: 1.2,
  });
  slide.addShape(pptx.ShapeType.rect, {
    x: 0.65, y: 0.68, w: 12.03, h: 0.012,
    fill: { color: dark ? C.lineDark : C.lineLight }, line: { type: 'none' },
  });
  slide.addText(numText, {
    x: 11.4, y: 7.08, w: 1.28, h: 0.28,
    fontFace: FONT, fontSize: 9.5, bold: true, color: dark ? C.gold : C.goldDeep, align: 'right',
  });
}

// ============================================================================
// P1：暗夜全出血主视觉封面
// ============================================================================
{
  const s = pptx.addSlide();
  s.background = { color: C.dark };
  s.addImage({ path: IMG.lv1, x: 5.2, y: 0, w: 8.133, h: 7.5, sizing: { type: 'cover', w: 8.133, h: 7.5 } });
  // 左侧深色高级蒙版过渡
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 6.2, h: 7.5, fill: { color: C.dark }, line: { type: 'none' } });
  s.addShape(pptx.ShapeType.rect, { x: 6.2, y: 0, w: 0.04, h: 7.5, fill: { color: C.gold }, line: { type: 'none' } });

  s.addText('STAR MAGE 3D · 2026', { x: 0.72, y: 0.52, w: 5.0, h: 0.3, fontFace: FONT, fontSize: 10.5, bold: true, color: C.gold, charSpacing: 2 });
  s.addText('星辰小法师 3D', { x: 0.72, y: 1.85, w: 5.2, h: 1.0, fontFace: FONT, fontSize: 48, bold: true, color: C.inkLight });
  s.addText('跨越黄金夕阳海岛与深海亚特兰蒂斯。\n原生 3D 实时渲染 × AI 互动奇幻冒险。', {
    x: 0.72, y: 3.05, w: 5.0, h: 1.0, fontFace: FONT, fontSize: 15, color: C.mutedDark, lineSpacingMultiple: 1.45,
  });

  // 底部 3 组大厂风 KPI
  s.addShape(pptx.ShapeType.rect, { x: 0.72, y: 4.95, w: 4.9, h: 0.015, fill: { color: C.lineDark }, line: { type: 'none' } });
  const kpis = [
    { n: '2 大世界', l: '海陆空无缝切换' },
    { n: '60 FPS', l: '原生 WebGL 渲染' },
    { n: 'AI 语音', l: '实时互动 BOSS' },
  ];
  kpis.forEach((k, i) => {
    const kx = 0.72 + i * 1.72;
    s.addText(k.n, { x: kx, y: 5.22, w: 1.65, h: 0.45, fontFace: FONT, fontSize: 20, bold: true, color: i === 0 ? C.gold : C.inkLight });
    s.addText(k.l, { x: kx, y: 5.7, w: 1.65, h: 0.35, fontFace: FONT, fontSize: 10.5, color: C.mutedDark });
  });
}

// ============================================================================
// P2：纯净白画廊风 · 原创 3D 潮玩角色矩阵
// ============================================================================
{
  const s = pptx.addSlide();
  header(s, false, '02 / CHARACTER & IP', 'HUNYUAN 3D · GLB PIPELINE', '02 / 07');

  s.addText('原创 3D 潮玩角色矩阵', { x: 0.65, y: 0.95, w: 8.5, h: 0.65, fontFace: FONT, fontSize: 32, bold: true, color: C.inkDark });

  // 左卡：星辰小法师
  s.addShape(pptx.ShapeType.roundRect, { x: 0.65, y: 1.85, w: 5.82, h: 4.85, fill: { color: C.white }, line: { color: C.lineLight, width: 1 }, rectRadius: 0.14 });
  s.addImage({ path: IMG.mage, x: 0.85, y: 2.05, w: 2.65, h: 4.45, sizing: { type: 'cover', w: 2.65, h: 4.45 } });
  s.addText('PROTAGONIST', { x: 3.72, y: 2.45, w: 2.5, h: 0.3, fontFace: FONT, fontSize: 10, bold: true, color: '2563EB', charSpacing: 1.5 });
  s.addText('星辰小法师', { x: 3.72, y: 2.85, w: 2.55, h: 0.55, fontFace: FONT, fontSize: 24, bold: true, color: C.inkDark });
  s.addText('浅蓝星辰斗篷搭配魔法杖。\n拥有三元素形态、720° 星光前滚翻与暗夜紫晶恶魔大翼。', {
    x: 3.72, y: 3.55, w: 2.5, h: 2.2, fontFace: FONT, fontSize: 12.5, color: C.mutedLight, lineSpacingMultiple: 1.5,
  });

  // 右卡：皇冠小黑猫大魔王
  s.addShape(pptx.ShapeType.roundRect, { x: 6.86, y: 1.85, w: 5.82, h: 4.85, fill: { color: C.white }, line: { color: C.lineLight, width: 1 }, rectRadius: 0.14 });
  s.addImage({ path: IMG.boss, x: 7.06, y: 2.05, w: 2.65, h: 4.45, sizing: { type: 'cover', w: 2.65, h: 4.45 } });
  s.addText('FINAL BOSS', { x: 9.93, y: 2.45, w: 2.5, h: 0.3, fontFace: FONT, fontSize: 10, bold: true, color: 'BE185D', charSpacing: 1.5 });
  s.addText('皇冠小黑猫', { x: 9.93, y: 2.85, w: 2.55, h: 0.55, fontFace: FONT, fontSize: 24, bold: true, color: C.inkDark });
  s.addText('镇守深海珍珠圣殿的傲娇大魔王。\n支持多阶段弹幕与 AI 实时中文语音互动嘲讽。', {
    x: 9.93, y: 3.55, w: 2.5, h: 2.2, fontFace: FONT, fontSize: 12.5, color: C.mutedLight, lineSpacingMultiple: 1.5,
  });
}

// ============================================================================
// P3：第 1 关全幅映画 · 黄金夕阳海畔自由岛
// ============================================================================
{
  const s = pptx.addSlide();
  header(s, true, '03 / WORLD ONE', 'SUNSET COASTAL ISLAND', '03 / 07');

  s.addImage({ path: IMG.lv1, x: 0.65, y: 0.92, w: 12.03, h: 4.55, sizing: { type: 'cover', w: 12.03, h: 4.55 } });
  s.addText('黄金夕阳 · 星辰海畔自由岛', { x: 0.65, y: 5.68, w: 7.5, h: 0.55, fontFace: FONT, fontSize: 28, bold: true, color: C.inkLight });
  s.addText('宫崎骏风海滨商铺长街、红色魔法邮筒与旋转风车，在落日熔金中开启治愈探索。', {
    x: 0.65, y: 6.28, w: 8.0, h: 0.45, fontFace: FONT, fontSize: 13.5, color: C.mutedDark,
  });
  s.addText('3 座水晶石碑   ·   360° 自由环视', {
    x: 8.8, y: 5.85, w: 3.88, h: 0.5, fontFace: FONT, fontSize: 14, bold: true, color: C.gold, align: 'right',
  });
}

// ============================================================================
// P4：纯净白底 · 立体飞行与动作高光
// ============================================================================
{
  const s = pptx.addSlide();
  header(s, false, '04 / VISUAL & MECHANICS', 'AERIAL & COMBAT SYSTEM', '04 / 07');

  s.addImage({ path: IMG.wings, x: 0.65, y: 1.05, w: 7.65, h: 5.65, sizing: { type: 'cover', w: 7.65, h: 5.65 } });
  s.addText('立体飞行与华丽战斗', { x: 8.75, y: 1.25, w: 3.9, h: 0.65, fontFace: FONT, fontSize: 26, bold: true, color: C.inkDark });

  const feats = [
    { n: '01', t: '暗夜紫晶恶魔大翼', d: '一键展翼腾空，高空俯瞰海岛与深海全景。' },
    { n: '02', t: '720° 星光前滚翻', d: '高速星芒残影翻滚 15 米，丝滑闪避弹幕。' },
    { n: '03', t: '元素共鸣组合技', d: '火龙卷、天雷阵与共鸣光球，视听张力拉满。' },
  ];
  feats.forEach((f, i) => {
    const fy = 2.35 + i * 1.45;
    s.addShape(pptx.ShapeType.rect, { x: 8.75, y: fy - 0.18, w: 3.9, h: 0.012, fill: { color: C.lineLight }, line: { type: 'none' } });
    s.addText(f.n, { x: 8.75, y: fy, w: 0.45, h: 0.35, fontFace: FONT, fontSize: 11, bold: true, color: C.goldDeep });
    s.addText(f.t, { x: 9.22, y: fy - 0.04, w: 3.45, h: 0.4, fontFace: FONT, fontSize: 16, bold: true, color: C.inkDark });
    s.addText(f.d, { x: 9.22, y: fy + 0.4, w: 3.45, h: 0.7, fontFace: FONT, fontSize: 12, color: C.mutedLight, lineSpacingMultiple: 1.35 });
  });
}

// ============================================================================
// P5：第 2 关全幅映画 · 梦幻发光深海亚特兰蒂斯
// ============================================================================
{
  const s = pptx.addSlide();
  header(s, true, '05 / WORLD TWO', 'BIOLUMINESCENT ATLANTIS', '05 / 07');

  s.addImage({ path: IMG.lv2, x: 0.65, y: 0.92, w: 12.03, h: 4.55, sizing: { type: 'cover', w: 12.03, h: 4.55 } });
  s.addText('梦幻发光 · 深海亚特兰蒂斯', { x: 0.65, y: 5.68, w: 7.5, h: 0.55, fontFace: FONT, fontSize: 28, bold: true, color: C.inkLight });
  s.addText('丁达尔水下光柱穿透荧光珊瑚礁与脉动水母群，在珍珠圣殿决战皇冠小黑猫大魔王。', {
    x: 0.65, y: 6.28, w: 8.2, h: 0.45, fontFace: FONT, fontSize: 13.5, color: C.mutedDark,
  });
  s.addText('24 簇珊瑚  ·  16 只水母  ·  200+ 气泡', {
    x: 8.6, y: 5.85, w: 4.08, h: 0.5, fontFace: FONT, fontSize: 13.5, bold: true, color: C.blue, align: 'right',
  });
}

// ============================================================================
// P6：纯净白底 · AI 赋能与商业前景
// ============================================================================
{
  const s = pptx.addSlide();
  header(s, false, '06 / AI & VISION', 'INTELLIGENT INTERACTION', '06 / 07');

  s.addText('AI 赋予游戏生命力', { x: 0.65, y: 1.1, w: 5.5, h: 0.65, fontFace: FONT, fontSize: 30, bold: true, color: C.inkDark });
  s.addText('从 3D 潮玩资产生成、实时语音 BOSS 互动到战后专属数据评级，打造可复制的轻量级互动娱乐新范式。', {
    x: 0.65, y: 1.85, w: 5.2, h: 0.9, fontFace: FONT, fontSize: 13.5, color: C.mutedLight, lineSpacingMultiple: 1.45,
  });

  const aiPoints = [
    { n: '01', t: 'AI 实时语音嘲讽', d: '动态识别玩家高光动作，即时播报傲娇互动台词。' },
    { n: '02', t: 'S+ 专属战后报告', d: '自动生成综合评级、专属法师称号与荣誉评语。' },
    { n: '03', t: '零门槛跨平台延展', d: '浏览器即开即玩，适配亲子互动、潮玩与文旅大屏展。' },
  ];
  aiPoints.forEach((p, i) => {
    const py = 3.05 + i * 1.28;
    s.addShape(pptx.ShapeType.rect, { x: 0.65, y: py - 0.14, w: 5.1, h: 0.012, fill: { color: C.lineLight }, line: { type: 'none' } });
    s.addText(p.n, { x: 0.65, y: py, w: 0.45, h: 0.35, fontFace: FONT, fontSize: 11, bold: true, color: C.goldDeep });
    s.addText(p.t, { x: 1.15, y: py - 0.04, w: 4.5, h: 0.38, fontFace: FONT, fontSize: 16, bold: true, color: C.inkDark });
    s.addText(p.d, { x: 1.15, y: py + 0.38, w: 4.5, h: 0.55, fontFace: FONT, fontSize: 12, color: C.mutedLight });
  });

  s.addImage({ path: IMG.lv2, x: 6.25, y: 1.1, w: 6.43, h: 5.55, sizing: { type: 'cover', w: 6.43, h: 5.55 } });
}

// ============================================================================
// P7：暗夜极简终页 · Live Demo
// ============================================================================
{
  const s = pptx.addSlide();
  s.background = { color: C.dark };
  s.addImage({ path: IMG.sky, x: 0, y: 0, w: 13.333, h: 7.5, sizing: { type: 'cover', w: 13.333, h: 7.5 } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.333, h: 7.5, fill: { color: C.dark, transparency: 38 }, line: { type: 'none' } });

  s.addText('EXPERIENCE IT LIVE', { x: 0.65, y: 2.15, w: 12.03, h: 0.4, fontFace: FONT, fontSize: 12, bold: true, color: C.gold, align: 'center', charSpacing: 3 });
  s.addText('百闻不如一玩', { x: 0.65, y: 2.7, w: 12.03, h: 1.1, fontFace: FONT, fontSize: 56, bold: true, color: C.inkLight, align: 'center' });
  s.addText('夕阳海岛 · 紫翼飞翔 · 潜入深海 · 决战皇冠小黑猫大魔王', {
    x: 0.65, y: 4.0, w: 12.03, h: 0.5, fontFace: FONT, fontSize: 16, color: 'E2E8F0', align: 'center',
  });
  s.addText('THANK YOU · 星辰小法师 3D', {
    x: 0.65, y: 6.55, w: 12.03, h: 0.35, fontFace: FONT, fontSize: 11, color: C.mutedDark, align: 'center', charSpacing: 2,
  });
}

const outPath = path.join(__dirname, '星辰小法师3D_黑客松路演PPT.pptx');
pptx.writeFile({ fileName: outPath }).then(() => {
  console.log('ENTERPRISE_PPTX_OK:', outPath);
}).catch((err) => {
  console.error('PPTX_ERR:', err);
  process.exit(1);
});
