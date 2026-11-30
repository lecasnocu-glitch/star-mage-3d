/**
 * 《星辰小法师 3D》30 秒官方宣传片自动合成脚本
 * 运行：node make_promo_video.js
 * 输出：public/ppt_assets/promo.mp4 (1280x720, 30fps, 30.0s, H.264 + AAC 原创双主题配乐)
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = __dirname;
const SCRATCH = 'C:\\Users\\hw\\.gemini\\antigravity\\brain\\598360d1-59e7-4df1-8e0e-0e911f2ca1fd\\scratch\\promo_build';
const FFMPEG = 'C:\\Users\\hw\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.0.2-full_build\\bin\\ffmpeg.exe';
const OUT_MP4 = path.join(ROOT, 'public', 'ppt_assets', 'promo.mp4');

fs.mkdirSync(SCRATCH, { recursive: true });

// 1. 生成 30.0 秒 44100Hz 16-bit 立体声 WAV 原创配乐（前半段黄金夕阳暖钢，后半段深海竖琴与燃情脉动）
function buildPromoBgmWav(wavPath) {
  const sr = 44100;
  const dur = 30.0;
  const nSamples = Math.floor(sr * dur);
  const L = new Float32Array(nSamples);
  const R = new Float32Array(nSamples);

  function addNote(t0, freq, len, amp, type = 'piano', pan = 0) {
    if (!freq || t0 >= dur) return;
    const i0 = Math.max(0, Math.floor(t0 * sr));
    const i1 = Math.min(nSamples, Math.floor((t0 + len) * sr));
    const gL = amp * (0.7 - pan * 0.25);
    const gR = amp * (0.7 + pan * 0.25);
    for (let i = i0; i < i1; i++) {
      const dt = (i - i0) / sr;
      const env = Math.min(1, dt / 0.018) * Math.exp(-dt * (type === 'pad' ? 1.1 : 3.2));
      let s = Math.sin(2 * Math.PI * freq * dt);
      if (type === 'piano') {
        s += 0.35 * Math.sin(2 * Math.PI * freq * 2 * dt) * Math.exp(-dt * 4.5);
        s += 0.12 * Math.sin(2 * Math.PI * freq * 3 * dt) * Math.exp(-dt * 6.0);
      } else if (type === 'harp') {
        s += 0.22 * Math.sin(2 * Math.PI * freq * 3 * dt) * Math.exp(-dt * 5.0);
      } else if (type === 'pad') {
        s = 0.65 * s + 0.35 * Math.sin(2 * Math.PI * freq * 1.002 * dt);
      } else if (type === 'kick') {
        const kf = 115 * Math.exp(-dt * 18) + 42;
        s = Math.sin(2 * Math.PI * kf * dt) * Math.exp(-dt * 14);
      }
      L[i] += s * env * gL;
      R[i] += s * env * gR;
    }
  }

  // 0~15s：黄金夕阳《海畔星光圆舞曲》（C大调，每拍 0.375s）
  const sunsetLead = [
    659.25, 0, 783.99, 880.00, 783.99, 659.25, 587.33, 523.25,
    587.33, 659.25, 783.99, 880.00, 659.25, 0, 523.25, 0,
    440.00, 523.25, 659.25, 880.00, 783.99, 659.25, 587.33, 659.25,
    523.25, 587.33, 659.25, 783.99, 1046.50, 0, 783.99, 0,
    659.25, 783.99, 880.00, 1046.50, 880.00, 783.99, 659.25, 523.25,
  ];
  const sunsetChords = [
    [174.61, 220.00, 261.63, 329.63],
    [196.00, 246.94, 293.66, 392.00],
    [164.81, 196.00, 246.94, 329.63],
    [220.00, 261.63, 329.63, 392.00],
    [130.81, 196.00, 261.63, 329.63],
  ];
  sunsetLead.forEach((f, idx) => {
    const t = idx * 0.375;
    if (f) addNote(t, f, 0.85, 0.22, 'piano', (idx % 2 === 0 ? -0.25 : 0.25));
    const ch = sunsetChords[Math.floor(idx / 8) % sunsetChords.length];
    addNote(t, ch[idx % ch.length], 0.65, 0.09, 'piano', 0.15);
    if (idx % 4 === 0) ch.forEach((cf) => addNote(t, cf, 1.55, 0.055, 'pad', 0));
  });

  // 15~30s：深海亚特兰蒂斯《水晶人鱼梦境 & 黑猫决战》（每步 0.30s，50 步）
  const oceanLead = [
    587.33, 0, 739.99, 880.00, 1108.73, 0, 880.00, 739.99,
    659.25, 0, 739.99, 880.00, 739.99, 0, 587.33, 0,
    493.88, 587.33, 739.99, 987.77, 880.00, 0, 739.99, 659.25,
    440.00, 523.25, 659.25, 880.00, 987.77, 1046.50, 880.00, 783.99,
    659.25, 783.99, 880.00, 1046.50, 1174.66, 0, 1046.50, 880.00,
    783.99, 880.00, 1046.50, 1318.51, 1174.66, 1046.50, 880.00, 0, 1046.50, 0,
  ];
  const oceanChords = [
    [146.83, 220.00, 293.66, 369.99],
    [123.47, 185.00, 246.94, 293.66],
    [196.00, 246.94, 293.66, 369.99],
    [110.00, 164.81, 220.00, 261.63],
    [146.83, 220.00, 293.66, 369.99],
  ];
  oceanLead.forEach((f, idx) => {
    const t = 15.0 + idx * 0.3;
    if (f) addNote(t, f, 1.05, 0.22, 'harp', (idx % 2 === 0 ? 0.3 : -0.3));
    const ch = oceanChords[Math.floor(idx / 10) % oceanChords.length];
    addNote(t, ch[idx % ch.length] * 2, 0.75, 0.08, 'harp', -0.2);
    if (idx % 4 === 0) ch.forEach((cf) => addNote(t, cf, 1.3, 0.058, 'pad', 0));
    if (idx >= 20 && idx % 2 === 0) addNote(t, 90, 0.22, 0.16, 'kick', 0);
  });

  // 首尾淡入淡出 + 软限幅防破音
  const header = Buffer.alloc(44);
  const dataSize = nSamples * 4;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sr, 24);
  header.writeUInt32LE(sr * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  const pcm = Buffer.allocUnsafe(dataSize);
  for (let i = 0; i < nSamples; i++) {
    const t = i / sr;
    const fade = Math.min(1, t / 0.8) * Math.min(1, (dur - t) / 1.2);
    const l = Math.tanh(L[i] * fade * 0.9);
    const r = Math.tanh(R[i] * fade * 0.9);
    pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(l * 32000))), i * 4);
    pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(r * 32000))), i * 4 + 2);
  }
  fs.writeFileSync(wavPath, Buffer.concat([header, pcm]));
}

// 2. 选择系统可用中文字体
const fontCandidates = [
  'C:/Windows/Fonts/msyhbd.ttc',
  'C:/Windows/Fonts/msyh.ttc',
  'C:/Windows/Fonts/simhei.ttf',
];
const fontFile = fontCandidates.find((f) => fs.existsSync(f));
if (!fontFile) throw new Error('未找到可用中文字体文件');
const fontEsc = fontFile.replace(':', '\\:');

// 3. 6 段游戏大片（每段 5.5 秒，5 次 0.5 秒转场 => 总时长精确 30.0 秒）
const scenes = [
  { img: 'docs/images/ppt_cover.png',            title: '星辰小法师 3D · 星辰小队',        sub: '海陆空双世界奇幻冒险 × AI BOSS',      zoomDir: 'in' },
  { img: 'public/ppt_assets/lv1_island_ref.jpg', title: '第一关 · 黄金夕阳海畔自由岛',      sub: '宫崎骏风海滨长街与元素水晶解谜',      zoomDir: 'out' },
  { img: 'docs/images/lv1_combat.png',           title: '双硬件物理结印 × 键鼠3A操控',      sub: '金色共鸣清屏 · 720°星光前滚翻',       zoomDir: 'in' },
  { img: 'public/ppt_assets/demon_wings_live.png',title: '暗夜紫晶恶魔大翼 · 腾空航拍',     sub: '一键展翼直冲云霄 · 360°俯瞰全岛',     zoomDir: 'out' },
  { img: 'public/ppt_assets/lv2_ocean_live.png', title: '第二关 · 梦幻发光深海亚特兰蒂斯',  sub: '荧光珊瑚礁 · 16只水母 · 珍珠圣殿',    zoomDir: 'in' },
  { img: 'docs/images/lv2_demon_wings.png',      title: '决战皇冠小黑猫大魔王',            sub: '支持在线试玩 & 一键点击更换模型',     zoomDir: 'out' },
];

const wavPath = path.join(SCRATCH, 'promo_bgm.wav');
buildPromoBgmWav(wavPath);
console.log('BGM_WAV_READY:', wavPath);

const rawWebm = path.join(SCRATCH, 'promo_raw.webm');
let args = [];

if (fs.existsSync(rawWebm) && fs.statSync(rawWebm).size > 100000) {
  console.log('LIVE_RECORDING_DETECTED:', rawWebm, '-> 合成真实 3D 实机 30s 宣传片！');
  scenes.forEach((sc, i) => {
    fs.writeFileSync(path.join(SCRATCH, `t${i}.txt`), sc.title, 'utf8');
    fs.writeFileSync(path.join(SCRATCH, `s${i}.txt`), sc.sub, 'utf8');
  });

  // 裁剪 2240x1400 为 1280x720 电影宽屏 + 底部半透明字幕条 + 6 段精准踩点双语感中文大字
  const chain = [
    'fps=30',
    'scale=1280:720:force_original_aspect_ratio=increase',
    'crop=1280:720',
    'drawbox=x=0:y=582:w=1280:h=138:color=black@0.52:t=fill',
    'drawbox=x=0:y=582:w=1280:h=3:color=0xfbbf24@0.85:t=fill',
  ];
  scenes.forEach((_, i) => {
    const t0 = (i * 5.0).toFixed(1);
    const t1 = ((i + 1) * 5.0 - 0.1).toFixed(1);
    const tFile = path.join(SCRATCH, `t${i}.txt`).replace(/\\/g, '/').replace(':', '\\:');
    const sFile = path.join(SCRATCH, `s${i}.txt`).replace(/\\/g, '/').replace(':', '\\:');
    chain.push(
      `drawtext=fontfile='${fontEsc}':textfile='${tFile}':fontcolor=white:fontsize=36:x=(w-text_w)/2:y=600:shadowcolor=black@0.85:shadowx=2:shadowy=2:enable='between(t,${t0},${t1})'`
    );
    chain.push(
      `drawtext=fontfile='${fontEsc}':textfile='${sFile}':fontcolor=0xfde68a:fontsize=22:x=(w-text_w)/2:y=656:shadowcolor=black@0.85:shadowx=2:shadowy=2:enable='between(t,${t0},${t1})'`
    );
  });
  chain.push('format=yuv420p');

  args = [
    '-i', rawWebm,
    '-i', wavPath,
    '-vf', chain.join(','),
    '-map', '0:v',
    '-map', '1:a',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-crf', '24',
    '-preset', 'medium',
    '-r', '30',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-t', '30.0',
    '-movflags', '+faststart',
    '-y', OUT_MP4
  ];
} else {
  scenes.forEach((sc, i) => {
    const absImg = path.join(ROOT, sc.img);
    if (!fs.existsSync(absImg)) throw new Error('Missing scene image: ' + absImg);
    args.push('-loop', '1', '-t', '5.5', '-i', absImg);
    fs.writeFileSync(path.join(SCRATCH, `t${i}.txt`), sc.title, 'utf8');
    fs.writeFileSync(path.join(SCRATCH, `s${i}.txt`), sc.sub, 'utf8');
  });
  args.push('-i', wavPath);

  const filters = [];
  scenes.forEach((sc, i) => {
    const zp = sc.zoomDir === 'in'
      ? `zoompan=z='1+0.00055*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=165:fps=30:s=1280x720`
      : `zoompan=z='1.09-0.00055*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=165:fps=30:s=1280x720`;
    const tFile = path.join(SCRATCH, `t${i}.txt`).replace(/\\/g, '/').replace(':', '\\:');
    const sFile = path.join(SCRATCH, `s${i}.txt`).replace(/\\/g, '/').replace(':', '\\:');
    filters.push(
      `[${i}:v]scale=1600:900:force_original_aspect_ratio=increase,crop=1600:900,${zp},` +
      `drawbox=x=0:y=568:w=1280:h=152:color=black@0.56:t=fill,` +
      `drawbox=x=0:y=568:w=1280:h=3:color=0xfbbf24@0.85:t=fill,` +
      `drawtext=fontfile='${fontEsc}':textfile='${tFile}':fontcolor=white:fontsize=38:x=(w-text_w)/2:y=592:shadowcolor=black@0.85:shadowx=2:shadowy=2,` +
      `drawtext=fontfile='${fontEsc}':textfile='${sFile}':fontcolor=0xfde68a:fontsize=23:x=(w-text_w)/2:y=650:shadowcolor=black@0.85:shadowx=2:shadowy=2,` +
      `setpts=PTS-STARTPTS,format=yuv420p[v${i}]`
    );
  });

  const transitions = ['fade', 'wipeleft', 'smoothleft', 'dissolve', 'fade'];
  let prev = 'v0';
  for (let i = 1; i < scenes.length; i++) {
    const offset = (i * 5.0).toFixed(1);
    const out = i === scenes.length - 1 ? 'vout' : `vx${i}`;
    filters.push(`[${prev}][v${i}]xfade=transition=${transitions[i - 1]}:duration=0.5:offset=${offset}[${out}]`);
    prev = out;
  }

  args.push(
    '-filter_complex', filters.join(';'),
    '-map', '[vout]',
    '-map', `${scenes.length}:a`,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-crf', '23',
    '-preset', 'medium',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-t', '30.0',
    '-movflags', '+faststart',
    '-y', OUT_MP4
  );
}

console.log('Running ffmpeg to render 30s promo video...');
const res = spawnSync(FFMPEG, args, { encoding: 'utf8' });
if (res.status !== 0) {
  console.error(res.stderr || res.error);
  process.exit(res.status || 1);
}
const st = fs.statSync(OUT_MP4);
console.log('PROMO_MP4_OK:', OUT_MP4, 'bytes:', st.size);
