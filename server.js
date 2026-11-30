/**
 * 赛博法师：物理结印打 AI BOSS — 零依赖 Node.js 本地服务与 AI 导演引擎
 * 运行方式：node server.js
 * 默认访问：http://localhost:3000
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// 支持通过环境变量预置大模型 API（也可在游戏网页右上角直接填写）
const ENV_AI_CONFIG = {
  apiKey: process.env.AI_API_KEY || process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY || '',
  baseUrl: process.env.AI_BASE_URL || 'https://api.deepseek.com/v1',
  model: process.env.AI_MODEL || 'deepseek-chat',
};

const ELEM_CN = ['烈焰', '寒冰', '雷霆'];

// 本地超燃离线 AI BOSS 台词与策略兜底引擎（断网/无 Key 时 0 延迟无缝接管）
function buildOfflineTaunt(payload) {
  const { eventType, bossWeakness = 0, playerMostUsedElem = 0, phase = 1, bossHp = 100 } = payload;
  const weakName = ELEM_CN[bossWeakness] || '烈焰';
  const usedName = ELEM_CN[playerMostUsedElem] || '烈焰';

  const bank = {
    start: [
      `碳基法师，欢迎来到星阙量子竞技场！让我看看你手里的实体魔杖有几分火候！`,
      `检测到双硬件接入！可惜在我 OMEGA-9 面前，你的物理结印只是原始人的把戏！`,
    ],
    evolve: [
      `只会用${usedName}砸我吗？太天真了！护盾重构完成——现在只有${weakName}能伤到我！`,
      `算法进化完毕！我已经免疫了你的套路，快拧动祭坛旋钮切换${weakName}，否则就等死吧！`,
      `进入第 ${phase} 阶段！你的攻击模式已被我完全解析，当前弱点暴露为：${weakName}！`,
    ],
    laser: [
      `警告！灭世光影审判即将降临！还不快用手捂住光线传感器藏进暗影里？`,
      `全屏激光蓄力中！让我看看你的反应速度——捂住光敏电阻，否则灰飞烟灭！`,
    ],
    shield: [
      `量子装甲已展开！普通法术毫无作用，有本事大力拍桌子把我的护盾震碎！`,
      `物理护盾启动！法师，用你的愤怒拍桌震动祭坛吧！`,
    ],
    sonic: [
      `居然靠大喊震碎了我的弹幕？现场观众的声浪挺大嘛，可惜还不够！`,
      `可恶的声波狮吼功！我的弹幕阵列被震散了！`,
    ],
    crit: [
      `呃啊！竟然被你切中了${weakName}弱点，核心温度飙升！`,
      `好痛！这记物理挥杖暴击居然贯穿了我的防火墙！`,
    ],
    lowhp: [
      `警告！核心算力仅剩 ${bossHp}%！不可能，我可是终极 AI，绝不会输给人类！`,
      `过载！全系统狂暴！我要把整个黑客松现场一起拉进量子黑洞！`,
    ],
  };

  const list = bank[eventType] || bank.evolve;
  const text = list[Math.floor(Math.random() * list.length)];
  return { text, source: 'offline-ai' };
}

function buildOfflineReport(stats) {
  const {
    victory = false,
    durationSec = 60,
    swings = 0,
    sonicBlasts = 0,
    shadowDodges = 0,
    tableSlams = 0,
    detonates = 0,
    maxCombo = 0,
    totalDamage = 0,
  } = stats || {};

  let rank = 'B';
  if (victory && durationSec <= 45) rank = 'S+';
  else if (victory) rank = 'S';
  else if (totalDamage >= 1200) rank = 'A';

  let title = '量子见习法师';
  if (sonicBlasts >= 3) title = '星阙狮吼大魔导师';
  else if (tableSlams >= 2) title = '物理拆迁系暴躁法师';
  else if (shadowDodges >= 2) title = '暗影潜行千面宗师';
  else if (swings >= 20) title = '麒麟臂光速挥杖王';
  else if (victory) title = 'OMEGA-9 终结者';

  const comment = victory
    ? `令人震撼的物理结印操作！你用 ${durationSec} 秒击溃了失控 AI，全场挥杖 ${swings} 次、声波清屏 ${sonicBlasts} 次、暗影躲避 ${shadowDodges} 次、拍桌破盾 ${tableSlams} 次，最高打出 ${maxCombo} 连击。你就是今天黑客松最强的赛博大魔导师！`
    : `虽然惜败于 OMEGA-9，但你依然打出了 ${totalDamage} 点巨额伤害（最高 ${maxCombo} 连击，挥杖 ${swings} 次）。记住：看准 BOSS 弱点拧旋钮、激光来时捂光敏、弹幕多时大喊破阵，下一局必能屠神！`;

  return { rank, title, comment, source: 'offline-ai' };
}

// 通用 OpenAI 兼容大模型请求（2.8 秒超时保护，绝不卡死游戏）
async function callLLM(systemPrompt, userPrompt, clientConfig = {}) {
  const apiKey = (clientConfig.apiKey || ENV_AI_CONFIG.apiKey || '').trim();
  const baseUrl = (clientConfig.baseUrl || ENV_AI_CONFIG.baseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
  const model = (clientConfig.model || ENV_AI_CONFIG.model || 'deepseek-chat').trim();

  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3200);

  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.9,
        max_tokens: 140,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!resp.ok) return null;
    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    return content || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e5) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  // API 1：AI BOSS 实时毒舌语音台词生成
  if (req.method === 'POST' && urlPath === '/api/boss-taunt') {
    const payload = await readJsonBody(req);
    const weakName = ELEM_CN[payload.bossWeakness] || '烈焰';
    const usedName = ELEM_CN[payload.playerMostUsedElem] || '烈焰';

    const sysPrompt =
      '你是赛博朋克动作游戏中的失控量子AI大BOSS「OMEGA-9」。性格中二、傲慢、毒舌又带点幽默感。每次只输出一句不超过32个字的中文语音台词，不要加引号，不要加动作描写。';
    const userPrompt = `当前触发事件：${payload.eventType}。BOSS血量：${payload.bossHp}%，阶段：${payload.phase}，玩家最常用元素：${usedName}，BOSS当前暴露弱点：${weakName}。请立刻生成一句符合情境的霸气中文台词。`;

    const llmText = await callLLM(sysPrompt, userPrompt, payload.aiConfig);
    if (llmText) {
      return sendJson(res, 200, { text: llmText.replace(/[「」"“”]/g, ''), source: 'live-llm' });
    }
    return sendJson(res, 200, buildOfflineTaunt(payload));
  }

  // API 2：战后 AI 专属赛博法师评级报告
  if (req.method === 'POST' && urlPath === '/api/battle-report') {
    const payload = await readJsonBody(req);
    const s = payload.stats || {};
    const sysPrompt =
      '你是黑客松游戏《赛博法师》的AI裁判。请严格返回JSON格式：{"rank":"S+/S/A/B","title":"4-8字炫酷搞笑中文称号","comment":"50字以内中二幽默中文战后评语"}，不要输出Markdown代码块。';
    const userPrompt = `战果：${s.victory ? '胜利屠神' : '阵亡惜败'}，耗时${s.durationSec}秒，挥杖${s.swings}次，声波大喊清屏${s.sonicBlasts}次，捂光敏暗影躲避${s.shadowDodges}次，拍桌震碎护盾${s.tableSlams}次，引爆法阵${s.detonates}次，最高连击${s.maxCombo}，总伤害${s.totalDamage}。`;

    const llmText = await callLLM(sysPrompt, userPrompt, payload.aiConfig);
    if (llmText) {
      try {
        const cleaned = llmText.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed.rank && parsed.title && parsed.comment) {
          return sendJson(res, 200, { ...parsed, source: 'live-llm' });
        }
      } catch {
        // 解析失败走兜底
      }
    }
    return sendJson(res, 200, buildOfflineReport(s));
  }

  // API 3：接收游戏内 canvas3d.captureStream 录制的 30 秒原始实机 WebM 视频
  if (req.method === 'POST' && urlPath === '/api/save-promo-webm') {
    const dir = 'C:\\Users\\hw\\.gemini\\antigravity\\brain\\598360d1-59e7-4df1-8e0e-0e911f2ca1fd\\scratch\\promo_build';
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, 'promo_raw.webm');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      fs.writeFileSync(out, buf);
      return sendJson(res, 200, { ok: true, bytes: buf.length, path: out });
    });
    return;
  }

  // 静态文件托管
  let filePath = path.join(PUBLIC_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
});

server.listen(PORT, () => {
  console.log(`\n==================================================`);
  console.log(`  ⚡ 赛博法师：物理结印打 AI BOSS 已启动！`);
  console.log(`  🌐 请用 Chrome / Edge 打开：http://localhost:${PORT}`);
  console.log(`==================================================\n`);
});
