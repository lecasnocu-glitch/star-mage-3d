/**
 * 《星辰小法师 3D》30 秒电影级官方宣传片 —— Node.js 逐帧合成 + 本机 FFmpeg 编解码
 *
 * 运行：node make_promo_claude.js
 * 输出：public/ppt_assets/promo_claude.mp4  (1280x720 · 30fps · 30.000s · H.264 + AAC 立体声 · <12MB)
 *
 * 常用参数：
 *   --audio-only          只合成配乐 WAV
 *   --stills 45,130,430   只渲染指定帧为 PNG（调画面用，写到工作目录 stills/）
 *   --range 420-480       只渲染一段帧到工作目录 preview.mp4
 *   --publish             渲染并校验通过后，覆盖 public/ppt_assets/promo.mp4
 *   --keep                保留烘焙缓存（约 3GB，方便反复调片；默认成片后自动清理）
 *   --rebake              强制重新烘焙素材缓存
 *
 * 零第三方依赖：字体光栅化、粒子、调色、光效、配乐合成全部由本文件用纯 JS 完成。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

// ============================================================================
// 0. 路径与全局规格
// ============================================================================
const ROOT = __dirname;
const FF_DIR = 'C:\\Users\\hw\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.0.2-full_build\\bin';
const FFMPEG = path.join(FF_DIR, 'ffmpeg.exe');
const FFPROBE = path.join(FF_DIR, 'ffprobe.exe');
const FONT_FILE = 'C:/Windows/Fonts/msyhbd.ttc';
const RAW_WEBM = 'C:\\Users\\hw\\.gemini\\antigravity\\brain\\598360d1-59e7-4df1-8e0e-0e911f2ca1fd\\scratch\\promo_build\\promo_raw.webm';
const WORK = path.join(os.tmpdir(), 'star_mage_promo_claude');
const OUT_CLAUDE = path.join(ROOT, 'public', 'ppt_assets', 'promo_claude.mp4');
const OUT_MAIN = path.join(ROOT, 'public', 'ppt_assets', 'promo.mp4');

const W = 1280, H = 720, FPS = 30, DUR = 30, TOTAL = FPS * DUR; // 900 帧
const BAR = 88; // 2.35:1 宽银幕黑边高度 (720-1280/2.353)/2
const BEAT = 0.5; // 120 BPM：一拍 = 0.5s = 15 帧，4s / 14s / 25s 全部落在拍点

// ============================================================================
// 1. 数学小工具
// ============================================================================
const PI = Math.PI, TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, x) => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeOut = (k, p = 3) => 1 - Math.pow(1 - clamp(k), p);
const easeIn = (k, p = 3) => Math.pow(clamp(k), p);
const easeInOut = (k) => {
  k = clamp(k);
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
};
const backOut = (k, s = 1.9) => {
  k = clamp(k) - 1;
  return 1 + (s + 1) * k * k * k + s * k * k;
};
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 2. 配乐：44.1kHz 立体声程序化合成
//    120 BPM，C 大调「黄金夕阳」→ 14s 同主音转 C 小调「深海决战」→ 25s bVI-bVII-I 凯旋回到 C 大调
// ============================================================================
const SR = 44100, NS = SR * DUR;
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
// 音名 → MIDI：n('C4')=60, n('Eb5'), n('F#3')
function n(name) {
  const m = /^([A-G])([b#]?)(-?\d)$/.exec(name);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0);
  return base + (parseInt(m[3], 10) + 1) * 12;
}

class Bus {
  constructor(name) {
    this.name = name;
    this.L = new Float32Array(NS);
    this.R = new Float32Array(NS);
  }
  add(i, l, r) {
    if (i >= 0 && i < NS) {
      this.L[i] += l;
      this.R[i] += r;
    }
  }
}
const panGain = (p) => {
  const a = (clamp(p, -1, 1) + 1) * PI / 4;
  return [Math.cos(a) * 1.414, Math.sin(a) * 1.414];
};

// ---------- 2.1 温暖毡音钢琴：非谐波泛音 + 双段衰减 + 左右微失谐 ----------
function piano(bus, t, midi, dur, vel, o = {}) {
  const rnd = mulberry(Math.round(t * 997) * 131 + midi * 7919);
  const i0 = Math.round(t * SR);
  if (i0 >= NS) return;
  const rel = o.rel || 0.28;
  const len = Math.min(NS - i0, Math.round((dur + rel) * SR));
  const relAt = Math.round(dur * SR);
  const f0 = mtof(midi), B = 1.05e-4 * Math.pow(2, (midi - 48) / 9.5);
  const bright = o.bright || 1;
  const nP = Math.max(3, Math.min(14, Math.floor(8200 / f0)));
  const [gl, gr] = panGain((o.pan || 0) + (midi - 66) / 95);
  const tl = new Float64Array(len), tr = new Float64Array(len);
  const t60base = clamp(8.5 * Math.pow(2, -(midi - 42) / 16), 0.9, 12);
  const gain = 0.17 * Math.pow(vel, 1.35) * Math.pow(2, -(midi - 60) / 60);
  for (let k = 1; k <= nP; k++) {
    const fk = f0 * k * Math.sqrt(1 + B * k * k);
    if (fk > 12000) break;
    const amp = gain * Math.pow(k, -1.02) * Math.pow(Math.abs(Math.sin(PI * k * 0.117)) + 0.06, 0.55)
    * Math.exp(-fk / (2300 * bright * (0.45 + vel))) * 2.2;
    const t60 = t60base / (1 + 0.2 * (k - 1));
    const ph0 = rnd() * TAU, dph = (rnd() - 0.5) * 1.1; // 左右声道相位只小幅错开，保证单声道兼容
    for (let c = 0; c < 2; c++) {
      const buf = c ? tr : tl;
      const w = TAU * fk * Math.pow(2, ((c ? 0.42 : -0.42) + (rnd() - 0.5) * 0.3) / 1200) / SR;
      const ph = ph0 + (c ? dph : -dph);
      for (let s = 0; s < 2; s++) {
        const a = amp * (s ? 0.34 : 0.66);
        const r = Math.pow(10, -3 / ((s ? t60 : t60 * 0.24) * SR));
        const c1 = 2 * r * Math.cos(w), c2 = -r * r;
        let y1 = a * Math.sin(ph - w) / r, y2 = a * Math.sin(ph - 2 * w) / (r * r);
        for (let i = 0; i < len; i++) {
          const y = c1 * y1 + c2 * y2;
          y2 = y1;
          y1 = y;
          buf[i] += y;
        }
      }
    }
  }
  // 琴槌软噪
  const thLen = Math.min(len, Math.round(0.03 * SR));
  let lp = 0;
  for (let i = 0; i < thLen; i++) {
    lp += 0.09 * ((rnd() * 2 - 1) - lp);
    const e = Math.exp(-i / (0.006 * SR)) * gain * 1.4;
    tl[i] += lp * e;
    tr[i] += lp * e;
  }
  const att = Math.round(0.0035 * SR);
  for (let i = 0; i < len; i++) {
    let e = i < att ? 0.5 - 0.5 * Math.cos(PI * i / att) : 1;
    if (i > relAt) e *= Math.exp(-(i - relAt) / (rel * 0.32 * SR));
    bus.L[i0 + i] += tl[i] * e * gl;
    bus.R[i0 + i] += tr[i] * e * gr;
  }
}

// ---------- 2.2 弦乐合奏：polyBLEP 锯齿 × 多位“乐手” + 揉弦 + 二阶低通 ----------
function strings(bus, t, dur, midi, vel, o = {}) {
  const players = o.players || 5, att = o.att === undefined ? 0.35 : o.att, rel = o.rel === undefined ? 0.55 : o.rel;
  const width = o.width === undefined ? 0.85 : o.width;
  const i0 = Math.round(t * SR);
  if (i0 >= NS) return;
  const len = Math.min(NS - i0, Math.round((dur + rel) * SR));
  const aN = Math.max(8, att * SR), rAt = dur * SR, rN = Math.max(8, rel * SR);
  const f0 = mtof(midi);
  const rnd = mulberry(Math.round(t * 331) * 17 + midi * 1013 + (o.seed || 0));
  const cut0 = (o.cut || (850 + f0 * 2.4)) * (0.65 + 0.55 * vel);
  const decay = o.decay || 0;
  for (let p = 0; p < players; p++) {
    const det = (rnd() + rnd() - 1) * (o.det || 9);
    const [gl, gr] = panGain(players > 1 ? lerp(-width, width, p / (players - 1)) + (o.pan || 0) : (o.pan || 0));
    const g = 0.055 * vel * (0.85 + rnd() * 0.3) / Math.sqrt(players / 5) * (o.gain || 1);
    const vr = 4.7 + rnd() * 1.1, vd = (o.vib === undefined ? 5.5 : o.vib) * (0.7 + rnd() * 0.6), vp = rnd() * TAU;
    let ph = rnd(), l1 = 0, b1 = 0, dtp = f0 / SR;
    let c = 0.1;
    const late = (rnd() * (o.loose === undefined ? 0.02 : o.loose)) * SR;
    for (let i = 0; i < len; i++) {
      if ((i & 31) === 0) {
        const ts = i / SR;
        const cents = det + vd * Math.sin(TAU * vr * ts + vp) * smooth(0.12, 0.6, ts);
        dtp = f0 * (1 + cents * 0.00057779) / SR;
        let cf = cut0 * (o.swell ? lerp(0.55, 1.25, smooth(0, dur, ts)) : 1);
        if (decay) cf = cut0 * (0.35 + 0.9 * Math.exp(-ts / (decay * 0.6)));
        c = 2 * Math.sin(PI * Math.min(cf, 9000) / SR);
      }
      ph += dtp;
      if (ph >= 1) ph -= 1;
      let s = 2 * ph - 1;
      if (ph < dtp) {
        const x = ph / dtp;
        s -= x + x - x * x - 1;
      } else if (ph > 1 - dtp) {
        const x = (ph - 1) / dtp;
        s -= x * x + x + x + 1;
      }
      // SVF 低通
      l1 += c * b1;
      const hp = s - l1 - 1.25 * b1;
      b1 += c * hp;
      const ii = i - late;
      let e = ii <= 0 ? 0 : ii < aN ? 0.5 - 0.5 * Math.cos(PI * ii / aN) : 1;
      if (decay) e *= Math.exp(-i / (decay * SR));
      if (i > rAt) {
        const k = 1 - (i - rAt) / rN;
        e *= k > 0 ? k * k : 0;
      }
      if (o.trem) e *= 0.72 + 0.28 * Math.sin(TAU * 12.5 * i / SR + p * 1.7);
      if (o.swell) e *= lerp(0.45, 1.1, smooth(0, rAt, i));
      const v = l1 * e * g;
      bus.L[i0 + i] += v * gl;
      bus.R[i0 + i] += v * gr;
    }
  }
}

// ---------- 2.3 竖琴：Karplus-Strong 拨弦 + 水晶泛音 ----------
function harp(bus, t, midi, vel, pan = 0, o = {}) {
  const i0 = Math.round(t * SR);
  if (i0 >= NS) return;
  const f0 = mtof(midi), P = SR / f0;
  const rnd = mulberry(Math.round(t * 1777) * 13 + midi * 3571);
  const t60 = clamp(3.6 * Math.pow(2, -(midi - 52) / 17), 0.55, 4.2) * (o.decay || 1);
  const len = Math.min(NS - i0, Math.round(Math.min(t60 * 0.9, o.maxLen || 2.4) * SR));
  const s = clamp(0.46 - (midi - 55) * 0.0075, 0.14, 0.5);
  let Nd = Math.floor(P - s - 0.12);
  if (Nd < 2) Nd = 2;
  const frac = P - s - Nd; // allpass 小数延时
  const ap = (1 - frac) / (1 + frac);
  const g = Math.pow(10, -3 * P / SR / t60);
  const line = new Float64Array(Nd);
  let lp = 0;
  const ac = clamp(0.28 + vel * 0.4, 0.2, 0.85);
  const ex = new Float64Array(Nd);
  for (let i = 0; i < Nd; i++) {
    lp += ac * ((rnd() * 2 - 1) - lp);
    ex[i] = lp;
  }
  const pk = Math.max(1, Math.round(Nd * 0.23));
  let mean = 0;
  for (let i = 0; i < Nd; i++) {
    line[i] = ex[i] - 0.75 * ex[(i + Nd - pk) % Nd];
    mean += line[i];
  }
  mean /= Nd;
  for (let i = 0; i < Nd; i++) line[i] -= mean;
  const [gl, gr] = panGain(pan);
  const amp = 0.34 * Math.pow(vel, 1.2);
  let idx = 0, x1 = 0, apx = 0, apy = 0, dcx = 0, dcy = 0;
  for (let i = 0; i < len; i++) {
    const x = line[idx];
    const f = g * ((1 - s) * x + s * x1);
    x1 = x;
    const y = ap * f + apx - ap * apy;
    apx = f;
    apy = y;
    line[idx] = y;
    idx = idx + 1 === Nd ? 0 : idx + 1;
    dcy = x - dcx + 0.996 * dcy;
    dcx = x;
    const ts = i / SR;
    let e = i < 40 ? i / 40 : 1;
    if (i > len - 1200) e *= (len - i) / 1200;
    const cr = 0.10 * vel * (Math.sin(TAU * f0 * 2.001 * ts) * Math.exp(-ts / 0.22) + 0.5 * Math.sin(TAU * f0 * 4.003 * ts) * Math.exp(-ts / 0.09));
    const v = (dcy * amp + cr * 0.55) * e;
    bus.L[i0 + i] += v * gl;
    bus.R[i0 + i] += v * gr;
  }
}

// ---------- 2.4 星光铃 / 钢片琴 ----------
function bell(bus, t, midi, vel, pan = 0, o = {}) {
  const i0 = Math.round(t * SR);
  if (i0 >= NS) return;
  const f0 = mtof(midi), len = Math.min(NS - i0, Math.round((o.len || 2.2) * SR));
  const [gl, gr] = panGain(pan);
  const R = [1, 2.0, 3.012, 4.18, 5.43], A = [1, 0.34, 0.18, 0.09, 0.05], D = [0.75, 0.42, 0.26, 0.16, 0.1];
  for (let k = 0; k < R.length; k++) {
    const f = f0 * R[k];
    if (f > 15000) break;
    const r = Math.exp(-1 / (D[k] * (o.decay || 1) * SR)), w = TAU * f / SR;
    const c1 = 2 * r * Math.cos(w), c2 = -r * r, a = 0.085 * vel * A[k];
    let y1 = -a * Math.sin(w) / r, y2 = -a * Math.sin(2 * w) / (r * r);
    for (let i = 0; i < len; i++) {
      const y = c1 * y1 + c2 * y2;
      y2 = y1;
      y1 = y;
      const e = i < 60 ? i / 60 : i > len - 800 ? (len - i) / 800 : 1;
      bus.L[i0 + i] += y * e * gl;
      bus.R[i0 + i] += y * e * gr;
    }
  }
}

// ---------- 2.5 低音 ----------
function subBass(bus, t, dur, midi, vel, o = {}) {
  const i0 = Math.round(t * SR);
  if (i0 >= NS) return;
  const rel = o.rel || 0.09, len = Math.min(NS - i0, Math.round((dur + rel) * SR)), f = mtof(midi);
  for (let i = 0; i < len; i++) {
    const ts = i / SR;
    let e = Math.min(1, ts / (o.att || 0.012));
    if (ts > dur) e *= Math.max(0, 1 - (ts - dur) / rel);
    const p = TAU * f * ts;
    const s = Math.tanh(1.5 * (Math.sin(p) + 0.22 * Math.sin(2 * p) + 0.06 * Math.sin(3 * p)));
    const v = s * e * vel * 0.2;
    bus.L[i0 + i] += v;
    bus.R[i0 + i] += v;
  }
}
function synthBass(bus, t, dur, midi, vel) {
  const i0 = Math.round(t * SR);
  if (i0 >= NS) return;
  const len = Math.min(NS - i0, Math.round((dur + 0.05) * SR)), f = mtof(midi);
  let p1 = 0, p2 = 0.37, l = 0, b = 0;
  for (let i = 0; i < len; i++) {
    const ts = i / SR;
    p1 += f * 1.003 / SR;
    if (p1 >= 1) p1 -= 1;
    p2 += f * 0.997 / SR;
    if (p2 >= 1) p2 -= 1;
    const s = (p1 + p2) - 1;
    const c = 2 * Math.sin(PI * (150 + 950 * vel * Math.exp(-ts / 0.07)) / SR);
    l += c * b;
    b += c * (s - l - 0.8 * b);
    let e = Math.min(1, ts / 0.004) * Math.exp(-ts / 0.32);
    if (ts > dur) e *= Math.max(0, 1 - (ts - dur) / 0.05);
    const v = Math.tanh(l * 1.9) * e * vel * 0.2;
    bus.L[i0 + i] += v;
    bus.R[i0 + i] += v;
  }
}

// ---------- 2.6 电子鼓 + 太鼓 ----------
function kick(bus, t, vel = 1) {
  const i0 = Math.round(t * SR), len = Math.round(0.42 * SR);
  let ph = 0;
  const rnd = mulberry(i0);
  for (let i = 0; i < len; i++) {
    const ts = i / SR, f = 46 + 130 * Math.exp(-ts / 0.026) + 260 * Math.exp(-ts / 0.0045);
    ph += TAU * f / SR;
    const e = Math.exp(-ts / 0.135) * (i > len - 600 ? (len - i) / 600 : 1);
    const v = (Math.tanh(1.9 * Math.sin(ph)) * e + (rnd() - 0.5) * 0.55 * Math.exp(-ts / 0.0026)) * vel * 0.55;
    bus.add(i0 + i, v, v);
  }
}
function snare(bus, t, vel = 1, o = {}) {
  const i0 = Math.round(t * SR), len = Math.round((o.len || 0.3) * SR);
  const rnd = mulberry(i0 + 5);
  let lp = 0, hp1 = 0, hx = 0;
  for (let i = 0; i < len; i++) {
    const ts = i / SR;
    const nl = rnd() * 2 - 1;
    lp += 0.62 * (nl - lp);
    hp1 = 0.86 * (hp1 + lp - hx);
    hx = lp;
    const tone = Math.sin(TAU * 186 * ts) * Math.exp(-ts / 0.055) + 0.5 * Math.sin(TAU * 331 * ts) * Math.exp(-ts / 0.04);
    // 叠一层拍手的三连击
    const cl = (Math.exp(-ts / 0.006) + (ts > 0.011 ? Math.exp(-(ts - 0.011) / 0.006) : 0) + (ts > 0.022 ? Math.exp(-(ts - 0.022) / 0.085) : 0)) * 0.55;
    const tail = i > len - 900 ? (len - i) / 900 : 1;
    const v = (tone * 0.5 + hp1 * (Math.exp(-ts / 0.075) * 0.75 + cl * 0.6)) * vel * 0.4 * tail;
    const w = hp1 * 0.08 * Math.exp(-ts / 0.09) * vel * ((i & 64) ? 1 : -1) * tail;
    bus.add(i0 + i, v + w, v - w);
  }
}
function hat(bus, t, vel = 1, open = false, pan = 0.22) {
  const i0 = Math.round(t * SR), len = Math.round((open ? 0.26 : 0.06) * SR);
  const rnd = mulberry(i0 + 77);
  let x1 = 0, h1 = 0, x2 = 0, h2 = 0;
  const [gl, gr] = panGain(pan);
  for (let i = 0; i < len; i++) {
    const ts = i / SR;
    const x = rnd() * 2 - 1;
    h1 = 0.55 * (h1 + x - x1);
    x1 = x;
    h2 = 0.55 * (h2 + h1 - x2);
    x2 = h1;
    const e = Math.exp(-ts / (open ? 0.085 : 0.016)) * (i > len - 300 ? (len - i) / 300 : 1);
    const v = h2 * e * vel * 0.36;
    bus.add(i0 + i, v * gl, v * gr);
  }
}
function taiko(bus, t, vel = 1, f0 = 62, pan = 0) {
  const i0 = Math.round(t * SR), len = Math.round(1.1 * SR);
  let ph = 0, lp = 0;
  const rnd = mulberry(i0 + 99);
  const [gl, gr] = panGain(pan);
  for (let i = 0; i < len; i++) {
    const ts = i / SR;
    ph += TAU * (f0 + f0 * 0.75 * Math.exp(-ts / 0.03)) / SR;
    lp += 0.16 * ((rnd() * 2 - 1) - lp);
    const v = (Math.sin(ph) * Math.exp(-ts / 0.24) + 0.35 * Math.sin(ph * 1.59) * Math.exp(-ts / 0.1) + lp * 1.2 * Math.exp(-ts / 0.02)) * vel * 0.42 * (i > len - 2000 ? (len - i) / 2000 : 1);
    bus.add(i0 + i, v * gl, v * gr);
  }
}
function cymbal(bus, t, vel = 1, len = 2.2, reverse = false) {
  const Nn = Math.round(len * SR), i0 = Math.round(t * SR);
  const rL = mulberry(i0 + 3), rR = mulberry(i0 + 4);
  let a1 = 0, b1 = 0, a2 = 0, b2 = 0;
  const FM = [2413, 3187, 4219, 5411, 6733, 8117];
  for (let i = 0; i < Nn; i++) {
    const ts = i / SR;
    let m = 0;
    for (let k = 0; k < FM.length; k++) m += Math.sin(TAU * FM[k] * ts + 2.2 * Math.sin(TAU * FM[k] * 0.723 * ts));
    const xL = (rL() * 2 - 1) + m * 0.1, xR = (rR() * 2 - 1) + m * 0.1;
    a1 = 0.8 * (a1 + xL - b1);
    b1 = xL;
    a2 = 0.8 * (a2 + xR - b2);
    b2 = xR;
    const pos = reverse ? (Nn - i) / SR : ts;
    const e = Math.exp(-pos / (len * 0.24)) * (reverse ? Math.min(1, pos / 0.006) : Math.min(1, ts / 0.002)) * (!reverse && i > Nn - 3000 ? (Nn - i) / 3000 : 1) * (reverse && i < 3000 ? i / 3000 : 1);
    bus.add(i0 + i, a1 * e * vel * 0.15, a2 * e * vel * 0.15);
  }
}

// ---------- 2.7 预告片音效：冲击 / 掠过 / 上升 / 低吼铜管 / 雷击 / 水泡 ----------
function impact(bus, t, vel = 1, o = {}) {
  const i0 = Math.round(t * SR), len = Math.round((o.len || 1.8) * SR);
  let ph = 0, lp = 0, lp2 = 0;
  const rnd = mulberry(i0 + 41);
  for (let i = 0; i < len; i++) {
    const ts = i / SR;
    ph += TAU * (30 + 62 * Math.exp(-ts / 0.16)) / SR;
    lp += (0.02 + 0.3 * Math.exp(-ts / 0.05)) * ((rnd() * 2 - 1) - lp);
    lp2 += 0.35 * (lp - lp2);
    const v = (Math.tanh(1.7 * Math.sin(ph)) * Math.exp(-ts / (0.36 * (o.tail || 1))) * 0.62 + lp2 * 1.5 * Math.exp(-ts / 0.18)) * vel * 0.5 * (i > len - 3000 ? (len - i) / 3000 : 1) * Math.min(1, i / 30);
    bus.add(i0 + i, v, v);
  }
}
function whoosh(bus, t, dur, vel = 1, p0 = -0.8, p1 = 0.8, f0 = 350, f1 = 3200) {
  const i0 = Math.round(t * SR), len = Math.round(dur * SR);
  const rnd = mulberry(i0 + 23);
  let l = 0, b = 0;
  for (let i = 0; i < len; i++) {
    const k = i / len, e = Math.pow(Math.sin(PI * Math.pow(k, 0.75)), 2.2);
    const fc = f0 + (f1 - f0) * Math.pow(Math.sin(PI * k), 1.5);
    const c = 2 * Math.sin(PI * fc / SR);
    l += c * b;
    const h = (rnd() * 2 - 1) - l - 0.7 * b;
    b += c * h;
    const [gl, gr] = panGain(lerp(p0, p1, k));
    const v = b * e * vel * 0.26;
    bus.add(i0 + i, v * gl, v * gr);
  }
}
function riser(bus, t, dur, vel = 1, m0 = 48, m1 = 72) {
  const i0 = Math.round(t * SR), len = Math.round(dur * SR);
  const rL = mulberry(i0 + 8), rR = mulberry(i0 + 9);
  let l1 = 0, b1 = 0, l2 = 0, b2 = 0, ph = 0, ph2 = 0;
  for (let i = 0; i < len; i++) {
    const k = i / len, e = Math.pow(k, 2.1) * (i > len - 260 ? (len - i) / 260 : 1);
    const c = 2 * Math.sin(PI * (280 * Math.pow(28, k)) / SR);
    l1 += c * b1;
    b1 += c * ((rL() * 2 - 1) - l1 - 0.6 * b1);
    l2 += c * b2;
    b2 += c * ((rR() * 2 - 1) - l2 - 0.6 * b2);
    const f = mtof(lerp(m0, m1, k * k));
    ph += f / SR;
    if (ph >= 1) ph -= 1;
    ph2 += f * 1.006 / SR;
    if (ph2 >= 1) ph2 -= 1;
    const gate = 0.7 + 0.3 * Math.sin(TAU * lerp(4, 15, k) * k * dur);
    const tone = ((ph + ph2) - 1) * 0.16 * gate;
    bus.add(i0 + i, (b1 * 0.22 + tone * 0.45) * e * vel, (b2 * 0.22 + tone * 0.45) * e * vel);
  }
}
function braam(bus, t, dur, midi, vel = 1) {
  const i0 = Math.round(t * SR), len = Math.min(NS - i0, Math.round(dur * SR));
  const V = [[0, 0], [0, 7], [0, -8], [7, 4], [12, -5], [12, 6]];
  for (let k = 0; k < V.length; k++) {
    const f = mtof(midi + V[k][0]) * Math.pow(2, V[k][1] / 1200);
    const rnd = mulberry(i0 + k * 31);
    let ph = rnd(), l = 0, b = 0;
    const [gl, gr] = panGain((k / 5 - 0.5) * 1.3);
    for (let i = 0; i < len; i++) {
      const ts = i / SR;
      const dt = f * (1 - 0.018 * Math.exp(-ts / 0.07)) / SR;
      ph += dt;
      if (ph >= 1) ph -= 1;
      let s = 2 * ph - 1;
      if (ph < dt) {
        const x = ph / dt;
        s -= x + x - x * x - 1;
      } else if (ph > 1 - dt) {
        const x = (ph - 1) / dt;
        s -= x * x + x + x + 1;
      }
      const c = 2 * Math.sin(PI * (180 + 1500 * Math.min(1, ts / 0.05) * Math.exp(-ts / (dur * 0.38))) / SR);
      l += c * b;
      b += c * (s - l - 0.75 * b);
      const e = Math.min(1, ts / 0.018) * Math.exp(-ts / (dur * 0.42)) * (i > len - 4000 ? (len - i) / 4000 : 1);
      const v = Math.tanh(l * 1.6) * e * vel * 0.1;
      bus.L[i0 + i] += v * gl;
      bus.R[i0 + i] += v * gr;
    }
  }
}
function thunder(bus, t, vel = 1) {
  const i0 = Math.round(t * SR), len = Math.round(1.5 * SR);
  const rL = mulberry(i0 + 61), rR = mulberry(i0 + 62);
  let a = 0, b = 0, c = 0, d = 0;
  for (let i = 0; i < len; i++) {
    const ts = i / SR;
    const xL = rL() * 2 - 1, xR = rR() * 2 - 1;
    const k = 0.04 + 0.75 * Math.exp(-ts / 0.045);
    a += k * (xL - a);
    b += k * (xR - b);
    c += 0.02 * (xL - c);
    d += 0.02 * (xR - d);
    const crack = Math.exp(-ts / 0.04) + 0.5 * (ts > 0.055 ? Math.exp(-(ts - 0.055) / 0.03) : 0) + 0.35 * (ts > 0.12 ? Math.exp(-(ts - 0.12) / 0.06) : 0);
    const rum = Math.exp(-ts / 0.42) * 2.4 * Math.min(1, ts / 0.03), fade = i > len - 3000 ? (len - i) / 3000 : 1;
    bus.add(i0 + i, (a * crack * 0.5 + c * rum) * vel * 0.42 * fade, (b * crack * 0.5 + d * rum) * vel * 0.42 * fade);
  }
}
function bubbles(bus, t, dur, count, vel) {
  const rnd = mulberry(Math.round(t * 100) + 5);
  for (let k = 0; k < count; k++) {
    const tt = t + Math.pow(rnd(), 0.8) * dur, f = 420 + rnd() * 1100, l = 0.04 + rnd() * 0.05, i0 = Math.round(tt * SR), len = Math.round(l * SR);
    const [gl, gr] = panGain(rnd() * 1.6 - 0.8);
    let ph = 0;
    const a = vel * (0.4 + rnd() * 0.6) * 0.05;
    for (let i = 0; i < len; i++) {
      const q = i / len;
      ph += TAU * f * (1 + q * 0.9) / SR;
      const v = Math.sin(ph) * Math.sin(PI * q) * a;
      bus.add(i0 + i, v * gl, v * gr);
    }
  }
}

// ---------- 2.8 FFT 卷积混响 ----------
function fft(re, im, inv) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const h = len >> 1, ang = (inv ? TAU : -TAU) / len;
    const cr = new Float64Array(h), ci = new Float64Array(h);
    for (let k = 0; k < h; k++) {
      cr[k] = Math.cos(ang * k);
      ci[k] = Math.sin(ang * k);
    }
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < h; k++) {
        const a = i + k, b = a + h, xr = re[b] * cr[k] - im[b] * ci[k], xi = re[b] * ci[k] + im[b] * cr[k];
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
  if (inv) for (let i = 0; i < N; i++) {
    re[i] /= N;
    im[i] /= N;
  }
}
function hallIR(seed, t60lo, t60mid, t60hi, pre) {
  const len = Math.round(3.4 * SR), ir = new Float64Array(len), rnd = mulberry(seed);
  let l = 0, m = 0;
  const p = Math.round(pre * SR);
  for (let i = p; i < len; i++) {
    const ts = (i - p) / SR, x = rnd() * 2 - 1;
    l += 0.055 * (x - l);
    m += 0.45 * (x - m);
    const lo = l, mid = m - l, hi = x - m;
    const build = Math.min(1, ts / 0.022);
    ir[i] = build * (lo * 2.0 * Math.pow(10, -3 * ts / t60lo) + mid * 1.0 * Math.pow(10, -3 * ts / t60mid) + hi * 0.5 * Math.pow(10, -3 * ts / t60hi));
  }
  for (let k = 0; k < 14; k++) {
    const at = Math.round((0.009 + rnd() * 0.075) * SR);
    ir[at] += (rnd() < 0.5 ? -1 : 1) * 3.2 * Math.exp(-at / (0.05 * SR));
  }
  let e = 0;
  for (let i = 0; i < len; i++) e += ir[i] * ir[i];
  const g = 1 / Math.sqrt(e);
  for (let i = 0; i < len; i++) ir[i] *= g;
  return ir;
}
function reverbWet(sendL, sendR) {
  let N = 1;
  while (N < NS + 3.4 * SR) N <<= 1;
  const sr = new Float64Array(N), si = new Float64Array(N);
  for (let i = 0; i < NS; i++) {
    sr[i] = sendL[i];
    si[i] = sendR[i];
  }
  fft(sr, si, false);
  const wetL = new Float32Array(NS), wetR = new Float32Array(NS);
  [[hallIR(1201, 2.7, 2.3, 1.15, 0.018), false], [hallIR(7703, 2.5, 2.1, 1.0, 0.027), true]].forEach(([ir, cross]) => {
    const hr = new Float64Array(N), hi = new Float64Array(N);
    hr.set(ir);
    fft(hr, hi, false);
    const pr = new Float64Array(N), pi = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      pr[i] = sr[i] * hr[i] - si[i] * hi[i];
      pi[i] = sr[i] * hi[i] + si[i] * hr[i];
    }
    fft(pr, pi, true);
    for (let i = 0; i < NS; i++) {
      if (cross) {
        wetL[i] += 0.62 * pi[i];
        wetR[i] += 0.62 * pr[i];
      } else {
        wetL[i] += pr[i];
        wetR[i] += pi[i];
      }
    }
  });
  return [wetL, wetR];
}

// ---------- 2.9 BS.1770 响度（K 加权 + 门限）----------
function lufs(L, R, from = 0, to = NS) {
  const f1 = { b: [1.5308412300498355, -2.6509799951536985, 1.1690790799210682], a: [-1.6636551132560204, 0.7125954280732254] };
  const f2 = { b: [1, -2, 1], a: [-1.9891696736297957, 0.9891990357870394] };
  const run = (x) => {
    const y = new Float64Array(to - from);
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0;
    for (let i = from; i < to; i++) {
      const s = x[i], o = f1.b[0] * s + a1;
      a1 = f1.b[1] * s - f1.a[0] * o + a2;
      a2 = f1.b[2] * s - f1.a[1] * o;
      const q = f2.b[0] * o + b1;
      b1 = f2.b[1] * o - f2.a[0] * q + b2;
      b2 = f2.b[2] * o - f2.a[1] * q;
      y[i - from] = q;
    }
    return y;
  };
  const a = run(L), b = run(R), blk = Math.round(0.4 * SR), hop = Math.round(0.1 * SR), z = [];
  for (let s = 0; s + blk <= a.length; s += hop) {
    let e = 0;
    for (let i = s; i < s + blk; i++) e += a[i] * a[i] + b[i] * b[i];
    z.push(e / blk);
  }
  const lk = (e) => -0.691 + 10 * Math.log10(e + 1e-12);
  let g = z.filter((e) => lk(e) > -70);
  if (!g.length) return -99;
  const th = lk(g.reduce((x, y) => x + y, 0) / g.length) - 10;
  g = g.filter((e) => lk(e) > th);
  return lk(g.reduce((x, y) => x + y, 0) / g.length);
}

// ---------- 2.10 作曲 ----------
function composeScore() {
  const bus = {};
  ['piano', 'str', 'lead', 'spic', 'choir', 'harp', 'bell', 'bass', 'drum', 'perc', 'fx'].forEach((k) => {
    bus[k] = new Bus(k);
  });
  const T = (beat) => beat * BEAT;
  const hum = mulberry(20261130);
  const P = (beat, note, len, vel, o) => piano(bus.piano, T(beat) + (o && o.tight ? 0 : (hum() - 0.5) * 0.006), n(note), T(len), clamp(vel + (hum() - 0.5) * 0.05, 0.1, 1), o || {});
  const pad = (beat, len, notes, vel, o) => notes.forEach((x, i) => strings(bus.str, T(beat), T(len), n(x), vel * (i === 0 ? 1 : 0.9), Object.assign({ seed: i * 77 }, o)));
  const violin = (beat, len, note, vel, o) => strings(bus.lead, T(beat), T(len) * 0.97, n(note), vel, Object.assign({ players: 7, att: 0.09, rel: 0.22, vib: 8, det: 8, cut: 3400, width: 0.6, loose: 0.012 }, o));
  const choir = (beat, len, notes, vel, o) => notes.forEach((x, i) => strings(bus.choir, T(beat), T(len), n(x), vel, Object.assign({ players: 6, att: 0.28, rel: 0.6, vib: 11, det: 13, cut: 2600, width: 0.95, seed: 500 + i * 33 }, o)));
  const spic = (beat, note, vel) => strings(bus.spic, T(beat), 0.2, n(note), vel, { players: 4, att: 0.006, rel: 0.12, decay: 0.12, vib: 0, det: 7, cut: 4200, width: 0.7, loose: 0.006 });
  const arp = (beat, step, notes, vel, len) => notes.forEach((x, i) => P(beat + i * step, x, len || 1.6, vel * (i === 0 ? 1.12 : i % 4 === 0 ? 1.02 : 0.9), { pan: -0.12 }));
  const harpRun = (beat, step, notes, vel) => notes.forEach((x, i) => harp(bus.harp, T(beat + i * step), n(x), vel * (i % 4 === 0 ? 1.15 : 0.9), Math.sin((beat + i * step) * 1.7) * 0.6));

  // ======== A. 片头 0–4s（拍 0–8）：星空、悬念、标题 ========
  subBass(bus.bass, 0, 3.9, n('A1'), 0.34, { att: 1.2, rel: 0.3 });
  pad(0, 4, ['A2', 'E3', 'B3', 'C4', 'G4'], 0.5, { att: 1.0, rel: 0.8, swell: true, cut: 1500 });
  pad(4, 2, ['F2', 'C3', 'A3', 'E4', 'G4'], 0.62, { att: 0.3, rel: 0.5, cut: 1900 });
  pad(6, 2, ['G2', 'D3', 'G3', 'C4', 'D4'], 0.7, { att: 0.2, rel: 0.12, swell: true, cut: 2500 });
  [[0, 'A2', 0.42, 4], [0, 'E3', 0.36, 4], [0.5, 'B4', 0.44, 2], [1, 'C5', 0.46, 2], [1.5, 'E5', 0.5, 2], [2, 'G5', 0.56, 2.4], [2.5, 'B5', 0.44, 1.5], [3, 'E5', 0.42, 1.4], [3.5, 'G5', 0.44, 1.2]].forEach(([b, x, v, l]) => P(b, x, l, v));
  [['E6', 0.75], ['B6', 1], ['G6', 1.25], ['E7', 1.5]].forEach(([x, b], i) => bell(bus.bell, T(b), n(x), 0.5 - i * 0.04, i % 2 ? 0.5 : -0.5));
  // 2.0s 主角闪切、2.5s 黑猫闪切、3.0/3.25/3.5 连切、4.0 落地
  [['F2', 'C3', 'F3'], ['F2', 'C3', 'F3']].forEach((c, i) => c.forEach((x) => P(4 + i, x, 0.9, 0.72, { tight: true })));
  ['A4', 'C5', 'E5'].forEach((x) => P(4, x, 0.8, 0.66, { tight: true }));
  ['A4', 'D5', 'F5'].forEach((x) => P(5, x, 0.8, 0.68, { tight: true }));
  ['G2', 'G3'].forEach((x) => P(6, x, 1.6, 0.74, { tight: true }));
  [['G4', 6], ['C5', 6.25], ['D5', 6.5], ['G5', 6.75], ['B4', 7], ['D5', 7.25], ['G5', 7.5], ['B5', 7.75]].forEach(([x, b]) => P(b, x, 0.6, 0.6 + (b - 6) * 0.1));
  taiko(bus.perc, T(4), 0.9, 58);
  taiko(bus.perc, T(5), 0.95, 54);
  taiko(bus.perc, T(6), 0.8, 66, -0.3);
  taiko(bus.perc, T(6.5), 0.85, 62, 0.3);
  [7, 7.25, 7.5, 7.625, 7.75, 7.875].forEach((b, i) => taiko(bus.perc, T(b), 0.5 + i * 0.09, 72, i % 2 ? 0.35 : -0.35));
  impact(bus.fx, T(4), 0.75, { len: 0.9, tail: 0.6 });
  impact(bus.fx, T(5), 0.8, { len: 0.9, tail: 0.6 });
  whoosh(bus.fx, 1.62, 0.5, 0.9, -0.6, 0.6);
  whoosh(bus.fx, 2.95, 0.22, 0.7, 0.7, -0.7, 600, 4200);
  whoosh(bus.fx, 3.2, 0.22, 0.7, -0.7, 0.7, 600, 4200);
  riser(bus.fx, 2.9, 1.1, 0.75, 55, 79);
  cymbal(bus.fx, 2.8, 0.75, 1.2, true);

  // ======== B. 第一关 4–14s（拍 8–28）：黄金夕阳主题 ========
  const bassB = [[8, 4, 'C2'], [12, 4, 'B1'], [16, 4, 'A1'], [20, 4, 'F1'], [24, 2, 'D2'], [26, 2, 'G1']];
  bassB.forEach(([b, l, x]) => subBass(bus.bass, T(b), T(l) - 0.06, n(x), 0.46, { att: 0.03 }));
  arp(8, 0.5, ['C3', 'G3', 'C4', 'E4', 'G4', 'E4', 'C4', 'G3'], 0.5);
  arp(12, 0.5, ['B2', 'G3', 'D4', 'G4', 'B4', 'G4', 'D4', 'G3'], 0.5);
  arp(16, 0.5, ['A2', 'E3', 'A3', 'C4', 'G4', 'C4', 'A3', 'E3'], 0.53);
  arp(20, 0.5, ['F2', 'C3', 'F3', 'A3', 'E4', 'A3', 'F3', 'C4'], 0.57);
  arp(24, 0.5, ['D3', 'A3', 'C4', 'F4'], 0.58);
  arp(26, 0.5, ['G2', 'D3', 'G3', 'C4'], 0.62, 1.0);
  ['G2', 'C2', 'C3'].forEach((x) => P(8, x, 3.2, x === 'G2' ? 0.4 : 0.62, { tight: true }));
  // 主旋律「星辰动机」E–D–E–G：钢琴独奏，后半八度叠加 + 小提琴
  const melB = [
    [8, 1.5, 'E5', 0.78], [9.5, 0.5, 'D5', 0.62], [10, 0.5, 'E5', 0.68], [10.5, 1.5, 'G5', 0.8],
    [12, 1.5, 'D5', 0.74], [13.5, 0.5, 'C5', 0.6], [14, 0.5, 'D5', 0.68], [14.5, 1, 'B5', 0.82], [15.5, 0.5, 'G5', 0.68],
    [16, 1.5, 'A5', 0.8], [17.5, 0.5, 'G5', 0.64], [18, 0.5, 'A5', 0.72], [18.5, 1.5, 'C6', 0.84],
    [20, 1, 'A5', 0.82], [21, 0.5, 'C6', 0.78], [21.5, 1.5, 'E6', 0.9], [23, 0.5, 'D6', 0.76], [23.5, 0.5, 'C6', 0.72],
    [24, 1, 'D6', 0.86], [25, 0.5, 'C6', 0.74], [25.5, 0.5, 'A5', 0.72], [26, 0.5, 'G5', 0.74], [26.5, 0.5, 'A5', 0.78], [27, 0.5, 'B5', 0.84], [27.5, 0.5, 'D6', 0.9],
  ];
  melB.forEach(([b, l, x, v]) => {
    P(b, x, l * 1.15, v, { bright: 1.25, pan: 0.08 });
    if (b >= 16) piano(bus.piano, T(b), n(x) - 12, T(l) * 1.1, v * 0.62, { pan: 0.08 });
    if (b >= 12) violin(b, l, x, b >= 20 ? 0.82 : 0.45, { cut: b >= 20 ? 3800 : 2600 });
    if (b >= 20) violin(b, l, x.replace(/(\d)$/, (d) => String(+d - 1)), 0.6, { seed: 9, cut: 2800 });
  });
  pad(8, 4, ['C3', 'G3', 'D4', 'E4'], 0.52, { att: 0.25, cut: 1900 });
  pad(12, 4, ['B2', 'G3', 'D4', 'G4'], 0.55, { att: 0.3, cut: 2000 });
  pad(16, 4, ['A2', 'E3', 'C4', 'G4'], 0.62, { att: 0.3, cut: 2300, swell: true });
  pad(20, 4, ['F2', 'C3', 'A3', 'E4', 'G4'], 0.8, { att: 0.16, cut: 3000 });
  pad(24, 2, ['D3', 'A3', 'F4', 'C5'], 0.82, { att: 0.16, cut: 3100 });
  pad(26, 1, ['G2', 'D3', 'C4', 'G4'], 0.86, { att: 0.1, rel: 0.2, cut: 3300 });
  pad(27, 0.9, ['G2', 'D3', 'B3', 'G4'], 0.95, { att: 0.08, rel: 0.08, cut: 3800, swell: true });
  choir(20, 4, ['A3', 'C4', 'E4', 'A4'], 0.55);
  choir(24, 2, ['A3', 'D4', 'F4', 'A4'], 0.58);
  choir(26, 1.85, ['G3', 'D4', 'G4', 'B4'], 0.68, { swell: true, rel: 0.1 });
  // 8s 起加入轻断奏弦乐，给后半程镜头一点推力
  [[16, ['A3', 'E4', 'C5']], [20, ['F3', 'C4', 'A4']], [24, ['D4', 'A4', 'F5']], [26, ['G3', 'D4', 'B4']]].forEach(([b, c]) => {
    const L2 = b >= 24 ? 2 : 4;
    for (let k = 0; k < L2 * 4; k++) strings(bus.spic, T(b + k * 0.25), 0.16, n(c[[0, 1, 2, 1][k % 4]]), k % 4 === 0 ? 0.62 : 0.42, { players: 4, att: 0.006, rel: 0.1, decay: 0.11, vib: 0, det: 7, cut: 2800, width: 0.75, loose: 0.006, seed: k });
  });
  // 轻打击：随镜头卡点推进
  [[8, 0.95], [12, 0.7], [14, 0.8], [16, 0.72], [18, 0.95], [20, 1.0], [22, 0.6], [24, 0.8], [25, 0.55], [26, 0.75]].forEach(([b, v]) => taiko(bus.perc, T(b), v, 60));
  for (let b = 16; b < 26; b += 0.5) hat(bus.perc, T(b), 0.22 + (b % 1 ? 0.16 : 0) + (b - 16) * 0.012, false, b % 1 ? 0.3 : -0.2);
  for (let i = 0; i < 16; i++) taiko(bus.perc, T(26 + i * 0.115), 0.22 + i * 0.045, 84 - i, i % 2 ? 0.4 : -0.4);
  [['C6', 8], ['G6', 8.25], ['E7', 8.5], ['E6', 14], ['A6', 14.25], ['C7', 14.5], ['E7', 14.75], ['C6', 18], ['E6', 18.125], ['G6', 18.25], ['C7', 18.375], ['E7', 18.5], ['F6', 20], ['A6', 20.25], ['C7', 20.5], ['E7', 20.75]].forEach(([x, b], i) => bell(bus.bell, T(b), n(x), 0.46, i % 2 ? 0.55 : -0.55));
  impact(bus.fx, T(8), 1.0);
  cymbal(bus.fx, T(8), 0.62, 2.0);
  impact(bus.fx, T(14), 0.7, { len: 1.0, tail: 0.7 });
  impact(bus.fx, T(18), 0.85, { len: 1.4 });
  cymbal(bus.fx, T(18), 0.42, 1.6);
  impact(bus.fx, T(20), 0.95);
  cymbal(bus.fx, T(20), 0.6, 2.2);
  [[10.6, 0.5, -0.7, 0.7], [12.6, 0.5, 0.7, -0.7], [13.55, 0.45, -0.5, 0.5], [15.7, 0.36, 0.6, -0.6], [16.7, 0.36, -0.6, 0.6], [19.4, 0.6, -0.8, 0.8], [22.6, 0.55, 0.8, -0.8], [25.6, 0.5, -0.6, 0.6]].forEach(([b, l, a, c]) => whoosh(bus.fx, T(b), l, 0.85, a, c));
  riser(bus.fx, 12.7, 1.27, 1.0, 55, 84);
  cymbal(bus.fx, 12.5, 0.95, 1.47, true);

  // ======== C. 第二关 14–25s（拍 28–50）：深海决战 ========
  const chC = [
    [28, 4, 'C2', ['C3', 'G3', 'Eb4', 'G4'], ['C4', 'Eb4', 'G4', 'C5']],
    [32, 4, 'Ab1', ['Ab2', 'Eb3', 'C4', 'Eb4'], ['Ab3', 'C4', 'Eb4', 'Ab4']],
    [36, 4, 'Eb2', ['Eb3', 'Bb3', 'G4', 'Bb4'], ['Bb3', 'Eb4', 'G4', 'Bb4']],
    [40, 4, 'Bb1', ['Bb2', 'F3', 'D4', 'F4'], ['Bb3', 'D4', 'F4', 'Bb4']],
    [44, 2, 'Ab1', ['Ab2', 'Eb3', 'C4', 'Eb4'], ['C4', 'Eb4', 'Ab4', 'C5']],
    [46, 2, 'Bb1', ['Bb2', 'F3', 'D4', 'F4'], ['D4', 'F4', 'Bb4', 'D5']],
  ];
  const arpC = {
    28: ['C4', 'Eb4', 'G4', 'C5', 'Eb5', 'G5', 'C6', 'Eb6', 'G6', 'Eb6', 'C6', 'G5', 'Eb5', 'C5', 'G4', 'Eb4'],
    32: ['Ab3', 'C4', 'Eb4', 'Ab4', 'C5', 'Eb5', 'Ab5', 'C6', 'Eb6', 'C6', 'Ab5', 'Eb5', 'C5', 'Ab4', 'Eb4', 'C4'],
    36: ['Eb4', 'G4', 'Bb4', 'Eb5', 'G5', 'Bb5', 'Eb6', 'G6', 'Bb6', 'G6', 'Eb6', 'Bb5', 'G5', 'Eb5', 'Bb4', 'G4'],
    40: ['Bb3', 'D4', 'F4', 'Bb4', 'D5', 'F5', 'Bb5', 'D6', 'F6', 'D6', 'Bb5', 'F5', 'D5', 'Bb4', 'F4', 'D4'],
    44: ['Ab3', 'C4', 'Eb4', 'Ab4', 'C5', 'Eb5', 'Ab5', 'C6'], 46: ['Bb3', 'D4', 'F4', 'Bb4', 'D5', 'F5', 'Bb5', 'D6'],
  };
  chC.forEach(([b, l, root, pd, ch]) => {
    pad(b, l, pd, 0.86, { att: 0.06, rel: 0.35, cut: 3000 });
    choir(b, l, ch, b >= 36 ? 0.8 : 0.62, { att: b === 28 ? 0.04 : 0.16, rel: 0.4 });
    harpRun(b, 0.25, arpC[b], 0.82);
    const r = n(root);
    subBass(bus.bass, T(b), T(l) - 0.04, r, 0.42, { att: 0.008 });
    for (let k = 0; k < l * 2; k++) synthBass(bus.bass, T(b + k * 0.5), 0.2, r + (k % 4 === 3 ? 12 : 0) + 12, k % 2 ? 0.62 : 0.85);
    // 断奏弦乐固定音型
    const rr = pd.map(n);
    const pat = [0, 0, 1, 0, 2, 0, 1, 0];
    for (let k = 0; k < l * 4; k++) {
      const m = rr[pat[k % 8]] + (k % 8 === 4 ? 0 : 0);
      strings(bus.spic, T(b + k * 0.25), 0.16, m + (pat[k % 8] === 0 ? 12 : 0), (k % 4 === 0 ? 0.95 : 0.62), { players: 4, att: 0.006, rel: 0.1, decay: 0.11, vib: 0, det: 7, cut: 3600, width: 0.75, loose: 0.005, seed: k });
    }
  });
  // 决战主旋律：同一「星辰动机」的小调变奏
  const melC = [
    [28, 1.5, 'Eb5', 0.95], [29.5, 0.5, 'D5', 0.8], [30, 0.5, 'Eb5', 0.85], [30.5, 1.5, 'G5', 1],
    [32, 1.5, 'C6', 0.95], [33.5, 0.5, 'Bb5', 0.8], [34, 0.5, 'C6', 0.85], [34.5, 1.5, 'Eb6', 1],
    [36, 1.5, 'Bb5', 0.95], [37.5, 0.5, 'G5', 0.82], [38, 0.5, 'Bb5', 0.88], [38.5, 1, 'Eb6', 1], [39.5, 0.5, 'D6', 0.9],
    [40, 1.5, 'D6', 0.95], [41.5, 0.5, 'C6', 0.85], [42, 0.5, 'D6', 0.9], [42.5, 1.5, 'F6', 1],
    [44, 1, 'Eb6', 1], [45, 0.5, 'C6', 0.9], [45.5, 0.5, 'Eb6', 0.95], [46, 1, 'F6', 1], [47, 0.5, 'D6', 0.95], [47.5, 0.5, 'F6', 1],
  ];
  melC.forEach(([b, l, x, v]) => {
    violin(b, l, x, v, { cut: 4400, att: 0.05 });
    violin(b, l, x.replace(/(\d)$/, (d) => String(+d - 1)), v * 0.85, { seed: 21, cut: 3200, att: 0.05 });
    piano(bus.piano, T(b), n(x), T(l) * 1.1, v * 0.8, { bright: 1.9, pan: 0.1 });
    bell(bus.bell, T(b), n(x) + 12, 0.26 * v, 0.25, { len: 1.1, decay: 0.7 });
  });
  // 鼓组：14–18 半拍重拍 → 18–22 四踩 → 22–24 加花 → 24–25 断拍留白
  braam(bus.fx, T(28), 2.3, n('C2'), 1.15);
  impact(bus.fx, T(28), 1.25, { len: 2.4, tail: 1.3 });
  cymbal(bus.fx, T(28), 0.95, 2.6);
  bubbles(bus.fx, 14.0, 1.6, 60, 1.0);
  [28, 32].forEach((b) => {
    [0, 0.75, 1.5, 2.75, 3.25].forEach((k) => kick(bus.drum, T(b + k), k === 0 ? 1 : 0.8));
    snare(bus.drum, T(b + 2), 1.0);
    snare(bus.drum, T(b + 3.75), 0.35);
    for (let k = 0; k < 8; k++) hat(bus.drum, T(b + k * 0.5), k % 2 ? 0.75 : 0.5);
    hat(bus.drum, T(b + 3.5), 0.6, true);
  });
  for (let k = 0; k < 6; k++) hat(bus.drum, T(35 + k / 6), 0.45 + k * 0.05, false, -0.2);
  [34.5, 35, 35.25, 35.5, 35.75].forEach((b, i) => taiko(bus.perc, T(b), 0.6 + i * 0.1, 88 - i * 7, i % 2 ? 0.4 : -0.4));
  [36, 40].forEach((b) => {
    for (let k = 0; k < 4; k++) {
      kick(bus.drum, T(b + k), 1);
      hat(bus.drum, T(b + k + 0.5), 0.85, true);
      hat(bus.drum, T(b + k), 0.45);
      hat(bus.drum, T(b + k + 0.25), 0.4, false, -0.25);
      hat(bus.drum, T(b + k + 0.75), 0.5, false, -0.25);
    }
    snare(bus.drum, T(b + 1), 1.0);
    snare(bus.drum, T(b + 3), 1.0);
    kick(bus.drum, T(b + 2.75), 0.6);
  });
  [39.5, 39.75].forEach((b) => snare(bus.drum, T(b), 0.5));
  [43, 43.25, 43.5, 43.75].forEach((b, i) => {
    snare(bus.drum, T(b), 0.5 + i * 0.14);
    taiko(bus.perc, T(b), 0.75, 92 - i * 9, i % 2 ? 0.4 : -0.4);
  });
  braam(bus.fx, T(36), 1.5, n('Eb2'), 0.75);
  impact(bus.fx, T(36), 0.8);
  cymbal(bus.fx, T(36), 0.7, 2.0);
  cymbal(bus.fx, T(40), 0.5, 1.8);
  braam(bus.fx, T(44), 1.6, n('Ab1'), 1.0);
  impact(bus.fx, T(44), 1.1);
  cymbal(bus.fx, T(44), 0.85, 2.0);
  [44, 45, 46, 47].forEach((b) => kick(bus.drum, T(b), 1));
  [44.5, 45.5, 46.5, 46.75, 47.25].forEach((b) => kick(bus.drum, T(b), 0.75));
  [45, 47].forEach((b) => snare(bus.drum, T(b), 1));
  for (let k = 0; k < 8; k++) snare(bus.drum, T(46 + k * 0.25), 0.22 + k * 0.07);
  for (let k = 0; k < 8; k++) hat(bus.drum, T(44 + k * 0.5), 0.7, k % 2 === 1);
  [46, 46.5, 47, 47.5].forEach((b, i) => thunder(bus.fx, T(b), 0.5 + i * 0.12));
  // 24–25s：断拍，心跳 + 雷击 + 竖琴上行刮奏 + 颤弓
  pad(48, 1.9, ['Bb2', 'F3', 'C4', 'F4'], 0.55, { att: 0.05, rel: 0.08, cut: 2000, trem: true, swell: true });
  violin(48, 1.9, 'F6', 0.6, { trem: true, swell: true, att: 0.1, rel: 0.05 });
  choir(48, 1.85, ['D4', 'F4', 'Bb4'], 0.5, { swell: true, rel: 0.06 });
  kick(bus.drum, T(48), 0.85);
  kick(bus.drum, T(48.28), 0.5);
  thunder(bus.fx, T(49), 1.35);
  impact(bus.fx, T(49), 0.95, { len: 0.9, tail: 0.6 });
  ['Bb4', 'C5', 'D5', 'Eb5', 'F5', 'G5', 'Ab5', 'Bb5', 'C6', 'D6', 'Eb6', 'F6', 'G6', 'Ab6', 'Bb6', 'C7'].forEach((x, i) => harp(bus.harp, T(48.9 + i * 0.068), n(x), 0.4 + i * 0.03, -0.7 + i * 0.09));
  riser(bus.fx, 23.85, 1.12, 0.95, 58, 84);
  cymbal(bus.fx, 23.7, 0.95, 1.28, true);
  [[33.6, 0.5, -0.7, 0.7], [35.6, 0.45, 0.7, -0.7], [37.6, 0.45, -0.6, 0.6], [39.6, 0.5, 0.7, -0.7], [41.6, 0.45, -0.7, 0.7], [43.5, 0.5, 0.7, -0.7], [45.6, 0.45, -0.7, 0.7]].forEach(([b, l, a, c]) => whoosh(bus.fx, T(b), l, 0.6, a, c, 500, 4200));

  // ======== D. 尾声 25–30s（拍 50–60）：bVI–bVII–I 凯旋回到 C 大调 ========
  impact(bus.fx, T(50), 1.2, { len: 2.4, tail: 1.2 });
  cymbal(bus.fx, T(50), 0.95, 3.0);
  kick(bus.drum, T(50), 1);
  taiko(bus.perc, T(50), 1, 55);
  ['C2', 'G2', 'C3'].forEach((x) => P(50, x, 5, 0.8, { tight: true }));
  ['E4', 'G4', 'C5', 'E5'].forEach((x) => P(50, x, 4, 0.78, { tight: true, bright: 1.4 }));
  pad(50, 4, ['C3', 'G3', 'E4', 'G4', 'C5'], 0.9, { att: 0.03, rel: 0.9, cut: 3200 });
  choir(50, 3.4, ['C4', 'E4', 'G4', 'C5'], 0.72, { att: 0.03, rel: 1.2 });
  violin(50, 1.5, 'E6', 0.95, { att: 0.03, rel: 0.5 });
  violin(50, 1.5, 'G5', 0.8, { att: 0.03, rel: 0.5, seed: 4 });
  subBass(bus.bass, T(50), T(4), n('C2'), 0.5, { rel: 0.4 });
  ['C5', 'E5', 'G5', 'C6', 'E6', 'G6', 'C7', 'E7'].forEach((x, i) => bell(bus.bell, T(50.25 + i * 0.25), n(x), 0.5 - i * 0.025, i % 2 ? 0.6 : -0.6));
  arp(51, 0.5, ['G3', 'C4', 'E4', 'G4', 'E4', 'C4'], 0.42, 1.6);
  [[51.5, 1, 'E5', 0.7], [52.5, 0.5, 'D5', 0.58], [53, 0.5, 'E5', 0.62], [53.5, 1.5, 'G5', 0.74]].forEach(([b, l, x, v]) => {
    P(b, x, l * 1.3, v, { bright: 1.15 });
    violin(b, l, x, 0.45, { cut: 2600 });
  });
  pad(54, 3, ['F2', 'C3', 'Ab3', 'C4', 'G4'], 0.58, { att: 0.35, rel: 0.8, cut: 2000 });
  subBass(bus.bass, T(54), T(3), n('F1'), 0.4, { att: 0.05, rel: 0.4 });
  arp(54, 0.5, ['F2', 'C3', 'Ab3', 'C4', 'G4', 'C4'], 0.46, 1.8);
  [[55, 1, 'C6', 0.66], [56, 0.5, 'Ab5', 0.54], [56.5, 0.5, 'G5', 0.56]].forEach(([b, l, x, v]) => {
    P(b, x, l * 1.4, v);
    violin(b, l, x, 0.34, { cut: 2300 });
  });
  pad(57, 3, ['C3', 'G3', 'D4', 'E4', 'G4'], 0.52, { att: 0.4, rel: 0.4, cut: 1800 });
  subBass(bus.bass, T(57), T(2.9), n('C2'), 0.34, { att: 0.05, rel: 0.2 });
  ['C3', 'G3', 'C4', 'E4', 'G4', 'D5', 'E5', 'G5', 'C6'].forEach((x, i) => P(57 + i * 0.22, x, 4, 0.56 - i * 0.02));
  bell(bus.bell, T(59), n('C7'), 0.34, 0.3);
  bell(bus.bell, T(59.25), n('G7'), 0.22, -0.3);
  ['C4', 'E4', 'G4', 'C5', 'E5', 'G5', 'C6', 'E6', 'G6', 'C7'].forEach((x, i) => harp(bus.harp, T(57.1 + i * 0.1), n(x), 0.34, -0.6 + i * 0.13));
  return bus;
}

// ---------- 2.11 混音与母带 ----------
function biquadPeak(L, f, q, dB) {
  const A = Math.pow(10, dB / 40), w = TAU * f / SR, al = Math.sin(w) / (2 * q), cs = Math.cos(w);
  const b0 = 1 + al * A, b1 = -2 * cs, b2 = 1 - al * A, a0 = 1 + al / A, a1 = -2 * cs, a2 = 1 - al / A;
  let z1 = 0, z2 = 0;
  for (let i = 0; i < L.length; i++) {
    const x = L[i], y = (b0 * x) / a0 + z1;
    z1 = (b1 * x - a1 * y) / a0 + z2;
    z2 = (b2 * x - a2 * y) / a0;
    L[i] = y;
  }
}
function biquadHP(L, f, q = 0.707) {
  const w = TAU * f / SR, al = Math.sin(w) / (2 * q), cs = Math.cos(w), a0 = 1 + al;
  const b0 = (1 + cs) / 2 / a0, b1 = -(1 + cs) / a0, a1 = -2 * cs / a0, a2 = (1 - al) / a0;
  let z1 = 0, z2 = 0;
  for (let i = 0; i < L.length; i++) {
    const x = L[i], y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b0 * x - a2 * y;
    L[i] = y;
  }
}
function formantChoir(bus) {
  const F = [[730, 95, 1.0], [1120, 120, 0.55], [2500, 190, 0.26], [3350, 260, 0.14]];
  ['L', 'R'].forEach((ch) => {
    const src = bus[ch], out = new Float32Array(NS);
    F.forEach(([f, bw, g]) => {
      const r = Math.exp(-PI * bw / SR), w = TAU * f / SR, c1 = 2 * r * Math.cos(w), c2 = -r * r, k = (1 - r * r) * 0.5 * g;
      let y1 = 0, y2 = 0, x2 = 0, x1 = 0;
      for (let i = 0; i < NS; i++) {
        const x = src[i], y = k * (x - x2) + c1 * y1 + c2 * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        out[i] += y * 3.0;
      }
    });
    let lp = 0;
    for (let i = 0; i < NS; i++) {
      lp += 0.05 * (src[i] - lp);
      src[i] = out[i] + lp * 0.35;
    }
  });
}
function buildScoreWav(wavPath, log = () => {}) {
  const t0 = Date.now();
  const bus = composeScore();
  log(`  音轨合成完成 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  formantChoir(bus.choir);
  ['L', 'R'].forEach((c) => {
    biquadHP(bus.str[c], 110);
    biquadPeak(bus.str[c], 320, 0.9, -2.5);
    biquadPeak(bus.str[c], 2600, 0.8, 1.5);
    biquadHP(bus.lead[c], 220);
    biquadPeak(bus.lead[c], 3200, 0.9, 1.5);
    biquadHP(bus.spic[c], 120);
    biquadHP(bus.choir[c], 160);
    biquadHP(bus.harp[c], 140);
    biquadPeak(bus.harp[c], 4500, 0.8, 2);
    biquadPeak(bus.piano[c], 260, 0.9, -1.5);
    biquadPeak(bus.piano[c], 3000, 0.9, 1.5);
    biquadHP(bus.piano[c], 45);
  });
  // [干声增益, 混响发送]
  const MIX = { piano: [1.0, 0.30], str: [0.9, 0.42], lead: [0.85, 0.40], spic: [0.8, 0.26], choir: [0.95, 0.55], harp: [0.9, 0.36], bell: [0.9, 0.6], bass: [0.95, 0.0], drum: [0.95, 0.10], perc: [0.8, 0.32], fx: [0.75, 0.30] };
  // 侧链：深海段踩鼓处让铺底/低音呼吸
  const duck = new Float32Array(NS).fill(1);
  const kicks = [];
  [28, 32].forEach((b) => [0, 0.75, 1.5, 2.75, 3.25].forEach((k) => kicks.push(b + k)));
  for (let b = 36; b < 48; b++) kicks.push(b);
  kicks.push(48);
  kicks.forEach((b) => {
    const i0 = Math.round(b * BEAT * SR);
    for (let i = 0; i < 0.36 * SR; i++) {
      const j = i0 + i;
      if (j < NS) duck[j] = Math.min(duck[j], 1 - 0.42 * Math.exp(-i / (0.11 * SR)) * Math.min(1, i / 60));
    }
  });
  const ducked = { str: 1, choir: 1, bass: 1, harp: 0.5, spic: 0.6, lead: 0.35 };
  // 分段推子自动化 [秒, dB]（线性插值）
  const AUTO = {
    piano: [[0, -4.5], [3.95, -4.5], [4, 3.4], [13.9, 3.0], [14, 2.0], [24.9, 2.0], [25, 0.5], [27, 2.2], [30, 2.2]],
    str: [[0, 0], [4, -1.2], [10, 0], [30, 0]],
    lead: [[0, 0], [4, 2.5], [10, 0.5], [14, 1.2], [18, 0.6], [24.9, 0.6], [25, 0.2], [30, 0]],
    spic: [[0, 6], [8, 3], [13.9, 4], [14, 6.5], [30, 6.5]],
    choir: [[0, 0], [10, 1], [14, 2.6], [18, 1.2], [25, 0], [30, 0]],
    harp: [[0, 2], [14, 3.2], [24, 3.2], [25, 4], [30, 4]],
    bell: [[0, 0], [14, 2.5], [25, 0], [30, 0]],
    bass: [[0, -1], [4, -2.6], [13.9, -2.2], [14, 0], [30, -1]],
    drum: [[0, -1.6], [30, -1.6]],
    perc: [[0, -4], [3.95, -3.2], [4, 0.5], [13.9, -1], [14, -1], [30, -1]],
    fx: [[0, -1], [3.9, -1], [4, 0], [30, 0]],
  };
  const autoGain = (k) => {
    const A = AUTO[k], g = new Float32Array(NS);
    let s = 0;
    for (let i = 0; i < NS; i++) {
      const t = i / SR;
      while (s < A.length - 2 && t >= A[s + 1][0]) s++;
      const a = A[s], b = A[s + 1];
      g[i] = Math.pow(10, lerp(a[1], b[1], clamp((t - a[0]) / (b[0] - a[0] + 1e-6))) / 20);
    }
    return g;
  };
  const ml = new Float32Array(NS), mr = new Float32Array(NS), sl = new Float32Array(NS), srr = new Float32Array(NS);
  const report = {};
  Object.keys(MIX).forEach((k) => {
    const [g, send] = MIX[k], b = bus[k], dk = ducked[k] || 0, au = autoGain(k);
    for (let i = 0; i < NS; i++) {
      const d = (1 - (1 - duck[i]) * dk) * g * au[i], l = b.L[i] * d, r = b.R[i] * d;
      ml[i] += l;
      mr[i] += r;
      sl[i] += l * send;
      srr[i] += r * send;
      b.L[i] = l;
      b.R[i] = r;
    }
    report[k] = [[0, 4], [4, 10], [10, 14], [14, 18], [18, 24], [25, 29]].map(([a, c]) => lufs(b.L, b.R, a * SR, c * SR).toFixed(1));
  });
  const [wl, wr] = reverbWet(sl, srr);
  for (let i = 0; i < NS; i++) {
    ml[i] += wl[i] * 0.9;
    mr[i] += wr[i] * 0.9;
  }
  [ml, mr].forEach((x) => {
    biquadHP(x, 26);
    biquadPeak(x, 240, 0.7, -1.2);
    biquadPeak(x, 9500, 0.6, 2.0);
  });
  // 胶水压缩
  let env = 0;
  const aC = Math.exp(-1 / (0.02 * SR)), rC = Math.exp(-1 / (0.2 * SR));
  const pre = Math.pow(10, (-17 - lufs(ml, mr)) / 20);
  for (let i = 0; i < NS; i++) {
    const l = ml[i] * pre, r = mr[i] * pre, p = Math.max(Math.abs(l), Math.abs(r));
    env = p > env ? aC * env + (1 - aC) * p : rC * env + (1 - rC) * p;
    const dB = 20 * Math.log10(env + 1e-9), over = dB + 15, gr = over > 0 ? -over * 0.42 : 0, g = Math.pow(10, gr / 20);
    ml[i] = l * g;
    mr[i] = r * g;
  }
  // 首尾平滑淡入淡出
  for (let i = 0; i < NS; i++) {
    const t = i / SR;
    const f = smooth(0, 0.35, t) * (t > 28 ? Math.pow(Math.cos(clamp((t - 28) / 2) * PI / 2), 1.3) : 1);
    ml[i] *= f;
    mr[i] *= f;
  }
  // 响度归一 + 前瞻限幅
  const target = -14.0;
  let gain = Math.pow(10, (target - lufs(ml, mr)) / 20);
  const ceil = Math.pow(10, -2.1 / 20), la = Math.round(0.004 * SR);
  for (let pass = 0; pass < 3; pass++) {
    const gr = new Float32Array(NS);
    for (let i = 0; i < NS; i++) {
      const p = Math.max(Math.abs(ml[i]), Math.abs(mr[i])) * gain;
      gr[i] = p > ceil ? ceil / p : 1;
    }
    const mn = new Float32Array(NS);
    const dq = [];
    let qh = 0;
    for (let i = NS - 1; i >= 0; i--) {
      while (dq.length > qh && gr[dq[dq.length - 1]] >= gr[i]) dq.pop();
      dq.push(i);
      while (dq[qh] > i + la) qh++;
      mn[i] = gr[dq[qh]];
    }
    let g = 1;
    const rel = Math.exp(-1 / (0.09 * SR)), at = Math.exp(-1 / (0.0011 * SR));
    const ol = new Float32Array(NS), or = new Float32Array(NS);
    for (let i = 0; i < NS; i++) {
      g = mn[i] < g ? at * g + (1 - at) * mn[i] : rel * g + (1 - rel) * mn[i];
      ol[i] = clamp(ml[i] * gain * g, -ceil, ceil);
      or[i] = clamp(mr[i] * gain * g, -ceil, ceil);
    }
    const got = lufs(ol, or);
    if (Math.abs(got - target) < 0.12 || pass === 2) {
      ml.set(ol);
      mr.set(or);
      log(`  母带响度 ${got.toFixed(2)} LUFS`);
      break;
    }
    gain *= Math.pow(10, (target - got) / 20);
  }
  const hd = Buffer.alloc(44), dataSize = NS * 4, rnd = mulberry(99);
  hd.write('RIFF', 0);
  hd.writeUInt32LE(36 + dataSize, 4);
  hd.write('WAVEfmt ', 8);
  hd.writeUInt32LE(16, 16);
  hd.writeUInt16LE(1, 20);
  hd.writeUInt16LE(2, 22);
  hd.writeUInt32LE(SR, 24);
  hd.writeUInt32LE(SR * 4, 28);
  hd.writeUInt16LE(4, 32);
  hd.writeUInt16LE(16, 34);
  hd.write('data', 36);
  hd.writeUInt32LE(dataSize, 40);
  const pcm = Buffer.allocUnsafe(dataSize);
  for (let i = 0; i < NS; i++) {
    const d1 = (rnd() - rnd()), d2 = (rnd() - rnd());
    pcm.writeInt16LE(clamp(Math.round(ml[i] * 32767 + d1 * 0.5), -32767, 32767), i * 4);
    pcm.writeInt16LE(clamp(Math.round(mr[i] * 32767 + d2 * 0.5), -32767, 32767), i * 4 + 2);
  }
  fs.writeFileSync(wavPath, Buffer.concat([hd, pcm]));
  return { report, bus };
}

// ============================================================================
// 3. TrueType 字体解析 + 精确面积抗锯齿光栅化（子像素级平滑，逐字可变换）
// ============================================================================
class Font {
  constructor(file) {
    const d = this.d = fs.readFileSync(file);
    let o = 0;
    if (d.toString('latin1', 0, 4) === 'ttcf') o = d.readUInt32BE(12);
    const nt = d.readUInt16BE(o + 4), T = this.T = {};
    for (let i = 0; i < nt; i++) {
      const p = o + 12 + i * 16;
      T[d.toString('latin1', p, p + 4)] = d.readUInt32BE(p + 8);
    }
    this.upm = d.readUInt16BE(T.head + 18);
    this.loc = d.readInt16BE(T.head + 50);
    this.nHM = d.readUInt16BE(T.hhea + 34);
    const n0 = d.readUInt16BE(T.cmap + 2);
    let best = -1;
    for (let i = 0; i < n0; i++) {
      const p = T.cmap + 4 + i * 8, off = T.cmap + d.readUInt32BE(p + 4), fmt = d.readUInt16BE(off), sc = fmt === 12 ? 3 : fmt === 4 ? 2 : 0;
      if (sc > best) {
        best = sc;
        this.cm = off;
        this.cmf = fmt;
      }
    }
    this.cache = new Map();
  }
  gid(cp) {
    const d = this.d, c = this.cm;
    if (this.cmf === 12) {
      const ng = d.readUInt32BE(c + 12);
      let lo = 0, hi = ng - 1;
      while (lo <= hi) {
        const m = (lo + hi) >> 1, p = c + 16 + m * 12, s = d.readUInt32BE(p), e = d.readUInt32BE(p + 4);
        if (cp < s) hi = m - 1;
        else if (cp > e) lo = m + 1;
        else return d.readUInt32BE(p + 8) + cp - s;
      }
      return 0;
    }
    const sx = d.readUInt16BE(c + 6);
    for (let i = 0; i < sx; i += 2) {
      if (cp <= d.readUInt16BE(c + 14 + i)) {
        const st = d.readUInt16BE(c + 16 + sx + i);
        if (cp < st) return 0;
        const dl = d.readInt16BE(c + 16 + 2 * sx + i), rp = c + 16 + 3 * sx + i, ro = d.readUInt16BE(rp);
        if (!ro) return (cp + dl) & 0xffff;
        const g = d.readUInt16BE(rp + ro + 2 * (cp - st));
        return g ? (g + dl) & 0xffff : 0;
      }
    }
    return 0;
  }
  contours(gid, depth = 0) {
    const d = this.d, T = this.T;
    if (depth > 5) return [];
    const a = this.loc ? d.readUInt32BE(T.loca + gid * 4) : d.readUInt16BE(T.loca + gid * 2) * 2, b = this.loc ? d.readUInt32BE(T.loca + gid * 4 + 4) : d.readUInt16BE(T.loca + gid * 2 + 2) * 2;
    if (a === b) return [];
    let p = T.glyf + a;
    const nc = d.readInt16BE(p);
    p += 10;
    if (nc >= 0) {
      const ends = [];
      for (let i = 0; i < nc; i++, p += 2) ends.push(d.readUInt16BE(p));
      p += 2 + d.readUInt16BE(p);
      const np = nc ? ends[nc - 1] + 1 : 0, fl = [];
      while (fl.length < np) {
        const f = d[p++];
        fl.push(f);
        if (f & 8) {
          let r = d[p++];
          while (r--) fl.push(f);
        }
      }
      const xs = [], ys = [];
      let v = 0;
      for (let i = 0; i < np; i++) {
        const f = fl[i];
        if (f & 2) {
          const q = d[p++];
          v += f & 16 ? q : -q;
        } else if (!(f & 16)) {
          v += d.readInt16BE(p);
          p += 2;
        }
        xs.push(v);
      }
      v = 0;
      for (let i = 0; i < np; i++) {
        const f = fl[i];
        if (f & 4) {
          const q = d[p++];
          v += f & 32 ? q : -q;
        } else if (!(f & 32)) {
          v += d.readInt16BE(p);
          p += 2;
        }
        ys.push(v);
      }
      const out = [];
      let s = 0;
      for (const e of ends) {
        const c = [];
        for (let i = s; i <= e; i++) c.push([xs[i], ys[i], fl[i] & 1]);
        s = e + 1;
        if (c.length > 1) out.push(c);
      }
      return out;
    }
    const out = [];
    let fl;
    do {
      fl = d.readUInt16BE(p);
      const gi = d.readUInt16BE(p + 2);
      p += 4;
      let dx, dy;
      if (fl & 1) {
        dx = d.readInt16BE(p);
        dy = d.readInt16BE(p + 2);
        p += 4;
      } else {
        dx = d.readInt8(p);
        dy = d.readInt8(p + 1);
        p += 2;
      }
      let m = [1, 0, 0, 1];
      const f2 = () => {
        const q = d.readInt16BE(p) / 16384;
        p += 2;
        return q;
      };
      if (fl & 8) {
        const q = f2();
        m = [q, 0, 0, q];
      } else if (fl & 0x40) {
        const q = f2(), r = f2();
        m = [q, 0, 0, r];
      } else if (fl & 0x80) m = [f2(), f2(), f2(), f2()];
      for (const c of this.contours(gi, depth + 1)) out.push(c.map(([x, y, on]) => [x * m[0] + y * m[2] + dx, x * m[1] + y * m[3] + dy, on]));
    } while (fl & 0x20);
    return out;
  }
  glyph(ch) {
    let g = this.cache.get(ch);
    if (g) return g;
    const gid = this.gid(ch.codePointAt(0)), u = this.upm, hm = Math.min(gid, this.nHM - 1);
    g = { adv: this.d.readUInt16BE(this.T.hmtx + hm * 4) / u, lines: [], box: [9, 9, -9, -9] };
    for (const c of this.contours(gid)) {
      const pts = [], N = c.length;
      const st = c.findIndex((q) => q[2]);
      const seq = [];
      const base = st >= 0 ? c[st] : [(c[0][0] + c[N - 1][0]) / 2, (c[0][1] + c[N - 1][1]) / 2, 1];
      for (let i = 1; i <= N; i++) seq.push(c[(Math.max(st, -1) + i + N) % N]);
      if (st >= 0) seq[N - 1] = base;
      else seq.push(base);
      let cur = base, ctl = null;
      pts.push(cur[0], cur[1]);
      const quad = (q, e) => {
        for (let k = 1; k <= 7; k++) {
          const t = k / 7, m = 1 - t;
          pts.push(m * m * cur[0] + 2 * m * t * q[0] + t * t * e[0], m * m * cur[1] + 2 * m * t * q[1] + t * t * e[1]);
        }
        cur = e;
      };
      for (const q of seq) {
        if (q[2]) {
          if (ctl) {
            quad(ctl, q);
            ctl = null;
          } else {
            pts.push(q[0], q[1]);
            cur = q;
          }
        } else {
          if (ctl) quad(ctl, [(ctl[0] + q[0]) / 2, (ctl[1] + q[1]) / 2]);
          ctl = q;
        }
      }
      if (ctl) quad(ctl, base);
      const L = new Float64Array(pts.length);
      for (let i = 0; i < pts.length; i++) {
        L[i] = pts[i] / u;
        if (i & 1) {
          if (L[i] < g.box[1]) g.box[1] = L[i];
          if (L[i] > g.box[3]) g.box[3] = L[i];
        } else {
          if (L[i] < g.box[0]) g.box[0] = L[i];
          if (L[i] > g.box[2]) g.box[2] = L[i];
        }
      }
      g.lines.push(L);
    }
    this.cache.set(ch, g);
    return g;
  }
  width(str, size, track = 0) {
    let w = 0, k = 0;
    for (const ch of str) {
      w += this.glyph(ch).adv * size + track;
      k++;
    }
    return w - (k ? track : 0);
  }
}
// 有符号面积累积：一条线段写入 acc（font-rs 算法）
function accLine(a, w, h, x0, y0, x1, y1) {
  if (y0 === y1) return;
  let dir = 1;
  if (y0 > y1) {
    let t = x0;
    x0 = x1;
    x1 = t;
    t = y0;
    y0 = y1;
    y1 = t;
    dir = -1;
  }
  if (y1 <= 0 || y0 >= h) return;
  const k = (x1 - x0) / (y1 - y0);
  let x = x0;
  if (y0 < 0) {
    x -= y0 * k;
    y0 = 0;
  }
  const ye = Math.min(h, Math.ceil(y1)), mx = w - 2.001;
  for (let y = y0 | 0; y < ye; y++) {
    const ls = y * w, dy = Math.min(y + 1, y1) - Math.max(y, y0), xn = x + k * dy, dd = dy * dir;
    let a0 = x < xn ? x : xn, b0 = x < xn ? xn : x;
    a0 = a0 < 0 ? 0 : a0 > mx ? mx : a0;
    b0 = b0 < 0 ? 0 : b0 > mx ? mx : b0;
    const f = Math.floor(a0), c = Math.ceil(b0);
    if (c <= f + 1) {
      const xm = 0.5 * (a0 + b0) - f;
      a[ls + f] += dd - dd * xm;
      a[ls + f + 1] += dd * xm;
    } else {
      const s = 1 / (b0 - a0), xf = a0 - f, p0 = 0.5 * s * (1 - xf) * (1 - xf), x1f = b0 - c + 1, am = 0.5 * s * x1f * x1f;
      a[ls + f] += dd * p0;
      if (c === f + 2) a[ls + f + 1] += dd * (1 - p0 - am);
      else {
        const p1 = s * (1.5 - xf);
        a[ls + f + 1] += dd * (p1 - p0);
        for (let i = f + 2; i < c - 1; i++) a[ls + i] += dd * s;
        const p2 = p1 + (c - f - 3) * s;
        a[ls + c - 1] += dd * (1 - p2 - am);
      }
      a[ls + c] += dd * am;
    }
    x = xn;
  }
}
// 把一组字形（各自仿射变换与透明度）画进遮罩区域
function rasterGlyphs(items, reg, mask) {
  for (const it of items) {
    if (it.alpha <= 0.002 || !it.g.lines.length) continue;
    const [a, b, c, d, e, f] = it.m, bx = it.g.box;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [px, py] of [[bx[0], bx[1]], [bx[2], bx[1]], [bx[0], bx[3]], [bx[2], bx[3]]]) {
      const X = a * px + c * py + e, Y = b * px + d * py + f;
      if (X < x0) x0 = X;
      if (X > x1) x1 = X;
      if (Y < y0) y0 = Y;
      if (Y > y1) y1 = Y;
    }
    const gx = Math.max(reg.x, Math.floor(x0) - 1), gy = Math.max(reg.y, Math.floor(y0) - 1), ex = Math.min(reg.x + reg.w, Math.ceil(x1) + 2), ey = Math.min(reg.y + reg.h, Math.ceil(y1) + 2);
    const w = ex - gx + 2, h = ey - gy;
    if (w < 4 || h < 1) continue;
    const acc = new Float32Array(w * h);
    for (const L of it.g.lines) {
      const N = L.length;
      let px = a * L[N - 2] + c * L[N - 1] + e - gx, py = b * L[N - 2] + d * L[N - 1] + f - gy;
      for (let i = 0; i < N; i += 2) {
        const qx = a * L[i] + c * L[i + 1] + e - gx, qy = b * L[i] + d * L[i + 1] + f - gy;
        accLine(acc, w, h, px, py, qx, qy);
        px = qx;
        py = qy;
      }
    }
    for (let y = 0; y < h; y++) {
      let s = 0;
      const o = (gy + y - reg.y) * reg.w + (gx - reg.x);
      for (let x = 0; x < w - 2; x++) {
        s += acc[y * w + x];
        let v = s < 0 ? -s : s;
        if (v > 0.003) {
          if (v > 1) v = 1;
          v *= it.alpha;
          const i = o + x;
          mask[i] = mask[i] + v - mask[i] * v;
        }
      }
    }
  }
}
// 三次滑动平均近似高斯模糊
function boxBlur(src, w, h, r, passes = 3) {
  let a = src, b = new Float32Array(w * h);
  const iw = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let s = 0;
      for (let x = -r; x <= r; x++) s += a[o + (x < 0 ? 0 : x >= w ? w - 1 : x)];
      for (let x = 0; x < w; x++) {
        b[o + x] = s * iw;
        const i = x - r, j = x + r + 1;
        s += a[o + (j >= w ? w - 1 : j)] - a[o + (i < 0 ? 0 : i)];
      }
    }
    const c = a === src ? new Float32Array(w * h) : a;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += b[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + x];
      for (let y = 0; y < h; y++) {
        c[y * w + x] = s * iw;
        const i = y - r, j = y + r + 1;
        s += b[(j >= h ? h - 1 : j) * w + x] - b[(i < 0 ? 0 : i) * w + x];
      }
    }
    a = c;
  }
  return a;
}

// ============================================================================
// 4. 调色：程序化 3D LUT（33³，四面体插值）
// ============================================================================
function rgb2hsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1) + 1e-6);
  let h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hsl2rgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2, i = Math.floor(h / 60) % 6;
  const q = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][i];
  return [q[0] + m, q[1] + m, q[2] + m];
}
const hueBump = (h, c, w) => {
  let d = Math.abs(h - c);
  if (d > 180) d = 360 - d;
  return d >= w ? 0 : 0.5 + 0.5 * Math.cos(PI * d / w);
};
const sCurve = (x, p, g1, g2) => (x < p ? p * Math.pow(Math.max(0, x) / p, g1) : 1 - (1 - p) * Math.pow(Math.max(0, 1 - x) / (1 - p), g2));
// 暖金：橙金天空 + 青蓝海面 + 橄榄草地，高光染金、阴影带紫
function lookGold(r, g, b) {
  let [h, s, l] = rgb2hsl(r, g, b);
  const wG = hueBump(h, 112, 62), wC = hueBump(h, 205, 50), wO = hueBump(h, 36, 40), wP = hueBump(h, 292, 45);
  h += -15 * wG - 6 * wC - 7 * wO;
  s = clamp(s * (1.06 - 0.16 * wG + 0.20 * wO + 0.18 * wP + 0.04 * wC));
  l = clamp(l * (0.955 - 0.15 * wG - 0.17 * wC - 0.07 * wO));
  let c = hsl2rgb(h, s, l).map((x) => sCurve(clamp(x), 0.56, 1.62, 1.0));
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], sh = Math.pow(1 - L, 2.6), hi = Math.pow(L, 2.2);
  c = [c[0] * lerp(0.99, 1.02, hi) + 0.022 * sh, c[1] * lerp(0.975, 0.965, hi) + 0.004 * sh, c[2] * lerp(1.0, 0.855, hi) + 0.055 * sh];
  return c.map((x) => clamp(x));
}
// 深海：靛蓝阴影 + 青白高光，紫翼与金光提纯
function lookOcean(r, g, b) {
  let [h, s, l] = rgb2hsl(r, g, b);
  const wB = hueBump(h, 200, 55), wP = hueBump(h, 295, 48), wY = hueBump(h, 46, 36), wR = hueBump(h, 350, 32);
  h += 11 * wB + 2 * wP;
  s = clamp(s * (1 + 0.06 * wB + 0.2 * wP + 0.22 * wY + 0.1 * wR));
  l = clamp(l * (1 - 0.21 * wB + 0.04 * wP - 0.04 * wY));
  let c = hsl2rgb(h, s, l).map((x) => sCurve(clamp(x), 0.46, 1.46, 1.04));
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], sh = Math.pow(1 - L, 2.4), hi = Math.pow(L, 1.4);
  c = [c[0] * lerp(0.96, 0.86, hi) + 0.022 * sh, c[1] * lerp(0.95, 0.93, hi) + 0.004 * sh, c[2] * lerp(1.04, 1.0, hi) + 0.07 * sh];
  return c.map((x) => clamp(x));
}
// 决胜凝视：低饱和冷调 + 强反差
function lookStare(r, g, b) {
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const [h, s] = rgb2hsl(r, g, b);
  const keep = 0.42 + 0.58 * Math.max(hueBump(h, 350, 40), hueBump(h, 40, 34)) * smooth(0.15, 0.5, s);
  let c = [lerp(L, r, keep), lerp(L, g, keep), lerp(L, b, keep)].map((x) => sCurve(clamp(x * 0.94), 0.5, 1.75, 1.15));
  return [clamp(c[0] * 0.86 + 0.01), clamp(c[1] * 0.9 + 0.008), clamp(c[2] * 1.02 + 0.04)];
}
function makeLUT(fn, N = 33) {
  const t = new Float32Array(N * N * N * 3);
  let i = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    const c = fn(r / (N - 1), g / (N - 1), b / (N - 1));
    t[i++] = c[0];
    t[i++] = c[1];
    t[i++] = c[2];
  }
  return t;
}

// ============================================================================
// 5. 程序化纹理
// ============================================================================
const NZ = 512;
function makeNoise(seed) { // 可平铺 fbm
  const out = new Float32Array(NZ * NZ), rnd = mulberry(seed);
  let amp = 0.5, tot = 0;
  for (let cell = 8; cell <= 256; cell *= 2) {
    const g = new Float32Array(cell * cell);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    const st = NZ / cell;
    for (let y = 0; y < NZ; y++) {
      const gy = y / st, y0 = gy | 0, fy = gy - y0, sy = fy * fy * (3 - 2 * fy), y1 = (y0 + 1) % cell;
      for (let x = 0; x < NZ; x++) {
        const gx = x / st, x0 = gx | 0, fx = gx - x0, sx = fx * fx * (3 - 2 * fx), x1 = (x0 + 1) % cell;
        const a = g[y0 * cell + x0], b = g[y0 * cell + x1], c = g[y1 * cell + x0], d = g[y1 * cell + x1];
        out[y * NZ + x] += amp * (a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy);
      }
    }
    tot += amp;
    amp *= 0.52;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}
function nz(tex, u, v) { // 双线性平铺采样（u,v 以像素计）
  let x = u - Math.floor(u / NZ) * NZ, y = v - Math.floor(v / NZ) * NZ;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, x1 = (x0 + 1) & 511, y1 = (y0 + 1) & 511;
  const a = tex[y0 * NZ + x0], b = tex[y0 * NZ + x1], c = tex[y1 * NZ + x0], d = tex[y1 * NZ + x1];
  return a + (b - a) * fx + (c - a + (a - b - c + d) * fx) * fy;
}
// 魔法阵三层贴图：外环刻度符文 / 六芒星 / 内核五角星
const MC = 1024;
function makeMagicCircle(font) {
  const layers = [new Float32Array(MC * MC), new Float32Array(MC * MC), new Float32Array(MC * MC)], C = MC / 2;
  const glow = (d, w) => Math.exp(-(d * d) / (w * w)) + 0.16 * Math.exp(-d / (w * 4.5));
  const segs = (n0, step, rad, rot) => {
    const a = [];
    for (let i = 0; i < n0; i++) {
      const p = rot + i * TAU / n0, q = rot + (i + step) * TAU / n0;
      a.push([Math.cos(p) * rad, Math.sin(p) * rad, Math.cos(q) * rad, Math.sin(q) * rad]);
    }
    return a;
  };
  const sd = (x, y, s) => {
    const dx = s[2] - s[0], dy = s[3] - s[1], k = clamp(((x - s[0]) * dx + (y - s[1]) * dy) / (dx * dx + dy * dy));
    return Math.hypot(x - s[0] - dx * k, y - s[1] - dy * k);
  };
  const hex = segs(6, 2, 0.70, -PI / 2), sq = segs(12, 5, 0.70, 0), star = segs(5, 2, 0.30, -PI / 2), oct = segs(8, 3, 0.44, PI / 8);
  for (let y = 0; y < MC; y++) for (let x = 0; x < MC; x++) {
    const px = (x - C + 0.5) / C, py = (y - C + 0.5) / C, r = Math.hypot(px, py), i = y * MC + x;
    if (r > 0.995) continue;
    const a = Math.atan2(py, px);
    let v = glow(Math.abs(r - 0.955), 0.0042) + 0.8 * glow(Math.abs(r - 0.925), 0.0024) + 0.9 * glow(Math.abs(r - 0.845), 0.003) + 0.9 * glow(Math.abs(r - 0.735), 0.0036);
    const t72 = Math.abs(((a / TAU * 72 + 72.5) % 1) - 0.5) * TAU / 72 * r, t12 = Math.abs(((a / TAU * 12 + 12.5) % 1) - 0.5) * TAU / 12 * r;
    if (r > 0.885 && r < 0.925) v += 0.65 * Math.exp(-(t72 * t72) / 5e-6);
    if (r > 0.845 && r < 0.925) v += Math.exp(-(t12 * t12) / 1.4e-5);
    layers[0][i] = v;
    let w = 0, m = 9;
    for (const s of hex) m = Math.min(m, sd(px, py, s));
    w += glow(m, 0.0042);
    m = 9;
    for (const s of sq) m = Math.min(m, sd(px, py, s));
    w += 0.4 * glow(m, 0.0024);
    for (let k = 0; k < 6; k++) {
      const q = -PI / 2 + k * TAU / 6, dd = Math.hypot(px - Math.cos(q) * 0.70, py - Math.sin(q) * 0.70);
      w += 0.9 * glow(Math.abs(dd - 0.055), 0.0036) + 0.9 * Math.exp(-(dd * dd) / 3.2e-4);
    }
    w += 0.9 * glow(Math.abs(r - 0.50), 0.0032);
    layers[1][i] = w;
    let u = 0.8 * glow(Math.abs(r - 0.455), 0.0026) + glow(Math.abs(r - 0.315), 0.0042);
    m = 9;
    for (const s of star) m = Math.min(m, sd(px, py, s));
    u += 1.1 * glow(m, 0.005);
    m = 9;
    for (const s of oct) m = Math.min(m, sd(px, py, s));
    u += 0.55 * glow(m, 0.0026);
    u += 0.5 * Math.exp(-(r * r) / 0.004);
    layers[2][i] = u;
  }
  const runes = '星辰大海魔法守護光風火雷冰月日天地玄黃宇宙洪荒夢';
  const items = [], sz = 0.078 * C;
  [...runes].forEach((ch, k) => {
    const q = k * TAU / runes.length, g = font.glyph(ch), cs = Math.cos(q + PI / 2) * sz, sn = Math.sin(q + PI / 2) * sz, R = 0.79 * C;
    items.push({ g, alpha: 0.85, m: [cs, sn, sn, -cs, C + Math.cos(q) * R - cs * 0.5 - sn * 0.36, C + Math.sin(q) * R - sn * 0.5 + cs * 0.36] });
  });
  const mk = new Float32Array(MC * MC);
  rasterGlyphs(items, { x: 0, y: 0, w: MC, h: MC }, mk);
  const bl = boxBlur(mk, MC, MC, 4, 2);
  for (let i = 0; i < mk.length; i++) layers[0][i] += mk[i] * 0.85 + bl[i] * 0.35;
  return layers;
}

// ============================================================================
// 6. 画布与合成算子（Float32 RGB，线性叠光后统一收敛）
// ============================================================================
class Canvas {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.d = new Float32Array(w * h * 3);
  }
  fill(r, g, b, y0 = 0, y1 = this.h) {
    const d = this.d;
    for (let i = y0 * this.w * 3; i < y1 * this.w * 3; i += 3) {
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
    }
  }
}
// 单次采样：输出像素 (x,y) → 源坐标 (u,v)，双线性，按通道权重写入/累加
function blitTap(cv, y0, y1, src, sw, sh, m, wr, wg, wb, first, spans) {
  const d = cv.d, w = cv.w, [a, b, c, dd, e, f0] = m, mu = sw - 1.001, mv = sh - 1.001, K = 1 / 255, st = sw * 3;
  for (let y = y0; y < y1; y++) {
    const xs = spans ? spans[y * 2] : 0, xe = spans ? spans[y * 2 + 1] : w;
    let u = a * xs + b * y + c, v = dd * xs + e * y + f0, o = (y * w + xs) * 3;
    for (let x = xs; x < xe; x++, u += a, v += dd, o += 3) {
      const uu = u < 0 ? 0 : u > mu ? mu : u, vv = v < 0 ? 0 : v > mv ? mv : v, iu = uu | 0, iv = vv | 0, fu = uu - iu, fv = vv - iv, p = iv * st + iu * 3, q = p + st;
      const w11 = fu * fv * K, w10 = fu * K - w11, w01 = fv * K - w11, w00 = K - w10 - w01 - w11;
      if (first) {
        d[o] = wr * (src[p] * w00 + src[p + 3] * w10 + src[q] * w01 + src[q + 3] * w11);
        d[o + 1] = wg * (src[p + 1] * w00 + src[p + 4] * w10 + src[q + 1] * w01 + src[q + 4] * w11);
        d[o + 2] = wb * (src[p + 2] * w00 + src[p + 5] * w10 + src[q + 2] * w01 + src[q + 5] * w11);
      } else {
        if (wr) d[o] += wr * (src[p] * w00 + src[p + 3] * w10 + src[q] * w01 + src[q + 3] * w11);
        if (wg) d[o + 1] += wg * (src[p + 1] * w00 + src[p + 4] * w10 + src[q + 1] * w01 + src[q + 4] * w11);
        if (wb) d[o + 2] += wb * (src[p + 2] * w00 + src[p + 5] * w10 + src[q + 2] * w01 + src[q + 5] * w11);
      }
    }
  }
}
const TAP1 = [{ dx: 0, dy: 0, dz: 0, r: 1, g: 1, b: 1 }];
const tapsRGB = (k) => [{ dz: k, r: 1, g: 0, b: 0 }, { dz: 0, r: 0, g: 1, b: 0 }, { dz: -k, r: 0, g: 0, b: 1 }];
function tapsBlur(nT, f, chroma = 0.6) { // 光谱化多重采样：外侧偏红、内侧偏蓝
  const a = [];
  let sr = 0, sg = 0, sb = 0;
  for (let i = 0; i < nT; i++) {
    const k = nT > 1 ? i / (nT - 1) : 0.5, r = 1 + chroma * (k * 2 - 1), b = 1 - chroma * (k * 2 - 1), g = 1 + chroma * (0.5 - Math.abs(k * 2 - 1));
    a.push(Object.assign({ dx: 0, dy: 0, dz: 0, r, g, b }, f(k)));
    sr += r;
    sg += g;
    sb += b;
  }
  a.forEach((t) => {
    t.r /= sr;
    t.g /= sg;
    t.b /= sb;
  });
  return a;
}
// 近白区“能量流”+ LUT 一趟完成
function gradePass(cv, y0, y1, lut, E, noise, t) {
  const d = cv.d, w = cv.w, N = 33, NM = 32, N3 = N * 3, N9 = N * N * 3;
  const en = E && E.k > 0;
  const hr = en ? E.c[0] : 0, hg = en ? E.c[1] : 0, hb = en ? E.c[2] : 0, ek = en ? E.k : 0, thr = en ? (E.thr || 0.9) : 1, sxE = en ? E.sx || 0.9 : 0, syE = en ? E.sy || 0.32 : 0, vyE = en ? (E.vy || 260) * t : 0, tA = thr - 0.1, tB = 1 / 0.14;
  const mw = w >> 2, mh = Math.max(2, (y1 - y0) >> 2), row = new Float32Array(mw + 1);
  let ml = null;
  if (en) {
    ml = new Float32Array(mw * mh);
    for (let by = 0; by < mh; by++) for (let bx = 0; bx < mw; bx++) {
      let q = 0;
      for (let j = 0; j < 4; j++) {
        const p = ((y0 + by * 4 + (j & 2) + 1) * w + bx * 4 + (j & 1) * 2 + 1) * 3, mn = Math.min(d[p], d[p + 1], d[p + 2]);
        if (mn > thr) q += Math.min(1, (mn - thr) / (1.0 - thr) * 1.6);
      }
      ml[by * mw + bx] = q * 0.25;
    }
    ml = boxBlur(ml, mw, mh, 2, 2);
  }
  for (let y = y0; y < y1; y++) {
    let o = y * w * 3;
    if (en) {
      const fy = clamp((y - y0) / 4 - 0.4, 0, mh - 1.001), iy = fy | 0, ky = fy - iy;
      for (let i = 0; i < mw; i++) row[i] = ml[iy * mw + i] * (1 - ky) + ml[(iy + 1) * mw + i] * ky;
      row[mw] = row[mw - 1];
    }
    for (let x = 0; x < w; x++, o += 3) {
      let r = d[o], g = d[o + 1], b = d[o + 2];
      r = r < 0 ? 0 : r > 1 ? 1 : r;
      g = g < 0 ? 0 : g > 1 ? 1 : g;
      b = b < 0 ? 0 : b > 1 ? 1 : b;
      let ex = 0;
      if (en) {
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (mn > tA) {
          let k = (mn - tA) * tB;
          if (k > 1) k = 1;
          const gx = x * 0.25, ix = gx | 0, lo = row[ix] + (row[ix + 1] - row[ix]) * (gx - ix);
          let kl = (lo - 0.25) * 1.7;
          kl = kl < 0 ? 0 : kl > 1 ? 1 : kl;
          k = k * k * (3 - 2 * k) * kl * kl * (3 - 2 * kl);
          const n1 = nz(noise, x * sxE, y * syE + vyE), n2 = nz(noise, x * 0.5 + 170, y * 0.22 + vyE * 0.55);
          let q = (n1 * 0.6 + n2 * 0.4 - 0.36) * 4.2;
          q = q < 0 ? 0 : q > 1 ? 1 : q;
          const m = ek * k * (1 - q * 0.82);
          r += (hr - r) * m;
          g += (hg - g) * m;
          b += (hb - b) * m;
          ex = k * q * ek * 0.22;
        }
      }
      const rr = r * NM, gg = g * NM, bb = b * NM;
      let ri = rr | 0, gi = gg | 0, bi = bb | 0;
      if (ri > 31) ri = 31;
      if (gi > 31) gi = 31;
      if (bi > 31) bi = 31;
      const fr = rr - ri, fg = gg - gi, fb = bb - bi, i0 = bi * N9 + gi * N3 + ri * 3, i7 = i0 + N9 + N3 + 3;
      let a1, a2, w0, w1, w2, w3;
      if (fr > fg) {
        if (fg > fb) {
          a1 = i0 + 3;
          a2 = i0 + 3 + N3;
          w0 = 1 - fr;
          w1 = fr - fg;
          w2 = fg - fb;
          w3 = fb;
        } else if (fr > fb) {
          a1 = i0 + 3;
          a2 = i0 + 3 + N9;
          w0 = 1 - fr;
          w1 = fr - fb;
          w2 = fb - fg;
          w3 = fg;
        } else {
          a1 = i0 + N9;
          a2 = i0 + 3 + N9;
          w0 = 1 - fb;
          w1 = fb - fr;
          w2 = fr - fg;
          w3 = fg;
        }
      } else if (fb > fg) {
        a1 = i0 + N9;
        a2 = i0 + N9 + N3;
        w0 = 1 - fb;
        w1 = fb - fg;
        w2 = fg - fr;
        w3 = fr;
      } else if (fb > fr) {
        a1 = i0 + N3;
        a2 = i0 + N9 + N3;
        w0 = 1 - fg;
        w1 = fg - fb;
        w2 = fb - fr;
        w3 = fr;
      } else {
        a1 = i0 + N3;
        a2 = i0 + N3 + 3;
        w0 = 1 - fg;
        w1 = fg - fr;
        w2 = fr - fb;
        w3 = fb;
      }
      d[o] = lut[i0] * w0 + lut[a1] * w1 + lut[a2] * w2 + lut[i7] * w3 + ex;
      d[o + 1] = lut[i0 + 1] * w0 + lut[a1 + 1] * w1 + lut[a2 + 1] * w2 + lut[i7 + 1] * w3 + ex * 0.92;
      d[o + 2] = lut[i0 + 2] * w0 + lut[a1 + 2] * w1 + lut[a2 + 2] * w2 + lut[i7 + 2] * w3 + ex * 0.8;
    }
  }
}
// 泛光：近/远两级 + 变形镜头横向光条
function bloomPass(cv, y0, y1, o) {
  const d = cv.d, w = cv.w, S = 4, bw = w / S, bh = Math.floor((y1 - y0) / S), thr = o.thr === undefined ? 0.74 : o.thr, ch = [new Float32Array(bw * bh), new Float32Array(bw * bh), new Float32Array(bw * bh)], st = o.streak ? new Float32Array(bw * bh) : null;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < S; j++) {
      let p = ((y0 + by * S + j) * w + bx * S) * 3;
      for (let i = 0; i < S; i++, p += 3) {
        r += d[p];
        g += d[p + 1];
        b += d[p + 2];
      }
    }
    r /= 16;
    g /= 16;
    b /= 16;
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    let k = (mx - thr) / (1 - thr);
    k = k < 0 ? 0 : k > 1.6 ? 1.6 : k;
    k *= k;
    const i = by * bw + bx;
    ch[0][i] = r * k;
    ch[1][i] = g * k;
    ch[2][i] = b * k;
    if (st) {
      let q = (mx - 0.9) / 0.1;
      st[i] = q < 0 ? 0 : q > 2 ? 2 : q;
    }
  }
  const hw = bw >> 1, hh = bh >> 1, wide = ch.map((c) => {
    const q = new Float32Array(hw * hh);
    for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
      const i = y * 2 * bw + x * 2;
      q[y * hw + x] = (c[i] + c[i + 1] + c[i + bw] + c[i + bw + 1]) * 0.25;
    }
    return boxBlur(q, hw, hh, 11, 3);
  }), near = ch.map((c) => boxBlur(c, bw, bh, 2, 3));
  let sk = null;
  if (st) {
    sk = new Float32Array(bw * bh);
    const R = 46;
    let cur = st;
    for (let p = 0; p < 2; p++) {
      const q = new Float32Array(bw * bh);
      for (let y = 0; y < bh; y++) {
        const oo = y * bw;
        let s = 0;
        for (let x = -R; x <= R; x++) s += cur[oo + clamp(x, 0, bw - 1)];
        for (let x = 0; x < bw; x++) {
          q[oo + x] = s / (2 * R + 1);
          s += cur[oo + Math.min(bw - 1, x + R + 1)] - cur[oo + Math.max(0, x - R)];
        }
      }
      cur = q;
    }
    sk = cur;
  }
  const an = o.near === undefined ? 0.28 : o.near, aw = o.wide === undefined ? 0.3 : o.wide, T = o.tint || [1, 1, 1], ST = o.streakTint || [0.6, 0.8, 1], sA = o.streak || 0;
  for (let y = y0; y < y1; y++) {
    const fy = clamp((y - y0 + 0.5) / S - 0.5, 0, bh - 1.001), iy = fy | 0, ky = fy - iy, gy = clamp((y - y0 + 0.5) / 8 - 0.5, 0, hh - 1.001), jy = gy | 0, qy = gy - jy;
    let p = y * w * 3;
    for (let x = 0; x < w; x++, p += 3) {
      const fx = (x + 0.5) / S - 0.5, cx = fx < 0 ? 0 : fx > bw - 1.001 ? bw - 1.001 : fx, ix = cx | 0, kx = cx - ix, i = iy * bw + ix, hx = (x + 0.5) / 8 - 0.5, ex = hx < 0 ? 0 : hx > hw - 1.001 ? hw - 1.001 : hx, jx = ex | 0, qx = ex - jx, j = jy * hw + jx;
      const a = (1 - kx) * (1 - ky), b = kx * (1 - ky), c = (1 - kx) * ky, e = kx * ky, a2 = (1 - qx) * (1 - qy), b2 = qx * (1 - qy), c2 = (1 - qx) * qy, e2 = qx * qy;
      let s = 0;
      if (sk) s = (sk[i] * a + sk[i + 1] * b + sk[i + bw] * c + sk[i + bw + 1] * e) * sA;
      for (let k = 0; k < 3; k++) {
        const n0 = near[k], w0 = wide[k];
        const g = ((n0[i] * a + n0[i + 1] * b + n0[i + bw] * c + n0[i + bw + 1] * e) * an + (w0[j] * a2 + w0[j + 1] * b2 + w0[j + hw] * c2 + w0[j + hw + 1] * e2) * aw) * T[k] + s * ST[k];
        const v = d[p + k];
        d[p + k] = v + g * (1 - 0.55 * (v > 1 ? 1 : v));
      }
    }
  }
}
// —— 叠光精灵 ——
function addGauss(cv, cx, cy, rad, c, k, y0 = 0, y1 = H) {
  const d = cv.d, w = cv.w, R = rad * 2.6, xa = Math.max(0, Math.floor(cx - R)), xb = Math.min(w, Math.ceil(cx + R)), ya = Math.max(y0, Math.floor(cy - R)), yb = Math.min(y1, Math.ceil(cy + R)), q = -1 / (rad * rad), edge = Math.exp(-6.76);
  for (let y = ya; y < yb; y++) {
    const dy = y - cy;
    let p = (y * w + xa) * 3;
    for (let x = xa; x < xb; x++, p += 3) {
      const dx = x - cx, r2 = dx * dx + dy * dy;
      if (r2 > R * R) continue;
      const v = (Math.exp(r2 * q) - edge) * k;
      d[p] += v * c[0];
      d[p + 1] += v * c[1];
      d[p + 2] += v * c[2];
    }
  }
}
function addStar(cv, cx, cy, len, wd, c, k, y0 = 0, y1 = H) {
  const d = cv.d, w = cv.w, R = len * 2.4, xa = Math.max(0, Math.floor(cx - R)), xb = Math.min(w, Math.ceil(cx + R)), ya = Math.max(y0, Math.floor(cy - R)), yb = Math.min(y1, Math.ceil(cy + R));
  for (let y = ya; y < yb; y++) {
    const dy = Math.abs(y - cy);
    let p = (y * w + xa) * 3;
    for (let x = xa; x < xb; x++, p += 3) {
      const dx = Math.abs(x - cx);
      const h1 = Math.exp(-dx / (len * 0.55)) / (1 + (dy / wd) * (dy / wd)) * Math.exp(-dy / (len * 0.28)), v1 = Math.exp(-dy / (len * 0.55)) / (1 + (dx / wd) * (dx / wd)) * Math.exp(-dx / (len * 0.28));
      let v = (h1 + v1 - 0.012) * k;
      if (v <= 0) continue;
      d[p] += v * c[0];
      d[p + 1] += v * c[1];
      d[p + 2] += v * c[2];
    }
  }
}
function addRing(cv, cx, cy, r, wd, c, k, sq = 1, y0 = 0, y1 = H) {
  const d = cv.d, w = cv.w, R = r + wd * 4, xa = Math.max(0, Math.floor(cx - R)), xb = Math.min(w, Math.ceil(cx + R)), ya = Math.max(y0, Math.floor(cy - R * sq)), yb = Math.min(y1, Math.ceil(cy + R * sq));
  for (let y = ya; y < yb; y++) {
    const dy = (y - cy) / sq;
    let p = (y * w + xa) * 3;
    for (let x = xa; x < xb; x++, p += 3) {
      const dx = x - cx, dd = Math.sqrt(dx * dx + dy * dy) - r;
      const v = (dd > 0 ? Math.exp(-dd * dd / (wd * wd * 0.5)) : Math.exp(-dd * dd / (wd * wd * 2.6))) * k;
      if (v < 0.003) continue;
      d[p] += v * c[0];
      d[p + 1] += v * c[1];
      d[p + 2] += v * c[2];
    }
  }
}
function addStreakLine(cv, x0, y0, x1, y1, wd, c, k, yA = 0, yB = H) { // 两头尖的光丝
  const d = cv.d, w = cv.w, R = wd * 5 + 2, dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1, xa = Math.max(0, Math.floor(Math.min(x0, x1) - R)), xb = Math.min(w, Math.ceil(Math.max(x0, x1) + R)), ya = Math.max(yA, Math.floor(Math.min(y0, y1) - R)), yb = Math.min(yB, Math.ceil(Math.max(y0, y1) + R));
  for (let y = ya; y < yb; y++) {
    let p = (y * w + xa) * 3;
    for (let x = xa; x < xb; x++, p += 3) {
      let q = ((x - x0) * dx + (y - y0) * dy) / L2;
      q = q < 0 ? 0 : q > 1 ? 1 : q;
      const ex = x - x0 - dx * q, ey = y - y0 - dy * q, r2 = ex * ex + ey * ey;
      if (r2 > R * R) continue;
      const v = k * Math.exp(-r2 / (wd * wd)) * Math.sin(PI * (0.04 + 0.92 * q));
      d[p] += v * c[0];
      d[p + 1] += v * c[1];
      d[p + 2] += v * c[2];
    }
  }
}
// 变形镜头光斑
function addFlare(cv, cx, cy, k, c, y0 = 0, y1 = H, len = 520) {
  if (k <= 0.004) return;
  const d = cv.d, w = cv.w, ya = Math.max(y0, Math.floor(cy - 60)), yb = Math.min(y1, Math.ceil(cy + 60));
  for (let y = ya; y < yb; y++) {
    const dy = Math.abs(y - cy), vy = Math.exp(-dy / 2.4) + 0.22 * Math.exp(-dy / 13);
    let p = y * w * 3;
    for (let x = 0; x < w; x++, p += 3) {
      const v = vy * Math.exp(-Math.abs(x - cx) / len) * k;
      d[p] += v * c[0];
      d[p + 1] += v * c[1];
      d[p + 2] += v * c[2];
    }
  }
  addGauss(cv, cx, cy, 120, c, k * 0.5, y0, y1);
  addGauss(cv, cx, cy, 26, [1, 1, 1], k * 0.9, y0, y1);
  const gx = W / 2 - cx, gy = H / 2 - cy;
  [[0.45, 26, 0.10], [0.8, 12, 0.14], [1.35, 46, 0.07], [1.75, 20, 0.10]].forEach(([s, r, a]) => addRing(cv, cx + gx * s * 1.1, cy + gy * s * 1.1, r, r * 0.25, c, k * a, 1, y0, y1));
}
// 闪电：中点位移折线，单通道取最大后着色叠加
function addBolt(cv, pts, wd, c, k, y0, y1) {
  let xa = 1e9, xb = -1e9, ya = 1e9, yb = -1e9;
  pts.forEach((q) => {
    xa = Math.min(xa, q[0]);
    xb = Math.max(xb, q[0]);
    ya = Math.min(ya, q[1]);
    yb = Math.max(yb, q[1]);
  });
  const G = 46;
  xa = Math.max(0, Math.floor(xa - G));
  xb = Math.min(W, Math.ceil(xb + G));
  ya = Math.max(y0, Math.floor(ya - G));
  yb = Math.min(y1, Math.ceil(yb + G));
  const w = xb - xa, h = yb - ya;
  if (w < 2 || h < 2) return;
  const L = new Float32Array(w * h).fill(1e9);
  for (let s = 0; s + 1 < pts.length; s++) {
    const [ax, ay] = pts[s], [bx, by] = pts[s + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1, ux = Math.max(xa, Math.floor(Math.min(ax, bx) - G)), vx = Math.min(xb, Math.ceil(Math.max(ax, bx) + G)), uy = Math.max(ya, Math.floor(Math.min(ay, by) - G)), vy = Math.min(yb, Math.ceil(Math.max(ay, by) + G));
    for (let y = uy; y < vy; y++) for (let x = ux; x < vx; x++) {
      let q = ((x - ax) * dx + (y - ay) * dy) / l2;
      q = q < 0 ? 0 : q > 1 ? 1 : q;
      const ex = x - ax - dx * q, ey = y - ay - dy * q, r2 = ex * ex + ey * ey, i = (y - ya) * w + x - xa;
      if (r2 < L[i]) L[i] = r2;
    }
  }
  const d = cv.d;
  for (let y = 0; y < h; y++) {
    let p = ((y + ya) * W + xa) * 3;
    for (let x = 0; x < w; x++, p += 3) {
      const r2 = L[y * w + x];
      if (r2 > 2000) continue;
      const r = Math.sqrt(r2), core = Math.exp(-r2 / (wd * wd)) * 1.5, hal = 0.62 * Math.exp(-r / (wd * 3)) + 0.22 * Math.exp(-r / 15);
      d[p] += k * (core + hal * c[0]);
      d[p + 1] += k * (core + hal * c[1]);
      d[p + 2] += k * (core + hal * c[2]);
    }
  }
}
function boltPath(x0, y0, x1, y1, amp, seed, lv = 6) {
  const rnd = mulberry(seed);
  let p = [[x0, y0], [x1, y1]];
  for (let l = 0; l < lv; l++) {
    const q = [p[0]];
    for (let i = 0; i + 1 < p.length; i++) {
      const [a, b] = p[i], [c, d] = p[i + 1], k = (rnd() - 0.5) * amp, dx = c - a, dy = d - b, L = Math.hypot(dx, dy) || 1;
      q.push([(a + c) / 2 - dy / L * k, (b + d) / 2 + dx / L * k], p[i + 1]);
    }
    p = q;
    amp *= 0.54;
  }
  return p;
}
function flash(cv, c, k, y0 = 0, y1 = H) {
  if (k <= 0.002) return;
  const d = cv.d, r = c[0] * 1.3, g = c[1] * 1.3, b = c[2] * 1.3;
  for (let p = y0 * W * 3; p < y1 * W * 3; p += 3) {
    d[p] += (r - d[p]) * k;
    d[p + 1] += (g - d[p + 1]) * k;
    d[p + 2] += (b - d[p + 2]) * k;
  }
}
// 连续水平模糊（甩镜用，无梳齿）
function hBlur(cv, y0, y1, R, passes = 2) {
  R = Math.round(R);
  if (R < 2) return;
  const d = cv.d, buf = new Float32Array(W * 3), iw = 1 / (2 * R + 1), e = (W - 1) * 3;
  for (let pa = 0; pa < passes; pa++) for (let y = y0; y < y1; y++) {
    const o = y * W * 3;
    buf.set(d.subarray(o, o + W * 3));
    for (let k = 0; k < 3; k++) {
      let s = 0;
      for (let x = -R; x <= R; x++) s += buf[(x < 0 ? 0 : x > W - 1 ? e : x * 3) + k];
      for (let x = 0; x < W; x++) {
        d[o + x * 3 + k] = s * iw;
        const i = x - R, j = x + R + 1;
        s += buf[(j > W - 1 ? e : j * 3) + k] - buf[(i < 0 ? 0 : i * 3) + k];
      }
    }
  }
}
function mulAll(cv, k, y0 = 0, y1 = H) {
  const d = cv.d;
  for (let p = y0 * W * 3; p < y1 * W * 3; p++) d[p] *= k;
}
function vignette(cv, polar, k, y0 = 0, y1 = H, in0 = 0.45) {
  const d = cv.d;
  for (let i = y0 * W; i < y1 * W; i++) {
    let r = polar.r[i] / 735;
    r = (r - in0) / (1.02 - in0);
    if (r <= 0) continue;
    if (r > 1) r = 1;
    const m = 1 - k * r * r * (3 - 2 * r), p = i * 3;
    d[p] *= m;
    d[p + 1] *= m;
    d[p + 2] *= m;
  }
}
// 动漫速度线（极坐标分桶）
function speedLines(cv, polar, seed, k, c, r0, y0, y1, bins = 150) {
  if (k <= 0.003) return;
  const rnd = mulberry(seed), on = new Float32Array(bins), st = new Float32Array(bins), wd = new Float32Array(bins);
  for (let i = 0; i < bins; i++) {
    on[i] = rnd() < 0.42 ? 0.35 + rnd() * 0.65 : 0;
    st[i] = r0 * (0.8 + rnd() * 0.75);
    wd[i] = 0.1 + rnd() * 0.32;
  }
  const d = cv.d;
  for (let i = y0 * W; i < y1 * W; i++) {
    const a = (polar.a[i] + PI) / TAU * bins, b = (a | 0) % bins;
    if (!on[b]) continue;
    const r = polar.r[i];
    if (r < st[b]) continue;
    const x = (a - (a | 0) - 0.5) / wd[b];
    const v = on[b] * k * Math.exp(-x * x * 3) * Math.min(1, (r - st[b]) / 230), p = i * 3;
    d[p] += v * c[0];
    d[p + 1] += v * c[1];
    d[p + 2] += v * c[2];
  }
}
// 斜向体积光（海面透光 / 夕阳光柱）
function godRays(cv, noise, t, k, c, y0, y1, slant = 0.42, fall = 1.25) {
  const S = 4, bw = W / S, bh = Math.ceil((y1 - y0) / S), L = new Float32Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    const fy = 1 - Math.pow(y / bh, fall) * 0.92;
    for (let x = 0; x < bw; x++) {
      const s = x * S + y * S * slant;
      const a = nz(noise, s * 0.16 + t * 9, 40 + t * 5), b = nz(noise, s * 0.37 - t * 13, 300 - t * 4);
      let v = (a * 0.62 + b * 0.38 - 0.46) * 4.4;
      v = v < 0 ? 0 : v > 1 ? 1 : v;
      L[y * bw + x] = v * v * fy;
    }
  }
  const d = cv.d;
  for (let y = y0; y < y1; y++) {
    const gy = Math.min(bh - 1.001, (y - y0) / S), iy = gy | 0, ky = gy - iy;
    let p = y * W * 3;
    for (let x = 0; x < W; x++, p += 3) {
      const gx = Math.min(bw - 1.001, x / S), ix = gx | 0, kx = gx - ix, i = iy * bw + ix;
      const v = (L[i] * (1 - kx) * (1 - ky) + L[i + 1] * kx * (1 - ky) + L[Math.min(i + bw, L.length - 1)] * (1 - kx) * ky + L[Math.min(i + bw + 1, L.length - 1)] * kx * ky) * k;
      d[p] += v * c[0] * (1 - 0.5 * Math.min(1, d[p]));
      d[p + 1] += v * c[1] * (1 - 0.5 * Math.min(1, d[p + 1]));
      d[p + 2] += v * c[2] * (1 - 0.5 * Math.min(1, d[p + 2]));
    }
  }
}
// 贴图叠光（魔法阵）：可旋转、可压扁成透视
function addTex(cv, tex, n0, cx, cy, rad, rot, c, k, sq = 1, y0 = 0, y1 = H) {
  if (k <= 0.003) return;
  const d = cv.d, cs = Math.cos(rot), sn = Math.sin(rot), q = n0 / 2 / rad, xa = Math.max(0, Math.floor(cx - rad)), xb = Math.min(W, Math.ceil(cx + rad)), ya = Math.max(y0, Math.floor(cy - rad * sq)), yb = Math.min(y1, Math.ceil(cy + rad * sq));
  for (let y = ya; y < yb; y++) {
    const dy = (y - cy) / sq;
    let p = (y * W + xa) * 3;
    for (let x = xa; x < xb; x++, p += 3) {
      const dx = x - cx, u = (dx * cs + dy * sn) * q + n0 / 2, v = (dy * cs - dx * sn) * q + n0 / 2;
      if (u < 1 || v < 1 || u > n0 - 2 || v > n0 - 2) continue;
      const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv, i = iv * n0 + iu;
      const m = (tex[i] * (1 - fu) * (1 - fv) + tex[i + 1] * fu * (1 - fv) + tex[i + n0] * (1 - fu) * fv + tex[i + n0 + 1] * fu * fv) * k;
      if (m < 0.002) continue;
      d[p] += m * c[0];
      d[p + 1] += m * c[1];
      d[p + 2] += m * c[2];
    }
  }
}

// ============================================================================
// 7. 电影级文字：渐变填充 + 斜面高光 + 描边 + 辉光 + 扫光 + 运动模糊
// ============================================================================
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
const mkStops = (a) => a.map(([p, c]) => [p, hex(c)]);
const STYLE = {
  gold: { st: mkStops([[0, '#FFFDF0'], [0.4, '#FFE7A0'], [0.56, '#FFC44A'], [0.62, '#F0A32C'], [1, '#FFDF8E']]), ol: [0.17, 0.07, 0.01], glow: [1.0, 0.58, 0.14], ga: 0.85 },
  ice: { st: mkStops([[0, '#FFFFFF'], [0.42, '#D6F6FF'], [0.58, '#7FD4FF'], [0.64, '#5AA8FF'], [1, '#B9C6FF']]), ol: [0.01, 0.04, 0.16], glow: [0.2, 0.55, 1.0], ga: 0.9 },
  violet: { st: mkStops([[0, '#FFFFFF'], [0.4, '#F3D6FF'], [0.57, '#CF85FF'], [0.63, '#A052F0'], [1, '#FFB3F4']]), ol: [0.10, 0.01, 0.17], glow: [0.72, 0.22, 1.0], ga: 0.95 },
  crimson: { st: mkStops([[0, '#FFF3E6'], [0.4, '#FFC3A0'], [0.57, '#FF5A4D'], [0.63, '#D81F3F'], [1, '#FF8E6B']]), ol: [0.16, 0.0, 0.03], glow: [1.0, 0.12, 0.2], ga: 0.95 },
  white: { st: mkStops([[0, '#FFFFFF'], [1, '#EAF1FF']]), ol: [0.01, 0.02, 0.06], glow: [0.6, 0.75, 1.0], ga: 0.35 },
  cream: { st: mkStops([[0, '#FFF6DC'], [1, '#FFE3A6']]), ol: [0.08, 0.04, 0.01], glow: [1.0, 0.7, 0.3], ga: 0.35 },
};
function gradAt(st, v) {
  if (v <= st[0][0]) return st[0][1];
  for (let i = 1; i < st.length; i++) if (v <= st[i][0]) {
    const k = (v - st[i - 1][0]) / (st[i][0] - st[i - 1][0] + 1e-6), a = st[i - 1][1], b = st[i][1];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  }
  return st[st.length - 1][1];
}
/**
 * o: {str,size,x,y(字身中线),align,track,style,alpha,skew,sx,sy(整体缩放),rot,per(i,n)=>{dx,dy,s,a,r},mb:{dx,dy,n,dz},sweep(0..1),glow,ol,sh,y0,y1}
 */
function drawText(cv, font, o) {
  const size = o.size, alpha = o.alpha === undefined ? 1 : o.alpha;
  if (alpha <= 0.003) return 0;
  const track = o.track || 0, chars = [...o.str], total = font.width(o.str, size, track), S = o.scale === undefined ? 1 : o.scale;
  const al = o.align || 'c', st = typeof o.style === 'string' ? STYLE[o.style] : (o.style || STYLE.white);
  let pen = al === 'c' ? -total / 2 : al === 'r' ? -total : 0;
  const skew = o.skew || 0, rot = o.rot || 0, cr = Math.cos(rot), sr = Math.sin(rot), items = [];
  const mb = o.mb || { n: 1, dx: 0, dy: 0, dz: 0 }, nM = Math.max(1, mb.n || 1);
  chars.forEach((ch, i) => {
    const g = font.glyph(ch), q = o.per ? o.per(i, chars.length) : null, cs = q && q.s !== undefined ? q.s : 1, ca = q && q.a !== undefined ? q.a : 1, gx = pen + g.adv * size / 2;
    for (let m = 0; m < nM; m++) {
      const k = nM > 1 ? m / (nM - 1) - 0.5 : 0, ss = S * (1 + (mb.dz || 0) * k);
      const s = size * cs * ss;
      const ox = (gx * ss) + (q && q.dx || 0) + (mb.dx || 0) * k, oy = (q && q.dy || 0) + (mb.dy || 0) * k;
      const cr2 = q && q.r ? Math.cos(q.r) : 1, sr2 = q && q.r ? Math.sin(q.r) : 0;
      const A = s * cr2, B = s * sr2, C = s * (skew * cr2 + sr2), D = s * (skew * sr2 - cr2);
      const e0 = ox - A * g.adv / 2 - C * 0.36, f0 = oy - B * g.adv / 2 - D * 0.36;
      items.push({ g, alpha: ca / (nM > 1 ? nM * 0.62 : 1), m: [A * cr - B * sr, A * sr + B * cr, C * cr - D * sr, C * sr + D * cr, o.x + e0 * cr - f0 * sr, o.y + e0 * sr + f0 * cr] });
    }
    pen += g.adv * size + track;
  });
  items.forEach((it) => {
    if (it.alpha > 1) it.alpha = 1;
  });
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  items.forEach((it) => {
    if (it.alpha < 0.003) return;
    const [a, b, c, d, e, f] = it.m, bx = it.g.box;
    if (bx[2] < bx[0]) return;
    for (const [px, py] of [[bx[0], bx[1]], [bx[2], bx[1]], [bx[0], bx[3]], [bx[2], bx[3]]]) {
      const X = a * px + c * py + e, Y = b * px + d * py + f;
      x0 = Math.min(x0, X);
      x1 = Math.max(x1, X);
      y0 = Math.min(y0, Y);
      y1 = Math.max(y1, Y);
    }
  });
  if (x1 < x0) return total;
  const gr = Math.max(4, Math.round((o.glowR || size * 0.2))), pad = gr * 2 + 6;
  const yA = o.y0 || 0, yB = o.y1 || H;
  const rx = Math.max(0, Math.floor(x0 - pad)), ry = Math.max(yA, Math.floor(y0 - pad)), ex = Math.min(W, Math.ceil(x1 + pad)), ey = Math.min(yB, Math.ceil(y1 + pad));
  const w = (ex - rx) & ~1, h = (ey - ry) & ~1;
  if (w < 8 || h < 8) return total;
  const mask = new Float32Array(w * h);
  rasterGlyphs(items, { x: rx, y: ry, w, h }, mask);
  const hw = w >> 1, hh = h >> 1, hm = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
    const i = y * 2 * w + x * 2;
    hm[y * hw + x] = (mask[i] + mask[i + 1] + mask[i + w] + mask[i + w + 1]) * 0.25;
  }
  const gl = boxBlur(hm, hw, hh, Math.max(1, Math.round(gr / 4)), 3), so = boxBlur(hm, hw, hh, Math.max(1, Math.round(size / 46)), 2);
  const d = cv.d, ga = st.ga * (o.glow === undefined ? 1 : o.glow), olA = o.ol === undefined ? 0.85 : o.ol, shA = o.sh === undefined ? 0.55 : o.sh, top = y0, bot = y1, sw = o.sweep;
  const swC = sw === undefined ? -1e9 : lerp(x0 - 160, x1 + 160, sw), bev = o.bevel === undefined ? 1 : o.bevel, gradN = 64, gradT = [];
  for (let i = 0; i <= gradN; i++) gradT.push(gradAt(st.st, i / gradN));
  const samp = (arr, x, y) => {
    let fx = x / 2 - 0.25, fy = y / 2 - 0.25;
    fx = fx < 0 ? 0 : fx > hw - 1.001 ? hw - 1.001 : fx;
    fy = fy < 0 ? 0 : fy > hh - 1.001 ? hh - 1.001 : fy;
    const ix = fx | 0, iy = fy | 0, kx = fx - ix, ky = fy - iy, i = iy * hw + ix;
    return arr[i] * (1 - kx) * (1 - ky) + arr[i + 1] * kx * (1 - ky) + arr[i + hw] * (1 - kx) * ky + arr[i + hw + 1] * kx * ky;
  };
  for (let y = 0; y < h; y++) {
    const Y = ry + y;
    let p = (Y * W + rx) * 3;
    const vv = clamp((Y - top) / (bot - top + 1e-6)), col = gradT[Math.round(vv * gradN)];
    for (let x = 0; x < w; x++, p += 3) {
      const i = y * w + x, m = mask[i], g = samp(gl, x, y);
      if (g < 0.002 && m < 0.002) continue;
      const s = samp(so, x, y);
      const sh = g * shA * alpha * alpha, mm = 1 - (sh > 0.85 ? 0.85 : sh);
      let r = d[p] * mm, gg = d[p + 1] * mm, b = d[p + 2] * mm;
      let oa = (s - 0.03) * 2.9;
      oa = oa < 0 ? 0 : oa > 1 ? 1 : oa;
      oa *= olA * alpha * alpha;
      r += (st.ol[0] - r) * oa;
      gg += (st.ol[1] - gg) * oa;
      b += (st.ol[2] - b) * oa;
      if (m > 0.002) {
        const up = y > 0 && x > 0 ? mask[i - w - 1] : 0, dn = y < h - 1 && x < w - 1 ? mask[i + w + 1] : 0;
        let hl = (dn - up) * bev;
        let cr0 = col[0], cg0 = col[1], cb0 = col[2];
        if (hl > 0) {
          cr0 += hl * 0.35;
          cg0 += hl * 0.35;
          cb0 += hl * 0.35;
        } else {
          cr0 *= 1 + hl * 0.42;
          cg0 *= 1 + hl * 0.42;
          cb0 *= 1 + hl * 0.42;
        }
        if (sw !== undefined) {
          const dx = Math.abs(rx + x + (Y - top) * 0.35 - swC);
          if (dx < 90) {
            const q = Math.pow(1 - dx / 90, 2) * 0.95;
            cr0 += q;
            cg0 += q;
            cb0 += q;
          }
        }
        const a = m * alpha;
        r += (cr0 - r) * a;
        gg += (cg0 - gg) * a;
        b += (cb0 - b) * a;
      }
      const k = g * ga * alpha * (1 - m * 0.65);
      d[p] = r + k * st.glow[0];
      d[p + 1] = gg + k * st.glow[1];
      d[p + 2] = b + k * st.glow[2];
    }
  }
  return total;
}
let bandK = 1; // 闪白帧上暗衬要让位，避免露出灰斑
// 柔边暗衬（保证字幕可读）
function darkBand(cv, cx, cy, rx, ry, k, y0, y1) {
  k *= bandK;
  if (k <= 0.003) return;
  const d = cv.d, ya = Math.max(y0, Math.floor(cy - ry * 1.8)), yb = Math.min(y1, Math.ceil(cy + ry * 1.8));
  for (let y = ya; y < yb; y++) {
    const dy = (y - cy) / ry, ey = Math.exp(-dy * dy * 1.4);
    let p = y * W * 3;
    for (let x = 0; x < W; x++, p += 3) {
      const dx = (x - cx) / rx, m = 1 - k * ey * Math.exp(-dx * dx * 1.4);
      d[p] *= m;
      d[p + 1] *= m;
      d[p + 2] *= m;
    }
  }
}
function hLine(cv, x0, x1, y, th, c, k) {
  const d = cv.d;
  for (let yy = Math.floor(y - 3); yy <= y + 3; yy++) {
    if (yy < 0 || yy >= H) continue;
    const a = Math.exp(-Math.pow((yy - y) / th, 2)) * k;
    for (let x = Math.max(0, x0 | 0); x < Math.min(W, x1); x++) {
      const e = Math.min(1, Math.min(x - x0, x1 - x) / 60);
      const p = (yy * W + x) * 3, v = a * e;
      d[p] += (c[0] - d[p]) * v;
      d[p + 1] += (c[1] - d[p + 1]) * v;
      d[p + 2] += (c[2] - d[p + 2]) * v;
    }
  }
}

// ============================================================================
// 8. 素材烘焙：按分辨率拆段 → 稳 30fps → 光流插帧慢动作 → 锐化放大 → 原始 RGB 缓存
//    注意：promo_raw.webm 在 6.86s 处从 2240x1400 变为 973x1223 竖幅（录制时窗口被改大小），
//    所以必须先拆段再取景；竖幅多出来的高度用来做“升降/摇臂”运镜和三联分屏。
// ============================================================================
const CLIPS = { // t0/t1=原片秒；w=烘焙宽度；x=插帧倍数；ya/yb=保留的纵向比例
  run: { t0: 0.78, t1: 1.66, w: 1536, x: 2, ya: 0.06, yb: 0.94 }, sea: { t0: 2.9, t1: 4.1, w: 1536, x: 1, ya: 0.02, yb: 0.9 },
  dash: { t0: 4.4, t1: 5.2, w: 1536, x: 2, ya: 0.04, yb: 0.94 }, ice: { t0: 5.72, t1: 6.4, w: 1536, x: 1, ya: 0.04, yb: 0.94 },
  bolt: { t0: 6.86, t1: 7.32, w: 1280, x: 1, ya: 0, yb: 0.74 }, reso: { t0: 7.36, t1: 8.06, w: 1280, x: 2, ya: 0, yb: 0.76 },
  rollP: { t0: 8.3, t1: 9.35, w: 560, x: 2, ya: 0, yb: 1 }, wing: { t0: 9.6, t1: 10.64, w: 1280, x: 2, ya: 0, yb: 0.56 },
  fly: { t0: 10.6, t1: 13.1, w: 1280, x: 1, ya: 0, yb: 0.62 }, land: { t0: 13.6, t1: 14.57, w: 1280, x: 2, ya: 0, yb: 0.86 },
  dive: { t0: 14.62, t1: 14.92, w: 1280, x: 1, ya: 0.04, yb: 0.86 }, reef: { t0: 15.5, t1: 17.36, w: 1280, x: 1, ya: 0, yb: 0.68 },
  boss: { t0: 17.3, t1: 18.22, w: 1280, x: 2, ya: 0, yb: 0.62 }, near: { t0: 18.82, t1: 19.3, w: 1280, x: 3, ya: 0, yb: 0.6 },
  burst: { t0: 19.74, t1: 20.12, w: 1280, x: 3, ya: 0, yb: 0.8 }, rise: { t0: 22.7, t1: 23.4, w: 1280, x: 1, ya: 0, yb: 0.7, dn: 1 }, duel: { t0: 21.5, t1: 22.25, w: 1280, x: 1, ya: 0, yb: 0.7, dn: 1 }, cruise: { t0: 23.2, t1: 23.85, w: 1280, x: 1, ya: 0, yb: 0.7, dn: 1 },
  slam: { t0: 22.2, t1: 22.95, w: 1280, x: 1, ya: 0, yb: 0.92, dn: 1 }, duelP: { t0: 20.3, t1: 24.0, w: 560, x: 1, ya: 0, yb: 1 },
  gold: { t0: 24.8, t1: 25.4, w: 1280, x: 3, ya: 0, yb: 0.66 }, ult: { t0: 26.28, t1: 27.2, w: 1280, x: 2, ya: 0, yb: 0.72 },
  dome: { t0: 27.76, t1: 28.24, w: 1280, x: 2, ya: 0, yb: 0.82 }, stare: { t0: 28.86, t1: 29.2, w: 1280, x: 4, ya: 0, yb: 0.6 },
};
const URL_TEXT = 'lecasnocu-glitch.github.io/star-mage-3d';
function run(bin, args, opt = {}) {
  const r = spawnSync(bin, args, Object.assign({ maxBuffer: 1 << 29 }, opt));
  if (r.status !== 0) throw new Error(path.basename(bin) + ' 失败:\n' + String(r.stderr || r.error).slice(-1800));
  return r.stdout;
}
function runAsync(bin, args, opt = {}) {
  return new Promise((ok, no) => {
    const p = spawn(bin, args, Object.assign({ stdio: ['ignore', 'pipe', 'pipe'] }, opt));
    let e = '';
    p.stdout.resume();
    p.stderr.on('data', (d) => {
      e += d;
    });
    p.on('error', no);
    p.on('close', (c) => (c === 0 ? ok() : no(new Error(path.basename(bin) + ' 失败:\n' + e.slice(-1800)))));
  });
}
function probeSegments() { // 找出原片里每一段固定分辨率的区间
  const rows = run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time,width,height', '-of', 'csv=p=0', RAW_WEBM]).toString().trim().split(/\r?\n/).map((l) => l.split(',').map(Number));
  const seg = [];
  rows.forEach(([t, w, h], i) => {
    const c = seg[seg.length - 1];
    if (!c || c.w !== w || c.h !== h) seg.push({ t0: t, t1: t, w, h, from: i });
    else c.t1 = t;
  });
  return seg;
}
async function bakeAll(force, log) {
  const dir = path.join(WORK, 'bake');
  fs.mkdirSync(dir, { recursive: true });
  const st = fs.statSync(RAW_WEBM), key = JSON.stringify([CLIPS, st.size, st.mtimeMs, 11]);
  const meta = path.join(dir, 'meta.json');
  if (!force && fs.existsSync(meta)) {
    const m = JSON.parse(fs.readFileSync(meta, 'utf8'));
    if (m.key === key && Object.values(m.clips).every((c) => fs.existsSync(c.file))) {
      log('  素材缓存命中');
      return m;
    }
  }
  const seg = probeSegments();
  log('  原片分段：' + seg.map((s) => `${s.t0.toFixed(2)}–${s.t1.toFixed(2)}s ${s.w}x${s.h}`).join(' | '));
  seg.forEach((s, i) => {
    s.file = path.join(dir, `seg${i}.webm`);
    const a = ['-hide_banner', '-v', 'error', '-y'];
    if (s.t0 > 0) a.push('-ss', s.t0.toFixed(3));
    a.push('-i', RAW_WEBM);
    if (i + 1 < seg.length) a.push('-t', (seg[i + 1].t0 - s.t0 - 0.01).toFixed(3));
    run(FFMPEG, a.concat(['-c', 'copy', s.file]));
  });
  const clips = {}, jobs = Object.entries(CLIPS).map(([name, c]) => async () => {
    const s = seg.slice().reverse().find((q) => c.t0 >= q.t0 - 0.02) || seg[0];
    const fullH = 2 * Math.round(c.w * s.h / s.w / 2), y = 2 * Math.round(c.ya * fullH / 2), h = Math.min(fullH - y, 2 * Math.round((c.yb - c.ya) * fullH / 2));
    const i0 = Math.round((c.t0 - s.t0) * 30), cnt = Math.round((c.t1 - c.t0) * 30) + 2;
    const file = path.join(dir, name + '.rgb');
    const vf = [`fps=30`, `trim=start_frame=${i0}:end_frame=${i0 + cnt}`, 'setpts=PTS-STARTPTS', (c.dn ? 'hqdn3d=1.8:1.5:3:3' : c.x > 1 ? 'hqdn3d=1.2:1.2:2:2' : 'hqdn3d=1:1:2:2') + (c.x > 1 ? `,minterpolate=fps=${30 * c.x}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=none` : ''), `scale=${c.w}:${fullH}:flags=lanczos+accurate_rnd+full_chroma_int`, 'format=yuv444p', `cas=${c.dn ? 0.35 : c.w >= 1500 ? 0.35 : c.w < 800 ? 0.3 : 0.5}`, `crop=${c.w}:${h}:0:${y}`, 'scale=in_color_matrix=bt709:in_range=tv:out_range=pc', 'format=rgb24'].join(',');
    await runAsync(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-i', s.file, '-vf', vf, '-f', 'rawvideo', file]);
    const n0 = Math.floor(fs.statSync(file).size / (c.w * h * 3));
    if (n0 < 2) throw new Error('素材段为空: ' + name);
    clips[name] = { file, w: c.w, h, fullH, y, n: n0, fps: 30 * c.x, t0: s.t0 + i0 / 30 };
  });
  let k = 0;
  const worker = async () => {
    while (k < jobs.length) await jobs[k++]();
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  log(`  实机片段烘焙完成：${Object.keys(clips).length} 段`);
  // 角色立绘抠白底
  ['mage', 'boss'].forEach((nm) => {
    const rgb = run(FFMPEG, ['-hide_banner', '-v', 'error', '-i', path.join(ROOT, 'public', 'models', nm + '_ref.jpg'), '-vf', 'scale=1024:1024:flags=lanczos', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    fs.writeFileSync(path.join(dir, nm + '.rgba'), matteWhite(rgb, 1024, 1024));
  });
  // 天空底图（ppt_cover 同款无字底图）→ 夜色
  const sky = run(FFMPEG, ['-hide_banner', '-v', 'error', '-i', path.join(ROOT, 'public', 'textures', 'skybox.jpg'), '-vf', 'scale=1500:838:flags=lanczos', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const sw = 1500, sh = 838, out = Buffer.alloc(sky.length);
  for (let i = 0; i < sw * sh; i++) {
    const r = sky[i * 3] / 255, g = sky[i * 3 + 1] / 255, b = sky[i * 3 + 2] / 255, L = 0.3 * r + 0.59 * g + 0.11 * b, y = Math.floor(i / sw) / sh, warm = smooth(0.02, 0.6, r - b + 0.06), dk = lerp(0.42, 1, smooth(0.04, 0.42, y)) * lerp(1, 0.35, smooth(0.6, 0.98, y));
    const n0 = [L * 0.15 + 0.012, L * 0.2 + 0.02, L * 0.5 + 0.06], gd = [r * 0.98, g * 0.66, b * 0.5], m = warm * 0.8;
    for (let k2 = 0; k2 < 3; k2++) out[i * 3 + k2] = clamp(lerp(n0[k2], gd[k2], m) * dk) * 255;
  }
  fs.writeFileSync(path.join(dir, 'sky.rgb'), out);
  fs.writeFileSync(path.join(dir, 'hw.rgb'), run(FFMPEG, ['-hide_banner', '-v', 'error', '-i', path.join(ROOT, 'public', 'ppt_assets', 'hw_dual_glow.jpg'), '-vf', 'scale=1536:1150:flags=lanczos,format=yuv444p,cas=0.5', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']));
  // 二维码（FFmpeg qrencodesrc 生成，成片后用 quirc 反向解码校验）
  fs.writeFileSync(path.join(dir, 'qr.txt'), 'https://' + URL_TEXT + '/');
  const Q = 462, qr = run(FFMPEG, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', `qrencodesrc=textfile=qr.txt:level=M:q=${Q}:Q=${Q}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { cwd: dir });
  let rl = 0;
  while (qr[rl] < 128 && rl < Q) rl++;
  const mod = rl / 7, qn = Math.round(Q / mod), bits = [];
  for (let y = 0; y < qn; y++) for (let x = 0; x < qn; x++) bits.push(qr[Math.floor((y + 0.5) * mod) * Q + Math.floor((x + 0.5) * mod)] < 128 ? 1 : 0);
  log(`  二维码 ${qn}x${qn} 模块`);
  const font = new Font(FONT_FILE);
  makeMagicCircle(font).forEach((l, i) => fs.writeFileSync(path.join(dir, `mc${i}.f32`), Buffer.from(l.buffer)));
  const m = { key, clips, qr: { n: qn, bits }, sky: { w: sw, h: sh }, hw: { w: 1536, h: 1150 } };
  fs.writeFileSync(meta, JSON.stringify(m));
  return m;
}
// 白底立绘抠图：从边缘泛洪近白背景（脚下允许灰色投影），收边去白晕，输出预乘 RGBA
function matteWhite(rgb, w, h) {
  const bg = new Uint8Array(w * h), q = [];
  const ok = (i) => {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2], mn = Math.min(r, g, b), mx = Math.max(r, g, b), y = (i / w) | 0;
    return y > h * 0.8 ? (mn > 118 && mx - mn < 15) || (mn > 228 && mx - mn < 22) : mn > 238 && mx - mn < 9;
  };
  for (let x = 0; x < w; x++) {
    q.push(x, (h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    q.push(y * w, y * w + w - 1);
  }
  while (q.length) {
    const i = q.pop();
    if (bg[i] || !ok(i)) continue;
    bg[i] = 1;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) q.push(i - 1);
    if (x < w - 1) q.push(i + 1);
    if (y > 0) q.push(i - w);
    if (y < h - 1) q.push(i + w);
  }
  // 距离场：前景像素到背景的棋盘距离（≤7）
  const D = new Uint8Array(w * h).fill(9);
  let cur = [];
  for (let i = 0; i < w * h; i++) if (bg[i]) {
    D[i] = 0;
    cur.push(i);
  }
  for (let lv = 1; lv <= 8; lv++) {
    const nx = [];
    for (const i of cur) {
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && D[j] === 9) {
        D[j] = lv;
        nx.push(j);
      }
    }
    cur = nx;
  }
  const hard = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) hard[i] = D[i] >= 1 ? 1 : 0;
  const soft = boxBlur(hard, w, h, 1, 2), al = new Float32Array(w * h), col = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (D[i] >= 5) {
      al[i] = 1;
      for (let k = 0; k < 3; k++) col[i * 3 + k] = rgb[i * 3 + k] / 255;
      continue;
    }
    if (D[i] === 0 && soft[i] < 0.02) continue;
    let sw = 0, fr = 0, fg = 0, fb = 0;
    for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx;
      if (D[j] < 4) continue;
      const q = 1 / (1 + dx * dx + dy * dy);
      sw += q;
      fr += rgb[j * 3] * q;
      fg += rgb[j * 3 + 1] * q;
      fb += rgb[j * 3 + 2] * q;
    }
    if (sw <= 0) {
      al[i] = smooth(0.45, 0.95, soft[i]);
      for (let k = 0; k < 3; k++) col[i * 3 + k] = rgb[i * 3 + k] / 255;
      continue;
    }
    const F = [fr / sw / 255, fg / sw / 255, fb / sw / 255], WB = 0.995, dd = F.reduce((a, q) => a + (WB - q) * (WB - q), 0);
    let a = smooth(0.4, 0.95, soft[i]);
    if (dd > 0.02) {
      let pr = 0;
      for (let k = 0; k < 3; k++) pr += (WB - rgb[i * 3 + k] / 255) * (WB - F[k]);
      a = lerp(a, clamp((pr / dd - 0.12) / 0.82), smooth(0.02, 0.09, dd)) * smooth(0.02, 0.35, soft[i]);
    }
    al[i] = a;
    const m = smooth(1, 4, D[i]);
    for (let k = 0; k < 3; k++) col[i * 3 + k] = lerp(F[k], rgb[i * 3 + k] / 255, m);
  }
  const al2 = boxBlur(al, w, h, 1, 1), out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const a = D[i] >= 5 ? 1 : al[i] * 0.55 + al2[i] * 0.45;
    if (a <= 0.004) continue;
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(clamp(col[i * 3 + k]) * a * 255);
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return out;
}

// ============================================================================
// 9. 逐帧渲染器
// ============================================================================
const barH = (f) => (f < 112 ? 0 : f < 124 ? BAR * easeInOut((f - 111) / 12) : f < 778 ? BAR : f < 798 ? BAR * (1 - easeInOut((f - 777) / 20)) : 0);
class Renderer {
  constructor(meta) {
    this.meta = meta;
    const dir = path.join(WORK, 'bake');
    this.cv = new Canvas(W, H);
    this.font = new Font(FONT_FILE);
    this.noise = makeNoise(11);
    this.noise2 = makeNoise(29);
    this.luts = { gold: makeLUT(lookGold), ocean: makeLUT(lookOcean), stare: makeLUT(lookStare) };
    this.polar = { r: new Float32Array(W * H), a: new Float32Array(W * H) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x - W / 2 + 0.5, dy = y - H / 2 + 0.5;
      this.polar.r[y * W + x] = Math.hypot(dx, dy);
      this.polar.a[y * W + x] = Math.atan2(dy, dx);
    }
    this.mc = [0, 1, 2].map((i) => {
      const b = fs.readFileSync(path.join(dir, `mc${i}.f32`));
      return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    });
    this.sky = fs.readFileSync(path.join(dir, 'sky.rgb'));
    this.hw = fs.readFileSync(path.join(dir, 'hw.rgb'));
    this.spr = {};
    ['mage', 'boss'].forEach((k) => {
      const d = fs.readFileSync(path.join(dir, k + '.rgba')), gw = 128, g = new Float32Array(gw * gw);
      for (let y = 0; y < gw; y++) for (let x = 0; x < gw; x++) g[y * gw + x] = d[((y * 8 + 4) * 1024 + x * 8 + 4) * 4 + 3] / 255;
      this.spr[k] = { d, glow: boxBlur(g, gw, gw, 5, 3), gw };
    });
    this.fd = {};
    this.cache = new Map();
    this.grain = new Int8Array(512 * 512);
    const rg = mulberry(4242);
    for (let i = 0; i < this.grain.length; i++) this.grain[i] = Math.round((rg() + rg() + rg() - 1.5) * 84);
    this.tmp = new Float32Array(W * H * 3);
  }
  frame(name, i) {
    const c = this.meta.clips[name], key = name + i;
    let b = this.cache.get(key);
    if (b) return b;
    if (!this.fd[name]) this.fd[name] = fs.openSync(c.file, 'r');
    const sz = c.w * c.h * 3;
    b = Buffer.allocUnsafe(sz);
    fs.readSync(this.fd[name], b, 0, sz, i * sz);
    this.cache.set(key, b);
    if (this.cache.size > 10) this.cache.delete(this.cache.keys().next().value);
    return b;
  }
  // 画一段实机：cam={x,y,z,r}（x,y 为原画面归一化坐标，z=1 表示画面宽度铺满 fit 像素）
  clip(name, rawT, cam, o = {}) {
    const c = this.meta.clips[name], fi = clamp((rawT - c.t0) * c.fps, 0, c.n - 1), src = this.frame(name, Math.round(fi));
    const fit = o.fit || W, sc = c.w / (fit * cam.z), ox = o.ox === undefined ? W / 2 : o.ox, oy = o.oy === undefined ? H / 2 : o.oy;
    const y0 = o.y0 === undefined ? BAR : o.y0, y1 = o.y1 === undefined ? H - BAR : o.y1;
    const r = cam.r || 0;
    // 取景框不越界（保留 2px）
    const halfW = (o.halfW || fit / 2) * sc, halfH = (o.halfH || (y1 - y0) / 2) * sc;
    let cu = clamp(cam.x * c.w, Math.min(halfW, c.w / 2), Math.max(c.w - halfW, c.w / 2)), cvv = cam.y * c.fullH - c.y;
    cvv = clamp(cvv, Math.min(halfH + 1, c.h / 2), Math.max(c.h - halfH - 1, c.h / 2));
    (o.taps || TAP1).forEach((tp, i) => {
      const s = sc / (1 + (tp.dz || 0)), cs = Math.cos(r) * s, sn = Math.sin(r) * s, qx = ox + (tp.dx || 0) + (o.shx || 0), qy = oy + (tp.dy || 0) + (o.shy || 0);
      blitTap(this.cv, y0, y1, src, c.w, c.h, [cs, sn, cu - qx * cs - qy * sn, -sn, cs, cvv + qx * sn - qy * cs], tp.r, tp.g, tp.b, i === 0, o.spans);
    });
  }
  // 抠像立绘
  sprite(key, cx, cy, sc, o = {}) {
    const s = this.spr[key], d = this.cv.d, A = o.alpha === undefined ? 1 : o.alpha, y0 = o.y0 || 0, y1 = o.y1 || H, rot = o.rot || 0, cs = Math.cos(rot) / sc, sn = Math.sin(rot) / sc, px = o.px === undefined ? 512 : o.px, py = o.py === undefined ? 520 : o.py;
    const gc = o.glow, gk = o.glowK || 0;
    for (let y = y0; y < y1; y++) {
      const xa = o.spans ? o.spans[y * 2] : 0, xb = o.spans ? o.spans[y * 2 + 1] : W;
      let p = (y * W + xa) * 3;
      for (let x = xa; x < xb; x++, p += 3) {
        const dx = x - cx, dy = y - cy, u = dx * cs + dy * sn + px, v = dy * cs - dx * sn + py;
        if (gk > 0) {
          const gu = u / 8, gv = v / 8;
          if (gu > 0 && gv > 0 && gu < 126 && gv < 126) {
            const iu = gu | 0, iv = gv | 0, fu = gu - iu, fv = gv - iv, i = iv * 128 + iu, g = s.glow;
            const k = (g[i] * (1 - fu) * (1 - fv) + g[i + 1] * fu * (1 - fv) + g[i + 128] * (1 - fu) * fv + g[i + 129] * fu * fv) * gk;
            d[p] += gc[0] * k;
            d[p + 1] += gc[1] * k;
            d[p + 2] += gc[2] * k;
          }
        }
        if (u < 0 || v < 0 || u > 1022 || v > 1022) continue;
        const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv, i = (iv * 1024 + iu) * 4, j = i + 4096, b = s.d;
        const w11 = fu * fv, w10 = fu - w11, w01 = fv - w11, w00 = 1 - fu - fv + w11;
        const al = (b[i + 3] * w00 + b[i + 7] * w10 + b[j + 3] * w01 + b[j + 7] * w11) / 255 * A;
        if (al < 0.004) continue;
        const m = o.mul || [1, 1, 1], q = A / 255;
        let r = (b[i] * w00 + b[i + 4] * w10 + b[j] * w01 + b[j + 4] * w11) * q * m[0], g = (b[i + 1] * w00 + b[i + 5] * w10 + b[j + 1] * w01 + b[j + 5] * w11) * q * m[1], bb = (b[i + 2] * w00 + b[i + 6] * w10 + b[j + 2] * w01 + b[j + 6] * w11) * q * m[2];
        if (o.rim) {
          const gu = clamp((u - (o.rimDx || 7) * 3.2) / 8, 0, 126), gv = clamp((v - 20) / 8, 0, 126), ig = gu | 0, jg = gv | 0, kg = gu - ig, lg = gv - jg, n0 = jg * 128 + ig, G = s.glow, a2 = G[n0] * (1 - kg) * (1 - lg) + G[n0 + 1] * kg * (1 - lg) + G[n0 + 128] * (1 - kg) * lg + G[n0 + 129] * kg * lg;
          let rk = (0.82 - a2) * 1.35;
          rk = rk < 0 ? 0 : rk > 1 ? 1 : rk;
          rk = rk * rk * al * 1.15;
          r += o.rim[0] * rk;
          g += o.rim[1] * rk;
          bb += o.rim[2] * rk;
        }
        d[p] = d[p] * (1 - al) + r;
        d[p + 1] = d[p + 1] * (1 - al) + g;
        d[p + 2] = d[p + 2] * (1 - al) + bb;
      }
    }
  }
  // 夜空星海背景
  skyBG(t, o = {}) {
    const d = this.cv.d, sw = this.meta.sky.w, sh = this.meta.sky.h, z = o.z || 1, cx = sw * (o.x || 0.5), cy = sh * (o.y || 0.5), sc = (sw / W) / z * 0.985, gain = o.gain === undefined ? 1 : o.gain, K = gain / 255, s = this.sky, ny = this.noise, n2 = this.noise2;
    const lw = 160, lh = 90, neb = new Float32Array(lw * lh * 3);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const u = x * 3.2, v = y * 3.2, a = nz(ny, u + t * 5, v - t * 2), b = nz(n2, u * 0.7 - t * 4 + 90, v * 0.7 + t * 3), c = nz(ny, u * 1.7 + a * 60, v * 1.7 + b * 60);
      const p = (y * lw + x) * 3, yy = y / lh, top = 1 - smooth(0.3, 0.78, yy);
      const e1 = Math.pow(clamp((a * 0.6 + c * 0.4 - 0.4) * 3), 1.6) * top, e2 = Math.pow(clamp((b * 0.65 + c * 0.35 - 0.42) * 3.2), 1.8) * top;
      neb[p] = 0.26 * e1 + 0.05 * e2;
      neb[p + 1] = 0.07 * e1 + 0.2 * e2;
      neb[p + 2] = 0.42 * e1 + 0.4 * e2;
    }
    const nk = o.neb === undefined ? 1 : o.neb;
    for (let y = 0; y < H; y++) {
      let v = cy + (y - H / 2) * sc;
      v = v < 0 ? 0 : v > sh - 1.01 ? sh - 1.01 : v;
      const iv = v | 0, fv = v - iv, ly = Math.min(lh - 1.01, y / 8), jy = ly | 0, ky = ly - jy;
      let p = y * W * 3;
      for (let x = 0; x < W; x++, p += 3) {
        let u = cx + (x - W / 2) * sc;
        u = u < 0 ? 0 : u > sw - 1.01 ? sw - 1.01 : u;
        const iu = u | 0, fu = u - iu, i = (iv * sw + iu) * 3, j = i + sw * 3;
        const lx = Math.min(lw - 1.01, x / 8), jx = lx | 0, kx = lx - jx, n0 = (jy * lw + jx) * 3, n1 = n0 + lw * 3;
        for (let k = 0; k < 3; k++) {
          const a = s[i + k] * (1 - fu) + s[i + 3 + k] * fu, b = s[j + k] * (1 - fu) + s[j + 3 + k] * fu;
          d[p + k] = (a + (b - a) * fv) * K + ((neb[n0 + k] * (1 - kx) + neb[n0 + 3 + k] * kx) * (1 - ky) + (neb[n1 + k] * (1 - kx) + neb[n1 + 3 + k] * kx) * ky) * nk;
        }
      }
    }
  }
  stars(t, o = {}) {
    const rnd = mulberry(o.seed || 77), N = o.n || 420, warp = o.warp || 0, k0 = o.k === undefined ? 1 : o.k, yMax = o.yMax || 0.72;
    for (let i = 0; i < N; i++) {
      const a = rnd() * TAU, r0 = rnd(), dep = 0.25 + rnd() * 0.75, hue = rnd(), tw = rnd() * TAU, sp = rnd();
      const r = Math.pow((r0 + t * (0.012 + warp) * dep) % 1, 1.25) * 860, x = W / 2 + Math.cos(a) * r, y = H * 0.42 + Math.sin(a) * r * 0.8;
      if (x < -20 || x > W + 20 || y < -20 || y > H) continue;
      const fadeY = 1 - smooth(yMax - 0.14, yMax, y / H), br = k0 * fadeY * dep * (0.55 + 0.45 * Math.sin(t * (1.5 + sp * 3) + tw)) * smooth(0, 0.12, r / 860);
      if (br < 0.02) continue;
      const c = hue < 0.6 ? [0.8, 0.88, 1] : hue < 0.82 ? [1, 0.86, 0.6] : [0.86, 0.66, 1];
      if (warp > 0.05) {
        const l = warp * 190 * dep * (r / 500);
        addStreakLine(this.cv, x - Math.cos(a) * l, y - Math.sin(a) * l * 0.8, x, y, 1.1, c, br * 1.1);
      } else if (sp > 0.93) addStar(this.cv, x, y, 15 * dep + 5, 0.75, c, br * 1.15);
      else addGauss(this.cv, x, y, 0.75 + dep * 0.85, c, br * 1.25);
    }
  }
  magicCircle(cx, cy, rad, rot, k, sq, cA, cB, y0 = 0, y1 = H) {
    addTex(this.cv, this.mc[0], MC, cx, cy, rad, rot, cA, k, sq, y0, y1);
    addTex(this.cv, this.mc[1], MC, cx, cy, rad, -rot * 1.6, cB || cA, k * 0.9, sq, y0, y1);
    addTex(this.cv, this.mc[2], MC, cx, cy, rad, rot * 2.4, cA, k, sq, y0, y1);
  }
  // 漂浮光尘 / 萤火
  dust(t, o) {
    const rnd = mulberry(o.seed || 5), y0 = o.y0 || 0, y1 = o.y1 || H;
    for (let i = 0; i < (o.n || 60); i++) {
      const bx = rnd(), by = rnd(), dp = rnd(), ph = rnd() * TAU, sz = rnd(), vx = (o.vx || 0) * (0.4 + dp), vy = (o.vy || -20) * (0.4 + dp);
      const x = (((bx * (W + 120) + vx * t + Math.sin(t * (0.6 + dp) + ph) * 26) % (W + 120)) + W + 120) % (W + 120) - 60, y = y0 - 40 + (((by * (y1 - y0 + 80) + vy * t) % (y1 - y0 + 80)) + y1 - y0 + 80) % (y1 - y0 + 80);
      const tw = 0.45 + 0.55 * Math.sin(t * (1.4 + dp * 3) + ph), big = sz > 0.86;
      const r = big ? 7 + sz * 13 : 1.1 + sz * 2.2, k = o.k * tw * (big ? 0.12 : 0.75);
      if (k > 0.015) addGauss(this.cv, x, y, r, o.c, k, y0, y1);
    }
  }
  bubbles(t, o) {
    const rnd = mulberry(o.seed || 9), y0 = o.y0 || BAR, y1 = o.y1 || H - BAR, hh = y1 - y0 + 120;
    for (let i = 0; i < o.n; i++) {
      const bx = rnd(), by = rnd(), dp = rnd(), ph = rnd() * TAU, r = 2 + Math.pow(rnd(), 2.2) * (o.rMax || 15), sp = (o.sp || 120) * (0.5 + dp) * (0.6 + 6 / (r + 5));
      const y = y1 + 60 - ((by * hh + sp * t) % hh), x = bx * W + Math.sin(t * (1.2 + dp * 2) + ph) * 14;
      const k = o.k * (0.5 + 0.5 * dp);
      addRing(this.cv, x, y, r, Math.max(0.9, r * 0.17), [0.62, 0.9, 1], k * 0.55, 1, y0, y1);
      addGauss(this.cv, x - r * 0.36, y - r * 0.38, Math.max(0.8, r * 0.24), [1, 1, 1], k * 0.9, y0, y1);
    }
  }
  sparks(lf, o) {
    if (lf < 0 || lf > o.life) return;
    const rnd = mulberry(o.seed || 3), tt = lf / FPS;
    for (let i = 0; i < o.n; i++) {
      const a = o.a0 === undefined ? rnd() * TAU : o.a0 + (rnd() - 0.5) * o.aw, v = o.v * (0.25 + 0.95 * Math.pow(rnd(), 0.7)), lfk = 0.5 + rnd() * 0.5, q = lf / (o.life * lfk);
      if (q > 1) continue;
      const dr = o.drag || 2.6, s = (1 - Math.exp(-dr * tt)) / dr, s2 = (1 - Math.exp(-dr * Math.max(0, tt - 0.035))) / dr, sq = o.sq || 0.8;
      const x = o.x + Math.cos(a) * v * s, y = o.y + Math.sin(a) * v * s * sq + (o.g || 0) * tt * tt, x2 = o.x + Math.cos(a) * v * s2, y2 = o.y + Math.sin(a) * v * s2 * sq + (o.g || 0) * Math.pow(Math.max(0, tt - 0.035), 2);
      const k = (o.k || 1) * Math.pow(1 - q, 1.4) * (0.6 + 0.4 * rnd());
      if (rnd() > 0.84) addStar(this.cv, x, y, 8 + 8 * rnd(), 0.8, o.c, k, o.y0 || 0, o.y1 || H);
      else addStreakLine(this.cv, x2, y2, x, y, (o.w || 1.3), o.c, k * 1.3, o.y0 || 0, o.y1 || H);
    }
  }
  ripple(y0, y1, amp, phase, cx, cy, wl = 0.05, fall = 560) {
    if (amp < 0.2) return;
    const d = this.cv.d, s = this.tmp;
    s.set(d.subarray(y0 * W * 3, y1 * W * 3), y0 * W * 3);
    for (let y = y0; y < y1; y++) {
      let p = y * W * 3;
      const dy = y - cy;
      for (let x = 0; x < W; x++, p += 3) {
        const dx = x - cx, r = Math.sqrt(dx * dx + dy * dy) + 1e-3, q = amp * Math.sin(r * wl - phase) * Math.exp(-r / fall) / r;
        let u = x + dx * q, v = y + dy * q;
        u = u < 0 ? 0 : u > W - 1.01 ? W - 1.01 : u;
        v = v < y0 ? y0 : v > y1 - 1.01 ? y1 - 1.01 : v;
        const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv, i = (iv * W + iu) * 3, j = iv + 1 < y1 ? i + W * 3 : i;
        for (let k = 0; k < 3; k++) {
          const a = s[i + k] + (s[i + 3 + k] - s[i + k]) * fu, b = s[j + k] + (s[j + 3 + k] - s[j + k]) * fu;
          d[p + k] = a + (b - a) * fv;
        }
      }
    }
  }
  glitch(y0, y1, seed, amt) {
    const rnd = mulberry(seed), d = this.cv.d, s = this.tmp;
    s.set(d.subarray(y0 * W * 3, y1 * W * 3), y0 * W * 3);
    let y = y0;
    while (y < y1) {
      const h = 6 + Math.floor(rnd() * 58), off = rnd() < 0.55 ? Math.round((rnd() - 0.5) * amt) : 0, ye = Math.min(y1, y + h);
      if (off) for (let yy = y; yy < ye; yy++) for (let x = 0; x < W; x++) {
        const p = (yy * W + x) * 3, q = (yy * W + clamp(x + off, 0, W - 1)) * 3;
        d[p] = s[(yy * W + clamp(x + off + 5, 0, W - 1)) * 3];
        d[p + 1] = s[q + 1];
        d[p + 2] = s[(yy * W + clamp(x + off - 5, 0, W - 1)) * 3 + 2];
      }
      y = ye;
    }
  }
  burstBG(c0, c1, ray, rot, seed, spans) { // 放射爆裂底
    const d = this.cv.d, pr = this.polar.r, pa = this.polar.a, nt = this.noise;
    for (let y = 0; y < H; y++) {
      const xa = spans ? spans[y * 2] : 0, xb = spans ? spans[y * 2 + 1] : W;
      for (let x = xa; x < xb; x++) {
        const i = y * W + x, r = pr[i], a = pa[i], p = i * 3;
        const n1 = nz(nt, (a / TAU + 0.5) * 512 * 3 + rot * 120 + seed * 37, r * 0.10 - rot * 260), n2 = 0.5 + 0.5 * Math.cos(a * 18 + rot * 2 + seed);
        let q = clamp((n1 - 0.44) * 4.2) * 0.75 + n2 * 0.22;
        q *= smooth(40, 360, r);
        const g = clamp(r / 760), cen = Math.exp(-r * r / 52000);
        d[p] = lerp(c0[0], c1[0], g) + ray[0] * q * 0.6 + cen * ray[0] * 0.55;
        d[p + 1] = lerp(c0[1], c1[1], g) + ray[1] * q * 0.6 + cen * ray[1] * 0.55;
        d[p + 2] = lerp(c0[2], c1[2], g) + ray[2] * q * 0.6 + cen * ray[2] * 0.55;
      }
    }
  }
  // —— 字幕组件 ——
  stageTitle(f, o) { // 章节大标题：标签 + 展开字距 + 扫光
    const l = f - o.at, e = o.out - f;
    if (l < 0 || e < 0) return;
    const a = clamp(l / 9) * clamp(e / 7), cx = W / 2, y = o.y || 512, o0 = easeOut(1 - clamp(e / 8));
    darkBand(this.cv, cx, y + 4, 470, 92, 0.62 * a, BAR, H - BAR);
    const tr = lerp(54, 14, easeOut(l / 26, 4)) + l * 0.05 + o0 * 40;
    const sz = o.size || 92;
    drawText(this.cv, this.font, { str: o.cn, size: sz, x: cx, y, style: o.style, alpha: a, track: tr, glow: 0.75 + 0.9 * Math.exp(-l / 7), sweep: smooth(8, 34, l) < 1 && l > 7 ? (l - 8) / 26 : undefined, mb: l < 5 || o0 > 0.1 ? { n: 12, dx: 0, dy: 0, dz: l < 5 ? 0.16 * (1 - l / 5) : 0.16 * o0 } : undefined, per: (i, n0) => {
      const p = clamp((l - Math.abs(i - (n0 - 1) / 2) * 1.6) / 9);
      return { a: p, s: 1 + 0.4 * (1 - easeOut(p)), dy: 16 * (1 - easeOut(p)) };
    }, y0: BAR, y1: H - BAR });
    const ta = clamp((l - 5) / 8) * clamp(e / 6), tw = this.font.width(o.tag, 27, 14), lw = 130 * easeOut((l - 4) / 14);
    drawText(this.cv, this.font, { str: o.tag, size: 27, x: cx + 7, y: y - sz * 0.86, style: o.tagStyle || 'cream', alpha: ta, track: 14, y0: BAR, y1: H - BAR });
    hLine(this.cv, cx - tw / 2 - 26 - lw, cx - tw / 2 - 26, y - sz * 0.86, 1.1, o.line, ta);
    hLine(this.cv, cx + tw / 2 + 26, cx + tw / 2 + 26 + lw, y - sz * 0.86, 1.1, o.line, ta);
    drawText(this.cv, this.font, { str: o.en, size: 18, x: cx, y: y + sz * 0.78, style: 'white', alpha: clamp((l - 8) / 8) * clamp(e / 6) * 0.92, track: 7.5 + l * 0.03, ol: 0.5, y0: BAR, y1: H - BAR });
  }
  skillTitle(f, o) { // 左下技能名：逐字滑入 + 斜体 + 运动模糊
    const l = f - o.at, e = o.out - f;
    if (l < 0 || e < 0) return;
    const x = o.x || 86, y = o.y || 540, sz = o.size || 70, oq = easeIn(1 - clamp(e / 5), 2), a = 1 - oq;
    darkBand(this.cv, x + 210, y + 8, 430, 88, 0.62 * clamp(l / 5) * a, BAR, H - BAR);
    const bh = easeOut(l / 7) * 92;
    for (let i = -1; i <= 1; i++) addStreakLine(this.cv, x - 18 + 13, y + 8 - bh / 2, x - 18 - 13, y + 8 + bh / 2, 2.6, STYLE[o.style].glow.map((q) => q * 0.75 + 0.3), 1.0 * a, BAR, H - BAR);
    drawText(this.cv, this.font, { str: o.cn, size: sz, x: x + oq * 90 + l * 0.22, y: y - 6, align: 'l', style: o.style, alpha: a, track: 3, skew: 0.14, glow: 0.7 + 1.1 * Math.exp(-l / 5), sweep: l > 8 && l < 26 ? (l - 8) / 18 : undefined, mb: l < (o.fast ? 3 : 6) ? { n: 16, dx: 46 * (1 - l / (o.fast ? 3 : 6)), dy: 0 } : oq > 0.05 ? { n: 14, dx: 60 * oq, dy: 0 } : undefined, per: (i) => {
      const p = clamp((l + 1 - i * 0.75) / (o.fast ? 3.4 : 6));
      return { dx: -84 * (1 - easeOut(p, 4)), a: clamp(p * 1.8), s: 1 + 0.28 * (1 - easeOut(p)) };
    }, y0: BAR, y1: H - BAR });
    drawText(this.cv, this.font, { str: o.en, size: 18, x: x + 2 + oq * 60 + l * 0.12, y: y + sz * 0.72, align: 'l', style: 'white', alpha: clamp((l - (o.fast ? 2 : 5)) / (o.fast ? 3 : 6)) * a * 0.95, track: 5.2, skew: 0.12, ol: 0.55, y0: BAR, y1: H - BAR });
  }
  slamTitle(f, o) { // 居中重锤大字
    const l = f - o.at, e = o.out - f;
    if (l < 0 || e < 0) return;
    const k = easeOut(l / 5, 4), oq = easeIn(1 - clamp(e / 5), 2), sc = lerp(2.5, 1, k) + l * 0.0022 + oq * 0.45, a = clamp((l + 1) / 2) * (1 - oq), sh = 13 * Math.exp(-l / 3.2), y = o.y || 352, sz = o.size || 138;
    darkBand(this.cv, W / 2, y, 520, 130, 0.5 * a * clamp(l / 4), BAR, H - BAR);
    drawText(this.cv, this.font, { str: o.cn, size: sz, x: W / 2 + Math.sin(f * 5.1) * sh, y: y + Math.cos(f * 7.3) * sh, style: o.style, alpha: a, track: 10, scale: sc, skew: 0.06, glow: 0.8 + 1.5 * Math.exp(-l / 6), sweep: l > 6 && l < 24 ? (l - 6) / 18 : undefined, mb: l < 4 ? { n: 18, dz: 0.3 * (1 - l / 4) } : oq > 0.05 ? { n: 16, dz: 0.26 * oq } : undefined, y0: BAR, y1: H - BAR });
    if (o.en) drawText(this.cv, this.font, { str: o.en, size: 21, x: W / 2, y: y + sz * 0.74, style: 'white', alpha: clamp((l - 5) / 5) * (1 - oq), track: 9 + l * 0.06, ol: 0.6, y0: BAR, y1: H - BAR });
  }
  // —— 主入口 ——
  render(f) {
    const cv = this.cv, t = f / FPS;
    if (f < 120) this.sceneIntro(f, t);
    else if (f < 750) this.sceneGame(f, t);
    else this.sceneCTA(f, t);
    return this.finish(f);
  }
  finish(f) { // 黑边 + 胶片颗粒 + 片头片尾淡入淡出 + 抖动量化
    const d = this.cv.d, out = Buffer.allocUnsafe(W * H * 3), bh0 = barH(f);
    if (bh0 > 0) {
      for (let y = 0; y < H; y++) {
        const cov = Math.min(1, clamp(bh0 - y, 0, 1) + clamp(bh0 - (H - 1 - y), 0, 1));
        if (cov > 0) for (let p = y * W * 3; p < (y + 1) * W * 3; p++) d[p] *= 1 - cov;
      }
    }
    if (this.barText) {
      this.barText();
      this.barText = null;
    }
    const bh = 0, rnd = mulberry(f * 7 + 1), gx = (rnd() * 512) | 0, gy = (rnd() * 512) | 0, g = this.grain, fade = smooth(-1, 11, f) * (f > 872 ? Math.pow(Math.cos(clamp((f - 872) / 26.5) * PI / 2), 1.5) : 1);
    for (let y = 0; y < H; y++) {
      const cov = clamp(bh - y, 0, 1) + clamp(bh - (H - 1 - y), 0, 1), m = (1 - Math.min(1, cov)) * fade;
      let p = y * W * 3;
      if (m <= 0) {
        out.fill(0, p, p + W * 3);
        continue;
      }
      const go = ((y + gy) & 511) * 512;
      for (let x = 0; x < W; x++, p += 3) {
        const n0 = g[go + ((x + gx) & 511)] * 0.0135;
        for (let k = 0; k < 3; k++) {
          let v = d[p + k];
          v = v < 0 ? 0 : v;
          if (v > 0.82) v = 0.82 + 0.18 * (1 - Math.exp(-(v - 0.82) / 0.18));
          const q = v * 255 * m + n0 * (0.35 + 1.3 * v * (1 - v) * 2) * m + 0.5;
          out[p + k] = q < 0 ? 0 : q > 255 ? 255 : q;
        }
      }
    }
    return out;
  }
}

// ============================================================================
// 10. 分镜：片头（0–4s）
// ============================================================================
const GOLD = [1, 0.72, 0.3], CYAN = [0.4, 0.85, 1], VIO = [0.74, 0.36, 1], RED = [1, 0.22, 0.26], WHITE = [1, 1, 1];
const decay = (l, tau) => (l < 0 ? 0 : Math.exp(-l / tau));
Renderer.prototype.sceneIntro = function (f, t) {
  const cv = this.cv, font = this.font;
  if (f < 60) { // —— 星海主视觉 + 标题
    const zq = f >= 50 ? easeIn((f - 50) / 10, 2.4) : 0;
    this.skyBG(t, { z: 1.03 + 0.035 * t + zq * 0.9, y: lerp(0.475, 0.492, t / 2), gain: 1.02 });
    this.stars(t, { n: 460, k: smooth(0, 14, f), warp: zq * 0.55 });
    if (f >= 12 && f < 34) {
      const q = (f - 12) / 22, x = lerp(1120, 560, q), y = lerp(40, 196, q);
      addStreakLine(cv, x + 150, y - 42, x, y, 1.5, [0.9, 0.95, 1], Math.sin(PI * q) * 1.2);
      addStar(cv, x, y, 10, 0.9, WHITE, Math.sin(PI * q) * 0.9);
    }
    const rad = 262 + f * 0.75 + zq * 560, mk = smooth(3, 24, f) * 0.46 * (1 - zq * 0.6);
    this.magicCircle(W / 2, 340, rad, t * 0.36, mk, 1, [1, 0.7, 0.3], [0.5, 0.66, 1]);
    addGauss(cv, W / 2, 340, 330, [0.5, 0.34, 0.9], 0.16 * smooth(2, 20, f));
    this.dust(t, { n: 70, seed: 3, c: [1, 0.82, 0.5], k: 0.55 * smooth(4, 20, f), vy: -16, vx: 8 });
    darkBand(cv, W / 2, 345, 520, 120, 0.42 * smooth(6, 22, f), 0, H);
    const ty = 338, tz = 1 + f * 0.0011 + zq * 3.4, ta = f >= 55 ? 1 - (f - 54) / 6 : 1;
    drawText(cv, font, { str: '星辰小法师 3D', size: 124, x: W / 2, y: ty, style: 'gold', alpha: ta, track: lerp(38, 7, easeOut((f - 5) / 34, 4)), scale: tz, glow: 0.75 + 1.1 * Math.exp(-Math.pow((f - 24) / 9, 2)), sweep: f >= 26 && f <= 48 ? (f - 26) / 22 : undefined, mb: zq > 0.02 ? { n: 7, dz: 0.42 * zq } : undefined, per: (i) => {
      const p = clamp((f - 6 - i * 2.3) / 12);
      return { a: p, s: 1 + 0.5 * (1 - easeOut(p)), dy: -14 * (1 - easeOut(p)) };
    }
    });
    const sa = smooth(24, 36, f) * (1 - zq * 1.4), st = '第17组 · 星辰小队 出品', sw = font.width(st, 31, 9);
    if (sa > 0.01) {
      const sy = 446, lw = 150 * easeOut((f - 26) / 16);
      drawText(cv, font, { str: st, size: 31, x: W / 2 + 4, y: sy, style: 'cream', alpha: sa, track: 9 });
      hLine(cv, W / 2 - sw / 2 - 30 - lw, W / 2 - sw / 2 - 30, sy, 1.1, GOLD, sa);
      hLine(cv, W / 2 + sw / 2 + 30, W / 2 + sw / 2 + 30 + lw, sy, 1.1, GOLD, sa);
    }
    drawText(cv, font, { str: 'STAR MAGE 3D · OFFICIAL TRAILER', size: 18, x: W / 2 + 6, y: 238, style: 'white', alpha: smooth(16, 30, f) * 0.85 * (1 - zq * 1.4), track: 11, ol: 0.4 });
    addFlare(cv, lerp(330, 960, smooth(18, 48, f)), ty + 6, 0.62 * Math.exp(-Math.pow((f - 26) / 10, 2)), [1, 0.78, 0.48]);
    vignette(cv, this.polar, 0.5);
    flash(cv, [1, 0.97, 0.9], f >= 56 ? easeIn((f - 55) / 4, 1.6) : 0);
    return;
  }
  const card = (l, o) => { // —— 角色闪切卡
    const z = 1 + 0.16 * (1 - easeOut(l / 7)) + l * 0.0035;
    this.burstBG(o.c0, o.c1, o.ray, t * 1.2, o.seed);
    this.magicCircle(o.cx, 372, 330 * z, t * 1.4 * o.dir, 0.34, 1, o.mc, o.mc2);
    addGauss(cv, o.cx, 380, 250, o.ray, 0.3);
    const sx = Math.sin(f * 4.7) * 9 * decay(l, 3), sy = Math.cos(f * 6.1) * 7 * decay(l, 3);
    this.sprite(o.key, o.cx + o.dir * l * 1.5 + sx, 384 + sy, o.sc * z, { glow: o.ray, glowK: 0.75, rim: o.rim, rimDx: o.dir > 0 ? 7 : -7 });
    speedLines(cv, this.polar, f >> 1, 0.5 * decay(l, 7) + 0.1, o.ray, 330, 0, H);
    this.sparks(l, { x: o.cx, y: 380, n: 60, seed: o.seed * 9, v: 1500, life: 20, c: o.ray, k: 1.1 });
    bloomPass(cv, 0, H, { thr: 0.8, near: 0.2, wide: 0.24, tint: o.ray, streak: 0.1 * decay(l, 6), streakTint: o.ray });
    const tx = o.tx, q = easeOut(l / 6, 4);
    darkBand(cv, tx, 372, 360, 120, 0.4 * q, 0, H);
    drawText(cv, font, { str: o.tag, size: 27, x: tx - o.dir * 120 * (1 - q) + 8, y: 300, style: 'white', alpha: clamp(l / 3), track: 16 });
    drawText(cv, font, { str: o.name, size: 92, x: tx - o.dir * 190 * (1 - q) - o.dir * l * 0.7, y: 372, style: o.style, alpha: clamp((l + 1) / 2), track: 4, skew: 0.1, glow: 1 + 1.2 * decay(l, 5), mb: l < 5 ? { n: 6, dx: 90 * (1 - l / 5) } : undefined, sweep: l > 4 ? (l - 4) / 11 : undefined });
    drawText(cv, font, { str: o.en, size: 22, x: tx - o.dir * 80 * (1 - q) + 6, y: 446, style: 'white', alpha: clamp((l - 2) / 4) * 0.95, track: 9, skew: 0.1 });
    vignette(cv, this.polar, 0.5);
    flash(cv, o.fl, [0.62, 0.34, 0.16, 0.06][l] || 0);
  };
  const MAGE = { key: 'mage', seed: 1, c0: [0.12, 0.26, 0.62], c1: [0.015, 0.03, 0.16], ray: [0.5, 0.74, 1], mc: [1, 0.8, 0.42], mc2: [0.6, 0.8, 1], rim: [0.4, 0.46, 0.5], fl: [0.9, 0.96, 1] }, CAT = { key: 'boss', seed: 2, c0: [0.5, 0.05, 0.13], c1: [0.07, 0, 0.06], ray: [1, 0.42, 0.3], mc: [1, 0.62, 0.3], mc2: [1, 0.3, 0.4], rim: [0.75, 0.3, 0.2], fl: [1, 0.86, 0.8] };
  if (f < 75) return card(f - 60, Object.assign({ cx: 880, dir: 1, sc: 0.84, tx: 372, tag: '主 角', name: '星辰小法师', en: 'THE STAR MAGE', style: 'ice' }, MAGE));
  if (f < 90) return card(f - 75, Object.assign({ cx: 400, dir: -1, sc: 0.84, tx: 908, tag: '深海大魔王', name: '皇冠小黑猫', en: 'THE CROWNED CAT', style: 'crimson' }, CAT));
  if (f < 105) { // —— 双眼特写连切
    const a = f < 98, l = a ? f - 90 : f - 98, o = a ? MAGE : CAT, z = 2.35 + l * 0.055 + 0.5 * (1 - easeOut(l / 4));
    this.burstBG(o.c0, o.c1, o.ray, t * 2, o.seed + 4);
    this.sprite(o.key, W / 2 + (a ? 1 : -1) * (26 - l * 5) + Math.sin(f * 5.3) * 10 * decay(l, 2.5), 372 + Math.cos(f * 4.1) * 8 * decay(l, 2.5), z, { px: 512, py: a ? 452 : 440, glow: o.ray, glowK: 0.5 });
    speedLines(cv, this.polar, f, 0.62, o.ray, 300, 0, H, 120);
    bloomPass(cv, 0, H, { thr: 0.82, near: 0.2, wide: 0.26, tint: o.ray, streak: 0.16, streakTint: o.ray });
    addFlare(cv, a ? 470 : 800, 350, 0.5 * decay(l, 4), o.ray);
    vignette(cv, this.polar, 0.62, 0, H, 0.35);
    flash(cv, o.fl, a ? [0.32, 0.14][l] || 0 : [0.14, 0.05][l] || 0);
    return;
  }
  // —— VS 斜切对峙
  const l = f - 105, k = backOut((l + 1) / 6, 1.1), sl = 0.3, zz = 1 + (l > 9 ? easeIn((l - 9) / 6, 2) * 0.35 : 0);
  cv.fill(0.62, 0.5, 0.34);
  const side = (o, left) => {
    const sp = new Int32Array(H * 2), off = (left ? -1 : 1) * 440 * (1 - k);
    for (let y = 0; y < H; y++) {
      const xb = Math.round(W / 2 + (H / 2 - y) * sl + off);
      if (left) {
        sp[y * 2] = 0;
        sp[y * 2 + 1] = clamp(xb, 0, W);
      } else {
        sp[y * 2] = clamp(xb, 0, W);
        sp[y * 2 + 1] = W;
      }
    }
    this.burstBG(o.c0, o.c1, o.ray, t * 1.6 * (left ? 1 : -1), o.seed + 7, sp);
    this.sprite(o.key, (left ? 330 : 955) + off + (left ? 1 : -1) * l * 1.6, 410, 1.12 * zz, { spans: sp, glow: o.ray, glowK: 0.7, rim: o.rim, rimDx: left ? 7 : -7 });
  };
  side(MAGE, true);
  side(CAT, false);
  const bx = W / 2;
  for (let i = 0; i < 3; i++) addBolt(cv, boltPath(bx + H / 2 * sl, -10, bx - H / 2 * sl, H + 10, 120, 900 + (f >> 1) * 7 + i, 6), i ? 1.2 : 2.4, i ? [0.7, 0.8, 1] : [1, 0.8, 0.5], (i ? 0.55 : 1) * clamp(l / 3), 0, H);
  bloomPass(cv, 0, H, { thr: 0.8, near: 0.24, wide: 0.28, tint: [1, 0.85, 0.75], streak: 0.12, streakTint: [1, 0.75, 0.5] });
  this.sparks(l - 4, { x: bx, y: H / 2, n: 90, seed: 51, v: 1700, life: 16, c: [1, 0.8, 0.45], k: 1.2 });
  if (l >= 4) {
    const q = l - 4;
    drawText(cv, font, { str: 'VS', size: 210, x: bx + Math.sin(f * 5) * 9 * decay(q, 3), y: H / 2 + Math.cos(f * 7) * 9 * decay(q, 3), style: 'gold', scale: lerp(2.8, 1, easeOut(q / 4, 4)) * zz, alpha: clamp((q + 1) / 2), skew: 0.16, track: -6, glow: 1.2 + 1.6 * decay(q, 4), mb: q < 3 ? { n: 6, dz: 0.4 * (1 - q / 3) } : undefined, ol: 1 });
    addFlare(cv, bx, H / 2, 0.9 * decay(q, 5), [1, 0.8, 0.5]);
  }
  vignette(cv, this.polar, 0.45);
  flash(cv, WHITE, Math.max([0.2, 0.08][l] || 0, l === 4 ? 0.14 : 0, l >= 11 ? easeIn((l - 10) / 4, 1.5) : 0));
};

// ============================================================================
// 11. 分镜：实机高光混剪（4–25s）
// ============================================================================
const burstFlash = (l, a = 0.85, tau = 1.7) => (l < 0 ? 0 : a * Math.exp(-l / tau));
const B_GOLD = { thr: 0.84, near: 0.15, wide: 0.17, tint: [1, 0.8, 0.52], streak: 0.05, streakTint: [1, 0.7, 0.36] }, B_SEA = { thr: 0.76, near: 0.18, wide: 0.22, tint: [0.72, 0.86, 1], streak: 0.06, streakTint: [0.4, 0.7, 1] };
const E_GOLD = (k, o) => Object.assign({ k, c: [1, 0.6, 0.18], thr: 0.9, vy: 300 }, o), E_SEA = (k, o) => Object.assign({ k, c: [0.25, 0.62, 1], thr: 0.9, vy: 220 }, o), E_VIO = (k, o) => Object.assign({ k, c: [0.4, 0.16, 0.98], thr: 0.89, vy: 320 }, o);
const A_GOLD = E_GOLD(0.4, { thr: 0.955, c: [1, 0.74, 0.34] }), A_SEA = E_SEA(0.4, { thr: 0.955, c: [0.5, 0.8, 1] });
const Y0 = BAR, Y1 = H - BAR;
const SHOTS = [
  // ---------- 第一关 · 黄金夕阳海岛 ----------
  { f0: 120, f1: 165, clip: 'run', look: 'gold', in: 'flash', out: 'whipL', time: (l, k) => 0.79 + 0.8 * k, cam: (k) => ({ x: 0.5, y: lerp(0.4, 0.425, k), z: lerp(1.18, 1.05, easeOut(k, 2)), r: lerp(0.008, -0.004, k) }), E: A_GOLD, bloom: B_GOLD, shake: [[0, 16]],
    fx: (R, c) => {
      R.dust(c.t, { n: 80, seed: 12, c: [1, 0.76, 0.36], k: 0.75, vx: -46, vy: -24, y0: Y0, y1: Y1 });
      R.sparks(c.l, { x: 620, y: 400, n: 90, seed: 8, v: 1500, life: 26, c: GOLD, k: 1.2, y0: Y0, y1: Y1 });
      addRing(R.cv, 620, 430, 60 + 900 * easeOut(c.l / 16), 24, GOLD, 0.5 * decay(c.l, 6), 0.5, Y0, Y1);
    },
    fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.15, [1, 0.7, 0.34], Y0, Y1, -0.62);
      addFlare(R.cv, 1010 - c.l * 2.2, 160, 0.24 + 0.36 * decay(c.l, 9), [1, 0.7, 0.34], Y0, Y1);
    }
  },
  { f0: 165, f1: 195, clip: 'sea', look: 'gold', in: 'whipL', out: 'zoom', time: (l, k) => 3.02 + 1.12 * k, cam: (k) => ({ x: 0.5, y: 0.44, z: lerp(1.04, 1.16, k), r: lerp(-0.006, 0.006, k) }), E: A_GOLD, bloom: B_GOLD,
    fx: (R, c) => R.dust(c.t, { n: 80, seed: 14, c: [1, 0.8, 0.4], k: 0.75, vx: -60, vy: -30, y0: Y0, y1: Y1 }), fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.13, [1, 0.72, 0.38], Y0, Y1, -0.5);
      addFlare(R.cv, 330 + c.l * 5, 182, 0.24, [1, 0.72, 0.36], Y0, Y1);
    }
  },
  { f0: 195, f1: 218, clip: 'dash', look: 'gold', in: 'zoom', out: 'white', time: (l) => (l < 15 ? 4.45 + 0.35 * (l / 15) : 4.838 + 0.26 * ((l - 15) / 8)), cam: (k, l) => ({ x: 0.5, y: 0.5, z: l < 15 ? lerp(1.06, 1.24, easeInOut(l / 15)) : lerp(1.3, 1.06, easeOut((l - 15) / 8)) }), E: (c) => (c.l < 14 ? A_GOLD : E_GOLD(1, { vy: 520 })), bloom: B_GOLD, shake: [[15, 24]], flashAt: [[15, 0.5, [1, 0.88, 0.55]]],
    fx: (R, c) => {
      const q = c.l - 15;
      R.dust(c.t, { n: 50, seed: 16, c: GOLD, k: 0.6, vx: -50, vy: -30, y0: Y0, y1: Y1 });
      speedLines(R.cv, R.polar, c.f, q < 0 ? 0.25 * smooth(8, 15, c.l) : 0.75 * decay(q, 6), [1, 0.85, 0.55], 270, Y0, Y1);
      if (q >= 0) {
        R.sparks(q, { x: 640, y: 420, n: 110, seed: 19, v: 1900, life: 22, c: GOLD, k: 1.4, y0: Y0, y1: Y1 });
        addRing(R.cv, 640, 470, 50 + 1000 * easeOut(q / 12), 30, GOLD, 0.8 * decay(q, 5), 0.42, Y0, Y1);
      }
    }
  },
  { f0: 218, f1: 240, look: 'gold', in: 'white', out: 'none', bg: { clip: 'dash', time: 5.1, cam: { x: 0.5, y: 0.5, z: 1.1 } }, panels: (c) => [0, 1, 2].map((i) => ({ clip: 'rollP', time: 8.70 + i * 0.065 + 0.36 * (c.l / 21), cam: { x: 0.5, y: 0.6 + (i - 1) * 0.015, z: 1.03 + 0.07 * c.k }, enter: i * 2.5 - 2 })), E: E_GOLD(0.9, { vy: 420, thr: 0.945 }), bloom: B_GOLD, line: GOLD,
    fx: (R, c) => {
      [0, 3, 6].forEach((q, i) => R.sparks(c.l - q, { x: 213 + i * 427, y: 420, n: 40, seed: 60 + i, v: 900, life: 18, c: GOLD, k: 1, y0: Y0, y1: Y1 }));
    }, fx2: (R, c) => speedLines(R.cv, R.polar, c.f >> 1, 0.2, [1, 0.85, 0.6], 420, Y0, Y1) },
  { f0: 240, f1: 255, clip: 'ice', look: 'gold', in: 'whipR', out: 'cut', time: (l, k) => 5.8 + 0.52 * k, cam: (k) => ({ x: 0.5, y: 0.5, z: lerp(1.42, 1.28, k) }), E: E_SEA(0.75, { c: [0.3, 0.74, 1] }), bloom: Object.assign({}, B_SEA, { wide: 0.3 }), shake: [[0, 10]], flashAt: [[0, 0.5, [0.75, 0.95, 1]]],
    fx: (R, c) => {
      R.sparks(c.l, { x: 640, y: 350, n: 80, seed: 31, v: 1300, life: 18, c: [0.6, 0.9, 1], k: 1.2, y0: Y0, y1: Y1 });
      addRing(R.cv, 640, 400, 40 + 620 * easeOut(c.l / 13), 22, [0.5, 0.88, 1], 0.75 * decay(c.l, 6), 0.5, Y0, Y1);
      R.magicCircle(640, 452, 300, c.t * 2, 0.42 * decay(c.l, 14), 0.34, [0.55, 0.9, 1], [0.85, 0.95, 1], Y0, Y1);
    }
  },
  { f0: 255, f1: 270, clip: 'bolt', look: 'gold', in: 'cut', out: 'cut', time: (l, k) => 6.86 + 0.4 * k, cam: (k) => ({ x: 0.5, y: 0.36, z: lerp(1.1, 1.2, k) }), E: null, bloom: Object.assign({}, B_SEA, { wide: 0.28, tint: [0.8, 0.7, 1] }), shake: [[0, 18]], flashAt: [[0, 0.55, [0.9, 0.85, 1]], [7, 0.1, [0.9, 0.85, 1]]],
    fx: (R, c) => {
      const a = c.l < 5 ? 1 : c.l >= 7 && c.l < 11 ? 0.8 : 0;
      if (a) [[560, 300, 11], [760, 330, 12], [430, 420, 13]].forEach(([x, y, s], i) => addBolt(R.cv, boltPath(x + (i - 1) * 90, 70, 640 + (x - 640) * 0.35, y, 150, s * 91 + (c.l >> 1) * 17, 6), i ? 1.6 : 2.6, VIO, a * (i ? 0.75 : 1.1), Y0, Y1));
      R.sparks(c.l, { x: 640, y: 340, n: 70, seed: 41, v: 1400, life: 16, c: [0.85, 0.75, 1], k: 1.2, y0: Y0, y1: Y1 });
      R.magicCircle(640, 452, 300, -c.t * 2.4, 0.4 * decay(c.l, 14), 0.34, VIO, [1, 0.85, 0.5], Y0, Y1);
    }
  },
  { f0: 270, f1: 300, clip: 'reso', look: 'gold', in: 'flash', fA: 0.62, fc: [1, 0.86, 0.5], out: 'zoom', vig: 0.66, time: (l) => (l < 7 ? 7.452 + 0.062 * (l / 7) : l < 15 ? 7.514 + 0.1 * ((l - 7) / 8) : 7.614 + 0.4 * ((l - 15) / 15)), cam: (k) => ({ x: 0.5, y: 0.335, z: lerp(1.06, 1.3, easeInOut(k)) }), E: (c) => E_GOLD(1 - smooth(11, 18, c.l), { thr: 0.86, vy: -200, sy: 0.62, c: [1, 0.44, 0.06] }), bloom: Object.assign({}, B_GOLD, { thr: 0.88, wide: 0.12, near: 0.1 }), shake: [[0, 26]],
    fx: (R, c) => {
      const l = c.l;
      R.magicCircle(640, 360, 250 + 190 * easeOut(l / 14), c.t * 1.6, 0.5 * decay(l, 20), 1, [1, 0.78, 0.36], [1, 0.9, 0.6], Y0, Y1);
      [0, 4, 8].forEach((q) => {
        if (l >= q) addRing(R.cv, 640, 360, 70 + 760 * easeOut((l - q) / 18), 18, [1, 0.8, 0.4], 0.6 * decay(l - q, 8), 1, Y0, Y1);
      });
      R.sparks(l, { x: 640, y: 360, n: 150, seed: 77, v: 2100, life: 30, c: GOLD, k: 1.3, sq: 1, y0: Y0, y1: Y1 });
      speedLines(R.cv, R.polar, c.f >> 1, 0.5 * decay(l, 9), [1, 0.85, 0.5], 290, Y0, Y1);
      addFlare(R.cv, 640, 360, 0.6 * decay(l, 7), GOLD, Y0, Y1);
    }
  },
  { f0: 300, f1: 345, clip: 'wing', look: 'gold', in: 'flash', out: 'zoom', time: (l) => (l < 12 ? 9.665 + 0.27 * (l / 12) : 9.935 + 0.62 * ((l - 12) / 33)), cam: (k, l) => ({ x: 0.5, y: lerp(0.2, 0.225, k), z: l < 12 ? lerp(1.22, 1.04, easeOut(l / 12)) : lerp(1.04, 1.3, easeInOut((l - 12) / 33)), r: lerp(-0.02, 0.012, k) }), E: E_GOLD(1, { thr: 0.88, vy: 620, sy: 0.22, c: [1, 0.46, 0.1] }), bloom: Object.assign({}, B_GOLD, { wide: 0.22, tint: [1, 0.68, 0.46] }), shake: [[0, 24], [12, 16]], flashAt: [[12, 0.2, [1, 0.85, 1]]],
    fx: (R, c) => {
      const l = c.l, rnd = mulberry(71);
      for (let i = 0; i < 190; i++) {
        const a0 = rnd() * TAU, sp = 0.55 + rnd() * 0.9, hh = rnd(), yy = (hh + c.t * sp) % 1, rr = (70 + 150 * yy + rnd() * 34), a = a0 + c.t * (5.5 + sp * 3) + yy * 7, x = 640 + Math.cos(a) * rr, y = 632 - yy * 560, fr = 0.55 + 0.45 * Math.sin(a), k = fr * Math.sin(PI * Math.min(1, yy * 1.05)) * smooth(0, 6, l) * (1 - 0.55 * smooth(26, 44, l));
        const x2 = 640 + Math.cos(a - 0.24) * rr, y2 = y + 14;
        addStreakLine(R.cv, x2, y2, x, y, 1.4 + fr * 1.4, yy < 0.5 ? [1, 0.5, 0.12] : [1, 0.74, 0.4], k * 1.2, Y0, Y1);
      }
      R.sparks(l - 12, { x: 640, y: 300, n: 130, seed: 88, v: 1700, life: 30, c: [0.9, 0.5, 1], k: 1.2, y0: Y0, y1: Y1 });
      if (l >= 12) addRing(R.cv, 640, 300, 60 + 820 * easeOut((l - 12) / 18), 24, VIO, 0.7 * decay(l - 12, 8), 0.8, Y0, Y1);
      speedLines(R.cv, R.polar, c.f >> 1, 0.6 * decay(l, 8) + 0.5 * decay(l - 12, 6), [1, 0.8, 0.7], 300, Y0, Y1);
    },
    fx2: (R, c) => addFlare(R.cv, 640, 300, 0.75 * decay(c.l - 12, 10), [0.9, 0.6, 1], Y0, Y1) },
  { f0: 345, f1: 390, clip: 'fly', look: 'gold', in: 'zoom', out: 'whipL', time: (l, k) => 10.95 + 1.95 * k, cam: (k) => ({ x: lerp(0.52, 0.48, k), y: lerp(0.215, 0.25, k), z: lerp(1.26, 1.07, easeInOut(k)), r: lerp(0.035, -0.03, k) }), E: A_GOLD, bloom: B_GOLD,
    fx: (R, c) => {
      R.dust(c.t, { n: 110, seed: 23, c: [1, 0.82, 0.5], k: 0.75, vx: -150, vy: 60, y0: Y0, y1: Y1 });
      const rnd = mulberry(c.f * 3 + 5);
      for (let i = 0; i < 10; i++) {
        const x = rnd() * W, y = Y0 + rnd() * 544, L = 60 + rnd() * 140;
        addStreakLine(R.cv, x, y, x - L, y + L * 0.42, 0.9, [1, 0.95, 0.85], 0.3, Y0, Y1);
      }
    }, fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.16, [1, 0.74, 0.4], Y0, Y1, -0.55);
      addFlare(R.cv, 250 + c.l * 4, 150, 0.3, [1, 0.74, 0.4], Y0, Y1);
    }
  },
  { f0: 390, f1: 405, clip: 'land', look: 'gold', in: 'whipL', out: 'cut', time: (l, k) => 13.66 + 0.38 * k, cam: (k) => ({ x: 0.5, y: lerp(0.2, 0.345, easeInOut(k)), z: lerp(1.06, 1.14, k) }), E: A_GOLD, bloom: B_GOLD, shake: [[10, 12]],
    fx: (R, c) => {
      R.dust(c.t, { n: 70, seed: 25, c: GOLD, k: 0.7, vx: -40, vy: -50, y0: Y0, y1: Y1 });
      R.sparks(c.l - 9, { x: 650, y: 490, n: 60, seed: 92, v: 1100, life: 16, c: GOLD, k: 1.1, sq: 0.4, y0: Y0, y1: Y1 });
    }
  },
  { f0: 405, f1: 420, clip: 'land', look: 'gold', in: 'flash', fA: 0.4, out: 'dive', time: (l, k) => 14.08 + 0.36 * k, cam: (k) => ({ x: lerp(0.5, 0.515, k), y: lerp(0.40, 0.455, k), z: lerp(1.14, 1.34, easeInOut(k)) }), E: A_GOLD, bloom: B_GOLD,
    fx: (R, c) => {
      R.dust(c.t, { n: 80, seed: 27, c: [1, 0.84, 0.5], k: 0.85, vx: -20, vy: -60, y0: Y0, y1: Y1 });
      speedLines(R.cv, R.polar, c.f, 0.5 * smooth(5, 14, c.l), [1, 0.9, 0.7], 300, Y0, Y1);
    }, fx2: (R, c) => addFlare(R.cv, 640, 340, 1.2 * Math.pow(smooth(4, 14, c.l), 2), [1, 0.86, 0.6], Y0, Y1, 700) },
  // ---------- 第二关 · 深海亚特兰蒂斯 ----------
  { f0: 420, f1: 435, clip: 'dive', look: 'ocean', in: 'plunge', out: 'cut', time: () => 14.655, cam: (k) => ({ x: 0.5, y: lerp(0.4, 0.43, k), z: lerp(1.04, 1.22, easeOut(k, 1.6)) }), E: A_SEA, bloom: B_SEA, shake: [[0, 30]],
    fx: (R, c) => {
      R.bubbles(c.t, { n: 130, seed: 4, k: 0.95 * (0.4 + 0.6 * decay(c.l, 14)), sp: 360, rMax: 26 });
      addRing(R.cv, 640, 360, 40 + 1100 * easeOut(c.l / 20), 40, [0.5, 0.85, 1], 0.9 * decay(c.l, 8), 0.8, Y0, Y1);
    }, fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.6, [0.4, 0.8, 1], Y0, Y1, 0.4);
      R.ripple(Y0, Y1, 16 * decay(c.l, 8), c.l * 0.75, 640, 360);
    }
  },
  { f0: 435, f1: 450, clip: 'dive', look: 'ocean', in: 'cut', out: 'zoom', time: () => 14.80, cam: (k) => ({ x: 0.5, y: lerp(0.385, 0.42, k), z: lerp(1.05, 1.2, easeOut(k, 1.6)) }), E: A_SEA, bloom: B_SEA, flashAt: [[0, 0.3, [0.7, 0.92, 1]]],
    fx: (R, c) => R.bubbles(c.t, { n: 100, seed: 4, k: 0.75, sp: 230, rMax: 22 }), fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.58, [0.4, 0.8, 1], Y0, Y1, 0.4);
      R.ripple(Y0, Y1, 5 * decay(c.l, 6), c.l * 0.75, 640, 360);
    }
  },
  { f0: 450, f1: 480, clip: 'reef', look: 'ocean', in: 'zoom', out: 'whipR', time: (l, k) => 15.6 + 0.92 * k, cam: (k) => ({ x: 0.5, y: lerp(0.18, 0.37, easeInOut(k)), z: lerp(1.05, 1.13, k) }), E: A_SEA, bloom: B_SEA, fx: (R, c) => R.bubbles(c.t, { n: 60, seed: 6, k: 0.75, sp: 120 }), fx2: (R, c) => godRays(R.cv, R.noise, c.t, 0.48, [0.4, 0.8, 1], Y0, Y1, 0.4) },
  { f0: 480, f1: 510, clip: 'reef', look: 'ocean', in: 'whipR', out: 'cut', time: (l, k) => 16.5 + 0.78 * k, cam: (k) => ({ x: lerp(0.52, 0.5, k), y: lerp(0.235, 0.2, k), z: lerp(1.08, 1.24, k), r: lerp(-0.012, 0.01, k) }), E: A_SEA, bloom: B_SEA, fx: (R, c) => {
    R.bubbles(c.t, { n: 54, seed: 8, k: 0.75, sp: 110 });
    R.dust(c.t, { n: 60, seed: 33, c: [0.5, 0.95, 1], k: 0.65, vx: 14, vy: -20, y0: Y0, y1: Y1 });
  }, fx2: (R, c) => godRays(R.cv, R.noise, c.t, 0.5, [0.4, 0.8, 1], Y0, Y1, 0.4) },
  { f0: 510, f1: 540, clip: 'boss', look: 'ocean', in: 'glitch', out: 'zoom', time: (l, k) => 17.36 + 0.7 * k, cam: (k) => ({ x: lerp(0.58, 0.64, k), y: lerp(0.25, 0.265, k), z: lerp(1.06, 1.34, easeInOut(k)), r: lerp(0.012, -0.008, k) }), E: A_SEA, bloom: B_SEA, shake: [[0, 26], [15, 14]], flashAt: [[0, 0.42, [1, 0.3, 0.35]], [15, 0.2, [1, 0.3, 0.35]]],
    fx: (R, c) => {
      R.bubbles(c.t, { n: 40, seed: 10, k: 0.6, sp: 100 });
      addRing(R.cv, 700, 330, 50 + 860 * easeOut(c.l / 18), 30, RED, 0.7 * decay(c.l, 7), 0.8, Y0, Y1);
      speedLines(R.cv, R.polar, c.f >> 1, 0.5 * decay(c.l, 7) + 0.4 * decay(c.l - 15, 6), [1, 0.4, 0.4], 300, Y0, Y1);
    }, fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.3, [0.5, 0.6, 1], Y0, Y1, 0.4);
      R.edgeTint(RED, 0.34);
    }
  },
  { f0: 540, f1: 570, clip: 'near', look: 'ocean', in: 'glitch', out: 'white', time: (l, k) => 18.87 + 0.28 * k, cam: (k) => ({ x: 0.72, y: lerp(0.2, 0.18, k), z: lerp(1.3, 1.66, easeInOut(k)), r: lerp(-0.015, 0.015, k) }), E: A_SEA, bloom: B_SEA, shake: [[0, 22], [15, 18]], flashAt: [[15, 0.32, [1, 0.35, 0.4]]],
    fx: (R, c) => {
      R.dust(c.t, { n: 60, seed: 35, c: [1, 0.5, 0.45], k: 0.7, vx: 30, vy: -30, y0: Y0, y1: Y1 });
      speedLines(R.cv, R.polar, c.f >> 1, 0.45 * decay(c.l, 7) + 0.45 * decay(c.l - 15, 7), [1, 0.45, 0.45], 310, Y0, Y1);
    }, fx2: (R) => R.edgeTint(RED, 0.4) },
  { f0: 570, f1: 585, clip: 'burst', look: 'ocean', in: 'white', fc: [0.86, 0.7, 1], out: 'zoom', time: (l, k) => 19.79 + 0.14 * k, cam: (k) => ({ x: 0.5, y: lerp(0.28, 0.25, k), z: lerp(1.04, 1.14, k), r: lerp(0.02, -0.02, k) }), E: E_VIO(1, { vy: 560, sy: 0.22, c: [0.34, 0.1, 0.95] }), bloom: Object.assign({}, B_SEA, { thr: 0.84, wide: 0.18, tint: [0.8, 0.66, 1] }), shake: [[0, 24]],
    fx: (R, c) => {
      R.bubbles(c.t, { n: 80, seed: 12, k: 0.8, sp: 260, rMax: 20 });
      R.sparks(c.l, { x: 640, y: 360, n: 110, seed: 95, v: 1800, life: 28, c: [0.8, 0.5, 1], k: 1.0, y0: Y0, y1: Y1 });
      speedLines(R.cv, R.polar, c.f >> 1, 0.5 * decay(c.l, 9), [0.85, 0.7, 1], 320, Y0, Y1);
      addRing(R.cv, 640, 420, 50 + 860 * easeOut(c.l / 18), 26, VIO, 0.6 * decay(c.l, 8), 0.6, Y0, Y1);
    }
  },
  { f0: 585, f1: 600, clip: 'rise', look: 'ocean', in: 'zoom', out: 'cut', time: (l) => 22.80 + l / 30, cam: (k) => ({ x: 0.5, y: lerp(0.21, 0.19, k), z: lerp(1.16, 1.06, easeOut(k)), r: lerp(0.03, -0.02, k) }), E: null, bloom: Object.assign({}, B_SEA, { thr: 0.82, tint: [0.8, 0.7, 1] }), shake: [[0, 14]], fx: (R, c) => {
    R.bubbles(c.t, { n: 60, seed: 13, k: 0.75, sp: 220 });
    R.sparks(c.l, { x: 640, y: 320, n: 90, seed: 96, v: 1500, life: 20, c: [0.8, 0.55, 1], k: 1.1, y0: Y0, y1: Y1 });
  }, fx2: (R) => R.edgeTint(VIO, 0.2) },
  { f0: 600, f1: 615, clip: 'duel', look: 'ocean', in: 'cut', out: 'cut', time: (l) => 21.62 + l / 30, cam: (k) => ({ x: 0.5, y: lerp(0.215, 0.195, k), z: lerp(1.14, 1.07, k), r: lerp(-0.02, 0.015, k) }), E: null, bloom: B_SEA, fx: (R, c) => {
    R.bubbles(c.t, { n: 50, seed: 14, k: 0.7, sp: 150 });
    const rnd = mulberry(c.f * 5 + 9);
    for (let i = 0; i < 8; i++) {
      const x = rnd() * W, y = Y0 + rnd() * 544, L = 60 + rnd() * 150;
      addStreakLine(R.cv, x, y, x + L, y + L * 0.3, 0.9, [0.8, 0.9, 1], 0.3, Y0, Y1);
    }
  }, fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.36, [0.45, 0.7, 1], Y0, Y1, 0.4);
      R.edgeTint(VIO, 0.22);
    }
  },
  { f0: 615, f1: 630, clip: 'cruise', look: 'ocean', in: 'cut', out: 'whipR', time: (l) => 23.29 + l / 30, cam: (k) => ({ x: 0.5, y: lerp(0.225, 0.2, k), z: lerp(1.06, 1.16, easeInOut(k)), r: lerp(0.02, -0.02, k) }), E: null, bloom: B_SEA, shake: [[0, 8]], flashAt: [[0, 0.22, [0.85, 0.7, 1]]], fx: (R, c) => {
    R.bubbles(c.t, { n: 50, seed: 15, k: 0.7, sp: 170 });
    R.sparks(c.l, { x: 640, y: 330, n: 60, seed: 97, v: 1300, life: 18, c: [0.8, 0.55, 1], k: 1, y0: Y0, y1: Y1 });
  }, fx2: (R, c) => {
      godRays(R.cv, R.noise, c.t, 0.36, [0.45, 0.7, 1], Y0, Y1, 0.4);
      R.edgeTint(VIO, 0.22);
    }
  },
  { f0: 630, f1: 645, look: 'ocean', in: 'whipR', out: 'cut', bg: { clip: 'cruise', time: 23.74, cam: { x: 0.5, y: 0.22, z: 1.15 } }, panels: (c) => [[20.62, 0.3, 0.42], [22.36, 0.26, 0.47], [23.6, 0.16, 0.42]].map(([t0, sp, y], i) => ({ clip: 'duelP', time: t0 + sp * c.k * 1.1, cam: { x: 0.5, y, z: 1.04 + 0.08 * c.k }, enter: i * 2.5 - 2 })), E: null, bloom: B_SEA, line: [0.7, 0.6, 1], fx2: (R, c) => speedLines(R.cv, R.polar, c.f >> 1, 0.2, [0.8, 0.85, 1], 420, Y0, Y1) },
  { f0: 645, f1: 660, clip: 'slam', look: 'ocean', in: 'cut', out: 'white', time: (l) => 22.36 + l / 34, cam: (k, l) => ({ x: lerp(0.5, 0.56, k), y: lerp(0.28, 0.55, easeInOut(l / 9)), z: lerp(1.06, 1.16, k), r: lerp(0.03, -0.01, k) }), E: null, bloom: B_SEA, shake: [[0, 20], [7, 22]], flashAt: [[0, 0.4, [0.8, 0.92, 1]]],
    fx: (R, c) => {
      R.sparks(c.l - 5, { x: 660, y: 380, n: 110, seed: 101, v: 1700, life: 20, c: [0.6, 0.92, 1], k: 1.2, sq: 0.7, y0: Y0, y1: Y1 });
      if (c.l >= 5) addRing(R.cv, 660, 380, 50 + 760 * easeOut((c.l - 5) / 12), 24, CYAN, 0.8 * decay(c.l - 5, 6), 0.6, Y0, Y1);
      speedLines(R.cv, R.polar, c.f, 0.5 * decay(c.l, 8), [0.8, 0.95, 1], 300, Y0, Y1);
    }
  },
  { f0: 660, f1: 690, clip: 'gold', look: 'ocean', in: 'flash', fA: 0.7, fc: [1, 0.9, 0.6], out: 'zoom', time: (l) => (l < 12 ? 24.83 + 0.075 * (l / 12) : l < 20 ? 24.905 + 0.195 * ((l - 12) / 8) : 25.1 + 0.2 * ((l - 20) / 9)), cam: (k) => ({ x: lerp(0.54, 0.56, k), y: 0.18, z: lerp(1.03, 1.2, easeInOut(k)) }), E: E_GOLD(1, { vy: 560, sy: 0.2, thr: 0.89, c: [1, 0.5, 0.08] }), bloom: Object.assign({}, B_GOLD, { wide: 0.2 }), shake: [[0, 32], [15, 14]],
    fx: (R, c) => {
      const l = c.l;
      R.magicCircle(660, 590, 420, c.t * 2, 0.5, 0.3, GOLD, [1, 0.9, 0.6], Y0, Y1);
      const rnd = mulberry(131);
      for (let i = 0; i < 90; i++) {
        const x = 660 + (rnd() - 0.5) * 700, sp = 900 + rnd() * 1300, y = Y1 - ((rnd() * 800 + sp * c.t) % 800) + 40, L = 50 + rnd() * 110;
        addStreakLine(R.cv, x, y + L, x, y, 1.1 + rnd(), [1, 0.78, 0.36], 0.45 * (0.4 + rnd() * 0.6), Y0, Y1);
      }
      [0, 5, 10, 15].forEach((q) => {
        if (l >= q) addRing(R.cv, 660, 420, 60 + 900 * easeOut((l - q) / 18), 22, GOLD, 0.55 * decay(l - q, 7), 0.5, Y0, Y1);
      });
      R.sparks(l, { x: 660, y: 340, n: 150, seed: 141, v: 2100, life: 30, c: GOLD, k: 1.3, y0: Y0, y1: Y1 });
      speedLines(R.cv, R.polar, c.f >> 1, 0.65 * decay(l, 9) + 0.12, [1, 0.85, 0.5], 320, Y0, Y1);
      addFlare(R.cv, 690, 280, 0.7 * decay(l, 8), GOLD, Y0, Y1, 640);
    }
  },
  { f0: 690, f1: 705, clip: 'ult', look: 'ocean', in: 'flash', fA: 0.7, fc: [0.9, 0.86, 1], out: 'cut', time: (l, k) => 26.43 + 0.2 * k, cam: (k) => ({ x: lerp(0.54, 0.56, k), y: 0.2, z: lerp(1.06, 1.16, k) }), E: E_VIO(1, { vy: 760, sy: 0.18, c: [0.16, 0.12, 0.86], thr: 0.88 }), bloom: Object.assign({}, B_SEA, { thr: 0.86, tint: [0.74, 0.74, 1], wide: 0.18 }), shake: [[0, 30], [7, 22]], flashAt: [[7, 0.12, [0.88, 0.86, 1]]], fx: (R, c) => boltStorm(R, c, [0, 7], 730, 340), fx2: (R, c) => addFlare(R.cv, 730, 340, 0.55 * decay(c.l % 7.5, 4), [0.75, 0.75, 1], Y0, Y1, 600) },
  { f0: 705, f1: 720, clip: 'ult', look: 'ocean', in: 'cut', out: 'cut', time: (l, k) => 27.045 + 0.13 * k, cam: (k) => ({ x: lerp(0.56, 0.585, k), y: lerp(0.215, 0.2, k), z: lerp(1.2, 1.42, easeInOut(k)) }), E: E_VIO(0.9, { vy: 760, sy: 0.18, c: [0.2, 0.2, 0.9] }), bloom: Object.assign({}, B_SEA, { thr: 0.84, tint: [0.78, 0.78, 1], wide: 0.18 }), shake: [[0, 28], [7, 24]], flashAt: [[0, 0.5, [0.95, 0.92, 1]], [7, 0.12, [0.9, 0.9, 1]]], fx: (R, c) => {
    boltStorm(R, c, [0, 7], 680, 300);
    speedLines(R.cv, R.polar, c.f >> 1, 0.5 * decay(c.l % 7.5, 5), [0.85, 0.85, 1], 320, Y0, Y1);
  }, fx2: (R, c) => addFlare(R.cv, 680, 300, 0.6 * decay(c.l % 7.5, 4), [0.75, 0.75, 1], Y0, Y1, 600) },
  { f0: 720, f1: 750, clip: 'stare', look: 'stare', in: 'none', out: 'white', time: (l, k) => 28.93 + 0.17 * k, cam: (k) => ({ x: lerp(0.5, 0.54, k), y: 0.15, z: lerp(1.18, 1.5, k) }), E: null, bloom: { thr: 0.82, near: 0.12, wide: 0.16, tint: [0.9, 0.9, 1], streak: 0.1, streakTint: [1, 0.5, 0.4] }, shake: [[15, 34]], flashAt: [[15, 0.72, [0.95, 0.94, 1]]],
    fx: (R, c) => {
      const q = c.l - 15;
      R.dust(c.t, { n: 60, seed: 45, c: [0.9, 0.9, 1], k: 0.5, vx: 8, vy: -10, y0: Y0, y1: Y1 });
      if (q >= 0 && q < 9) {
        const a = q < 2 ? 1.5 : q < 5 ? 0.95 : 0.45;
        for (let i = 0; i < 5; i++) addBolt(R.cv, boltPath(820 + (i - 2) * 250, 50, 900 + (i - 2) * 48, 372, 220, 3100 + i * 37 + (q >> 1) * 7, 6), i === 2 ? 3.4 : 1.8, i % 2 ? [1, 0.82, 0.5] : [0.7, 0.66, 1], a * (i === 2 ? 1.2 : 0.75), Y0, Y1);
        R.sparks(q, { x: 900, y: 360, n: 120, seed: 171, v: 1900, life: 16, c: [1, 0.9, 0.7], k: 1.3, y0: Y0, y1: Y1 });
        addRing(R.cv, 900, 360, 40 + 900 * easeOut(q / 14), 26, WHITE, 0.8 * decay(q, 6), 0.7, Y0, Y1);
      }
    }, fx2: (R, c) => {
      if (c.l < 15) mulAll(R.cv, lerp(0.5, 0.88, smooth(0, 10, c.l)), Y0, Y1);
      addFlare(R.cv, 900, 350, 1.1 * decay(c.l - 15, 6), [0.9, 0.9, 1], Y0, Y1, 700);
      R.edgeTint([0.2, 0.3, 0.9], 0.18);
    }
  },
];
function boltStorm(R, c, hits, tx, ty) {
  hits.forEach((h, j) => {
    const q = c.l - h;
    if (q < 0 || q >= 6) return;
    const a = q < 2 ? 1.3 : q < 4 ? 0.85 : 0.4;
    for (let i = 0; i < 4; i++) addBolt(R.cv, boltPath(tx - 20 + (i - 1.5) * 240 + j * 30, 60, tx + (i - 1.5) * 52, ty + i * 14, 190, 2000 + c.f * 3 + i * 13, 6), i === 1 ? 3.2 : 1.8, i % 2 ? [1, 0.82, 0.4] : [0.62, 0.56, 1], a * (i === 1 ? 1.15 : 0.75), Y0, Y1);
    R.sparks(q, { x: tx, y: ty, n: 70, seed: 160 + j + c.f, v: 1500, life: 12, c: [1, 0.86, 0.55], k: 1.2, y0: Y0, y1: Y1 });
    addRing(R.cv, tx, ty + 20, 40 + 600 * easeOut(q / 8), 20, [0.75, 0.75, 1], 0.6 * decay(q, 4), 0.6, Y0, Y1);
  });
}
const TEXTS = [
  { type: 'stage', at: 123, out: 163, tag: '第一关', cn: '黄金夕阳海岛', en: 'STAGE 01 · GOLDEN SUNSET ISLE', style: 'gold', line: GOLD, y: 536, size: 84 },
  { type: 'skill', at: 168, out: 194, cn: '开放海岛 自由跑图', en: 'RUN FREE ACROSS THE ISLE', style: 'gold', size: 58 },
  { type: 'skill', at: 210, out: 239, cn: '720° 星光前滚翻', en: '720° STARLIGHT ROLL', style: 'gold', size: 72 },
  { type: 'skill', at: 240, out: 256, cn: '寒冰', en: 'FROST', style: 'ice', size: 92, fast: 1 }, { type: 'skill', at: 255, out: 271, cn: '雷霆', en: 'THUNDER', style: 'violet', size: 92, fast: 1 },
  { type: 'slam', at: 270, out: 298, cn: '金色共鸣球', en: 'GOLDEN RESONANCE', style: 'gold', size: 124 },
  { type: 'skill', at: 313, out: 347, cn: '暗夜紫晶恶魔大翼', en: 'AMETHYST DEMON WINGS', style: 'violet', size: 70 }, { type: 'skill', at: 349, out: 389, cn: '高空火龙卷 · 俯瞰全岛', en: 'RIDE THE FIRE TORNADO', style: 'gold', size: 62 },
  { type: 'stage', at: 424, out: 476, tag: '第二关', cn: '深海亚特兰蒂斯', en: 'STAGE 02 · ATLANTIS OF THE DEEP', style: 'ice', line: CYAN, tagStyle: 'white', y: 536, size: 84 },
  { type: 'skill', at: 482, out: 509, cn: '荧光珊瑚 × 水母群', en: 'BIOLUMINESCENT REEF', style: 'ice', size: 62 },
  { type: 'slam', at: 510, out: 538, cn: '皇冠小黑猫 降临', en: 'BOSS BATTLE', style: 'crimson', size: 96, y: 518 },
  { type: 'skill', at: 584, out: 629, cn: '深海紫翼巡航', en: 'ABYSSAL WING CRUISE', style: 'violet', size: 72 },
  { type: 'slam', at: 660, out: 688, cn: '合体共鸣', en: 'UNION RESONANCE', style: 'ice', size: 140, y: 498 },
  { type: 'slam', at: 690, out: 718, cn: '金柱天雷', en: 'WRATH OF THUNDER', style: 'gold', size: 140, y: 498 },
  { type: 'whisper', at: 720, out: 747, hit: 735, cn: '你，准备好结印了吗？' },
];
Renderer.prototype.edgeTint = function (c, k) {
  const d = this.cv.d, pr = this.polar.r;
  for (let i = BAR * W; i < (H - BAR) * W; i++) {
    let r = (pr[i] / 735 - 0.5) / 0.5;
    if (r <= 0) continue;
    if (r > 1) r = 1;
    const m = r * r * k, p = i * 3;
    d[p] += (c[0] * 0.7 - d[p]) * m;
    d[p + 1] += (c[1] * 0.7 - d[p + 1]) * m;
    d[p + 2] += (c[2] * 0.7 - d[p + 2]) * m;
  }
};
Renderer.prototype.drawPanels = function (list, c, y0, y1, line, bg) {
  const nP = list.length, sl = 0.17, cv = this.cv;
  if (bg) {
    this.clip(bg.clip, bg.time, Object.assign({}, bg.cam), { y0, y1 });
    mulAll(cv, 0.55, y0, y1);
  } else cv.fill(0.02, 0.02, 0.04, y0, y1);
  list.forEach((p, i) => {
    const k = easeOut((c.l - p.enter) / 6, 3);
    if (k <= 0) return;
    const sp = new Int32Array(H * 2);
    for (let y = 0; y < H; y++) {
      const off = (H / 2 - y) * sl;
      sp[y * 2] = i === 0 ? 0 : clamp(Math.round(W * i / nP + off), 0, W);
      sp[y * 2 + 1] = i === nP - 1 ? W : clamp(Math.round(W * (i + 1) / nP + off), 0, W);
    }
    const hh = y1 - y0, ya = i % 2 ? Math.round(y1 - hh * k) : y0, yb = i % 2 ? y1 : Math.round(y0 + hh * k);
    this.clip(p.clip, p.time, p.cam, { fit: 540, ox: W * (i + 0.5) / nP, halfW: 262, halfH: hh / 2, shy: (i % 2 ? 1 : -1) * hh * (1 - k), y0: ya, y1: yb, spans: sp, taps: k < 0.9 ? tapsBlur(13, (q) => ({ dy: (q - 0.5) * 130 * (1 - k) }), 0.2) : TAP1 });
  });
  return () => {
    for (let i = 1; i < nP; i++) {
      const k = easeOut((c.l - list[i].enter) / 6);
      if (k <= 0) continue;
      const x = W * i / nP;
      addStreakLine(cv, x + (H / 2 - y0) * sl, y0 - 60, x - (y1 - H / 2) * sl, y1 + 60, 3.4, line, 1.1 * k, y0, y1);
      addStreakLine(cv, x + (H / 2 - y0) * sl, y0 - 60, x - (y1 - H / 2) * sl, y1 + 60, 12, line, 0.3 * k, y0, y1);
    }
  };
};
Renderer.prototype.sceneGame = function (f, t) {
  const cv = this.cv, s = SHOTS.find((q) => f >= q.f0 && f < q.f1), l = f - s.f0, nF = s.f1 - s.f0, k = l / (nF - 1), rem = nF - 1 - l, c = { f, l, k, t, n: nF };
  const y0 = Math.min(BAR, Math.floor(barH(f))), y1 = H - y0;
  // —— 转场参数
  let dz = 0, taps = TAP1, hb = 0, fl = 0, fc = s.fc || [1, 0.96, 0.88];
  if (s.in === 'flash') {
    fl = burstFlash(l, s.fA || 0.78);
    dz += 0.12 * (1 - easeOut(l / 10));
    if (l < 6) taps = tapsRGB(0.013 * (1 - l / 6));
  } else if (s.in === 'white') {
    fl = burstFlash(l, 0.85, 2.0);
    dz += 0.07 * (1 - easeOut(l / 9));
    if (l < 5) taps = tapsRGB(0.01 * (1 - l / 5));
  } else if (s.in === 'whipL' || s.in === 'whipR') {
    const q = 1 - easeOut((l + 1) / 7, 3), sg = s.in === 'whipL' ? 1 : -1;
    if (q > 0.015) {
      dz += 0.06 * q;
      taps = [{ dx: sg * q * 420, r: 1, g: 1, b: 1 }];
      hb = q * 150;
    }
  } else if (s.in === 'zoom') {
    const q = 1 - easeOut((l + 1) / 8, 3);
    if (q > 0.015) {
      dz += 0.3 * q;
      taps = tapsBlur(22, (p) => ({ dz: 0.55 * q * p }), 0.6);
    }
  } else if (s.in === 'glitch') {
    dz += 0.1 * (1 - easeOut(l / 8));
    if (l < 7) taps = [{ dx: 22 * (1 - l / 7), r: 1, g: 0, b: 0 }, { r: 0, g: 1, b: 0 }, { dx: -22 * (1 - l / 7), r: 0, g: 0, b: 1 }];
  } else if (s.in === 'plunge') {
    fl = burstFlash(l, 1, 3.2);
    fc = [0.82, 0.96, 1];
    dz += 0.3 * (1 - easeOut(l / 14));
    if (l < 9) taps = tapsBlur(18, (p) => ({ dz: 0.3 * (1 - l / 9) * p }), 0.8);
  } else if (s.in === 'cut') {
    dz += 0.08 * (1 - easeOut(l / 7));
    if (l < 4) taps = tapsRGB(0.012 * (1 - l / 4));
  }
  if (s.out === 'whipL' || s.out === 'whipR') {
    const q = easeIn((5 - rem) / 5, 2), sg = s.out === 'whipL' ? -1 : 1;
    if (rem < 5) {
      taps = [{ dx: sg * q * 420, r: 1, g: 1, b: 1 }];
      hb = q * 150;
    }
  } else if (s.out === 'zoom' && rem < 6) {
    const q = easeIn((6 - rem) / 6, 2.2);
    dz += 0.32 * q;
    taps = tapsBlur(22, (p) => ({ dz: 0.5 * q * p }), 0.6);
  } else if (s.out === 'white' && rem < 4) fl = Math.max(fl, easeIn((4 - rem) / 4, 1.4));
  else if (s.out === 'dive' && rem < 10) {
    const q = easeIn((10 - rem) / 10, 2.4);
    dz += 0.8 * q;
    taps = tapsBlur(24, (p) => ({ dz: 0.8 * q * p }), 0.9);
    fl = Math.max(fl, easeIn((6 - rem) / 6, 2));
    fc = [1, 0.97, 0.88];
  }
  (s.flashAt || []).forEach(([at, a, col]) => {
    const q = burstFlash(l - at, a);
    if (q > fl) {
      fl = q;
      fc = col;
    }
    if (l >= at && l < at + 4 && taps === TAP1) taps = tapsRGB(0.012 * (1 - (l - at) / 4));
  });
  let shx = 0, shy = 0, rr = 0;
  (s.shake || []).forEach(([at, a]) => {
    const q = l - at;
    if (q >= 0) {
      const e = a * Math.exp(-q / 3.6);
      shx += Math.sin(f * 4.9 + at) * e;
      shy += Math.cos(f * 6.7 + at) * e * 0.8;
      rr += Math.sin(f * 5.7 + at) * e * 0.0006;
    }
  });
  const pulse = f >= 420 && f < 720 ? 0.02 * Math.exp(-(f % 15) / 3.2) : 0;
  let after = null;
  if (s.panels) after = this.drawPanels(s.panels(c), c, y0, y1, s.line, s.bg);
  else {
    const cam = s.cam(k, l);
    cam.z *= (1 + dz) * (1 + pulse);
    if (shx || shy) cam.z *= 1.015;
    cam.r = (cam.r || 0) + rr;
    this.clip(s.clip, s.time(l, k), cam, { taps, shx, shy, y0, y1 });
  }
  if (hb > 1 && !s.panels) hBlur(cv, y0, y1, hb);
  gradePass(cv, y0, y1, this.luts[s.look], typeof s.E === 'function' ? s.E(c) : s.E, this.noise, t);
  if (s.fx) s.fx(this, c);
  bloomPass(cv, y0, y1, s.bloom);
  if (s.fx2) s.fx2(this, c);
  if (after) after();
  if (s.in === 'glitch' && l < 6) this.glitch(y0, y1, f * 13, 90 * (1 - l / 6));
  vignette(cv, this.polar, s.vig || 0.42, y0, y1, 0.42);
  flash(cv, fc, clamp(fl), y0, y1);
  bandK = 1 - 0.92 * clamp(fl);
  TEXTS.forEach((o) => {
    if (f < o.at || f > o.out) return;
    if (o.type === 'stage') this.stageTitle(f, o);
    else if (o.type === 'skill') this.skillTitle(f, o);
    else if (o.type === 'slam') this.slamTitle(f, o);
    else {
      const q = f - o.at, hq = f - o.hit, a = smooth(0, 6, q) * smooth(0, 3, o.out - f);
      darkBand(cv, 360, 520, 380, 70, 0.75 * a, BAR, H - BAR);
      drawText(cv, this.font, { str: o.cn, size: 50, x: 366, y: 520, style: 'white', alpha: a, track: 7 + q * 0.16, scale: 1 + 0.1 * decay(hq, 4), glow: 0.8 + 4 * decay(hq, 5), y0: BAR, y1: H - BAR });
    }
  });
  bandK = 1;
};

// ============================================================================
// 12. 分镜：收尾 CTA（25–30s）
// ============================================================================
Renderer.prototype.photo = function (rc, sx, sy, sw, o) { // 圆角照片卡：rc={x,y,w,h}，源窗口中心 sx,sy、宽 sw（原图 1024 坐标系）
  const d = this.cv.d, hw = this.hw, HW = this.meta.hw.w, HH = this.meta.hw.h, K = HW / 1024, sc = sw * K / rc.w, cx = rc.x + rc.w / 2, cy = rc.y + rc.h / 2, R = o.round || 0, x0 = Math.max(0, Math.floor(rc.x - 30)), x1 = Math.min(W, Math.ceil(rc.x + rc.w + 30)), y0 = Math.max(0, Math.floor(rc.y - 30)), y1 = Math.min(H, Math.ceil(rc.y + rc.h + 30)), A = o.alpha === undefined ? 1 : o.alpha;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const qx = Math.abs(x + 0.5 - cx) - rc.w / 2 + R, qy = Math.abs(y + 0.5 - cy) - rc.h / 2 + R, sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R, p = (y * W + x) * 3;
    const cov = clamp(0.5 - sd) * A;
    if (cov > 0) {
      let u = sx * K + (x + 0.5 - cx) * sc, v = sy * K + (y + 0.5 - cy) * sc;
      u = clamp(u, 0, HW - 1.01);
      v = clamp(v, 0, HH - 1.01);
      const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv, i = (iv * HW + iu) * 3, j = i + HW * 3;
      let c = [0, 1, 2].map((k) => ((hw[i + k] * (1 - fu) + hw[i + 3 + k] * fu) * (1 - fv) + (hw[j + k] * (1 - fu) + hw[j + 3 + k] * fu) * fv) / 255);
      // 夜色科技调：压暗环境、保住屏幕冷光与金色接口
      const L = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], mx = Math.max(...c), mn = Math.min(...c), sat = mx > 0 ? (mx - mn) / mx : 0, keep = smooth(0.16, 0.5, sat), b = sCurve(L, 0.5, 1.75, 1.0) * 0.82;
      const amb = [b * 0.62 + 0.012, b * 0.72 + 0.02, b * 1.02 + 0.05];
      c = c.map((q, k) => lerp(amb[k], sCurve(clamp(q), 0.5, 1.4, 1.0) * [1.04, 1.0, 1.06][k], 0.28 + 0.62 * keep));
      const fade = 1 - 0.5 * smooth(0.55, 1.05, Math.hypot((x - cx) / (rc.w / 2), (y - cy) / (rc.h / 2) * 0.9));
      for (let k = 0; k < 3; k++) d[p + k] = lerp(d[p + k], c[k] * fade * (o.gain || 1), cov);
    }
    if (o.border) {
      const e = Math.exp(-sd * sd / 3.2) * o.border * A + (sd > 0 ? 0.42 * Math.exp(-sd / 8) * o.border * A : 0.18 * Math.exp(sd / 10) * o.border * A);
      d[p] += 1.0 * e;
      d[p + 1] += 0.74 * e;
      d[p + 2] += 0.36 * e;
    }
  }
  return (px, py) => [cx + (px - sx) * K / sc, cy + (py - sy) * K / sc];
};
Renderer.prototype.pill = function (x, y, w, h, r, fillC, fa, bc, bk) {
  const d = this.cv.d, cx = x + w / 2, cy = y + h / 2;
  for (let yy = Math.max(0, Math.floor(y - 24)); yy < Math.min(H, y + h + 24); yy++) for (let xx = Math.max(0, Math.floor(x - 24)); xx < Math.min(W, x + w + 24); xx++) {
    const qx = Math.abs(xx + 0.5 - cx) - w / 2 + r, qy = Math.abs(yy + 0.5 - cy) - h / 2 + r, sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r, p = (yy * W + xx) * 3, cov = clamp(0.5 - sd) * fa;
    for (let k = 0; k < 3; k++) d[p + k] += (fillC[k] - d[p + k]) * cov;
    const e = (Math.exp(-sd * sd / 2.2) + (sd > 0 ? 0.35 * Math.exp(-sd / 7) : 0)) * bk;
    if (e > 0.004) {
      d[p] += bc[0] * e;
      d[p + 1] += bc[1] * e;
      d[p + 2] += bc[2] * e;
    }
  }
};
Renderer.prototype.sceneCTA = function (f, t) {
  const cv = this.cv, font = this.font, l = f - 750, m = easeInOut((f - 774) / 24), tt = l / FPS; // m：0=满屏硬件特写 → 1=片尾卡
  if (m > 0) {
    this.skyBG(t, { z: 1.12 - 0.02 * tt, y: 0.485 + 0.004 * tt, x: 0.5 + 0.003 * tt, gain: 0.95 });
    this.stars(t, { n: 380, seed: 91 });
    this.magicCircle(952, 372, 330 + 5 * tt, t * 0.22, 0.17 * m, 1, [1, 0.72, 0.34], [0.5, 0.66, 1]);
    this.dust(t, { n: 90, seed: 61, c: [1, 0.8, 0.46], k: 0.7 * m, vx: 10, vy: -22 });
    if (m < 1) mulAll(cv, m);
  } else cv.fill(0, 0, 0);
  const bh = barH(f), full = { x: -6, y: BAR - 2, w: W + 12, h: H - BAR * 2 + 4 }, card = { x: 66, y: 178, w: 548, h: 318 }, rc = { x: lerp(full.x, card.x, m), y: lerp(full.y, card.y, m), w: lerp(full.w, card.w, m), h: lerp(full.h, card.h, m) };
  const win = lerp(lerp(930, 850, easeOut(l / 46, 2)), 918, m), cy = lerp(478, 484, m), P = this.photo(rc, lerp(530, 512, m), cy, win, { round: 22 * m, border: 0.85 * m, gain: lerp(1.12, 1.08, m) });
  const K = rc.w / full.w, [ax, ay] = P(200, 508), [bx, by] = P(740, 452), yA = m < 0.02 ? BAR : 0, yB = H - yA;
  // —— 双硬件联动能量：魔杖(Wio) ⇄ 祭坛(Grove)
  const on = smooth(4, 16, l), mk = on * lerp(1, 0.36, smooth(16, 38, l)), q1 = 0.62 + 0.38 * Math.sin(t * 7);
  this.magicCircle(ax, ay, 190 * K, t * 1.3, 0.6 * mk, 0.82, [0.35, 0.85, 1], [0.7, 0.95, 1], yA, yB);
  this.magicCircle(bx, by, 232 * K, -t * 1.1, 0.5 * mk, 0.82, [1, 0.74, 0.3], [1, 0.9, 0.6], yA, yB);
  addGauss(cv, ax, ay, 120 * K, [0.25, 0.75, 1], 0.2 * on * q1, yA, yB);
  addGauss(cv, bx, by, 150 * K, [1, 0.66, 0.24], 0.16 * on * q1, yA, yB);
  const arc = (u) => {
    const x = lerp(ax, bx, u), y = lerp(ay, by, u) - Math.sin(PI * u) * 150 * K;
    return [x, y];
  };
  for (let i = 0; i < 46; i++) {
    const u0 = i / 46, u1 = (i + 1.2) / 46, show = clamp(l / 18 * 1.4 - u0);
    if (show <= 0) continue;
    const [x0, y0] = arc(u0), [x1, y1] = arc(u1), c = [lerp(0.3, 1, u0), lerp(0.85, 0.74, u0), lerp(1, 0.32, u0)];
    addStreakLine(cv, x0, y0, x1, y1, 1.9 * Math.sqrt(K), c, 0.62 * show, yA, yB);
    addStreakLine(cv, x0, y0, x1, y1, 7 * Math.sqrt(K), c, 0.16 * show, yA, yB);
  }
  for (let i = 0; i < 9; i++) {
    const u = ((t * 0.75 + i / 9) % 1), [x, y] = arc(i % 2 ? u : 1 - u);
    addStar(cv, x, y, 13 * Math.sqrt(K), 1, i % 2 ? [0.6, 0.92, 1] : [1, 0.84, 0.5], Math.sin(PI * u) * 0.95 * on, yA, yB);
  }
  this.sparks(l - 6, { x: ax, y: ay, n: 50, seed: 201, v: 700, life: 26, c: [0.5, 0.9, 1], k: 1, y0: yA, y1: yB });
  this.sparks(l - 12, { x: bx, y: by, n: 60, seed: 203, v: 800, life: 28, c: GOLD, k: 1, y0: yA, y1: yB });
  bloomPass(cv, yA, yB, { thr: 0.82, near: 0.16, wide: 0.2, tint: [1, 0.9, 0.78], streak: 0.05, streakTint: [1, 0.75, 0.45] });
  if (m < 1) vignette(cv, this.polar, 0.5 * (1 - m), yA, yB, 0.4);
  else vignette(cv, this.polar, 0.34, 0, H, 0.5);
  // —— 满屏段文字
  const a1 = smooth(4, 12, l) * (1 - smooth(24, 31, l));
  if (a1 > 0.01) {
    darkBand(cv, W / 2, 560, 560, 86, 0.72 * a1, BAR, H - BAR);
    drawText(cv, font, { str: '双硬件物理结印', size: 74, x: W / 2 + 6, y: 536, style: 'gold', alpha: a1, track: lerp(44, 14, easeOut((l - 3) / 18, 4)), glow: 0.8 + decay(l - 6, 8), sweep: l > 14 && l < 34 ? (l - 14) / 20 : undefined, y0: BAR, y1: H - BAR });
    drawText(cv, font, { str: 'Wio Terminal 魔杖  ×  Grove 魔法祭坛', size: 25, x: W / 2 + 3, y: 596, style: 'cream', alpha: smooth(8, 16, l) * (1 - smooth(24, 31, l)), track: 5, y0: BAR, y1: H - BAR });
  }
  const lb = (str, x, y, st, a) => {
    if (a > 0.01) drawText(cv, font, { str, size: 19, x, y, style: st, alpha: a, track: 2 });
  };
  const la = m >= 0.98 ? smooth(800, 812, f) : 0;
  lb('Wio 魔杖', ax, ay + 72, 'ice', la);
  lb('Grove 祭坛', bx + 8, by + 92, 'gold', la);
  // 底部黑边内先行出现网址，之后由片尾卡接手
  const a2 = smooth(10, 17, l) * (1 - smooth(25, 31, l));
  if (a2 > 0.01 && bh > 60) this.barText = () => drawText(cv, font, { str: '立即在线试玩  ' + URL_TEXT, size: 25, x: W / 2, y: H - 44, style: 'white', alpha: a2, track: 1.5, ol: 0, sh: 0, glow: 0.5 });
  // —— 片尾卡右侧
  if (m > 0.25) {
    const g = f - 788, cx = 952, A = (d0, n0 = 9) => easeOut((g - d0) / n0, 3);
    drawText(cv, font, { str: '双硬件联动 · 键鼠同样全操控', size: 22, x: 340, y: 534, style: 'cream', alpha: A(10, 12), track: 3 });
    drawText(cv, font, { str: '星辰小法师 3D', size: 70, x: cx, y: 206, style: 'gold', alpha: A(0), track: lerp(26, 3, A(0, 18)), glow: 0.9 + 0.8 * decay(g - 2, 10), sweep: g > 8 && g < 30 ? (g - 8) / 22 : g > 44 && g < 66 ? (g - 44) / 22 : undefined });
    drawText(cv, font, { str: 'STAR MAGE 3D', size: 17, x: cx + 6, y: 260, style: 'white', alpha: A(4) * 0.85, track: 13, ol: 0.4 });
    hLine(cv, cx - 250 * A(4, 14), cx + 250 * A(4, 14), 288, 1.1, GOLD, 0.8 * A(4));
    // 二维码
    const qn = this.meta.qr.n, mod = 4, qs = qn * mod + 24, qx = 690, qy = 318, qa = A(8, 10);
    if (qa > 0.01) {
      this.pill(qx - 2, qy - 2, qs + 4, qs + 4, 12, [0.97, 0.98, 1], qa, GOLD, 0.6 * qa);
      const d = cv.d;
      for (let y = 0; y < qn * mod; y++) for (let x = 0; x < qn * mod; x++) if (this.meta.qr.bits[Math.floor(y / mod) * qn + Math.floor(x / mod)]) {
        const p = ((qy + 12 + y) * W + qx + 12 + x) * 3;
        d[p] += (0.03 - d[p]) * qa;
        d[p + 1] += (0.04 - d[p + 1]) * qa;
        d[p + 2] += (0.14 - d[p + 2]) * qa;
      }
    }
    const px = qx + qs + 34, pk = 1 + 0.018 * Math.sin(t * TAU * 1.0);
    drawText(cv, font, { str: '立即在线试玩', size: 50, x: px + 152, y: 356, style: 'white', alpha: A(11), track: 2, scale: pk, glow: 1.6 });
    drawText(cv, font, { str: '点击即玩 · 无需安装', size: 24, x: px + 152, y: 412, style: 'cream', alpha: A(14), track: 3 });
    drawText(cv, font, { str: '扫码或访问下方网址', size: 19, x: px + 152, y: 452, style: 'white', alpha: A(17) * 0.8, track: 2, ol: 0.4 });
    const ua = A(16, 10), ux = 678, uw = 556, uy = 506, uh = 56;
    if (ua > 0.01) {
      this.pill(ux, uy, uw, uh, 28, [0.05, 0.06, 0.17], 0.82 * ua, GOLD, (0.75 + 0.3 * Math.sin(t * TAU)) * ua);
      const us = Math.min(27, 27 * (uw - 58) / font.width(URL_TEXT, 27, 0.4));
      drawText(cv, font, { str: URL_TEXT, size: us, x: cx + 4, y: uy + uh / 2, style: 'cream', alpha: ua, track: 0.4, ol: 0, sh: 0, glow: 0.8, sweep: g > 30 ? ((g - 30) % 40) / 22 : undefined });
    }
    drawText(cv, font, { str: '第17组 · 星辰小队 出品', size: 22, x: cx + 4, y: 606, style: 'cream', alpha: A(20, 12) * 0.92, track: 6 });
  }
  flash(cv, [1, 0.99, 0.95], burstFlash(l, 1, 4.5));
};

// ============================================================================
// 13. 多线程渲染 / 编码 / 校验
// ============================================================================
function renderFrames(frames, meta, onFrame, log) {
  const nW = Math.min(frames.length, 12, Math.max(2, os.cpus().length - 5));
  let next = 0, emit = 0, busy = false, done = false;
  const pend = new Map(), t0 = Date.now();
  return new Promise((resolve, reject) => {
    const workers = [], idle = [];
    const fail = (e) => {
      if (!done) {
        done = true;
        workers.forEach((w) => w.terminate());
        reject(e);
      }
    };
    const feed = () => {
      while (idle.length && next < frames.length && next - emit < 40) {
        const w = idle.pop(), i = next++;
        w.postMessage({ i, f: frames[i] });
      }
    };
    const flush = async () => {
      if (busy || done) return;
      busy = true;
      try {
        while (pend.has(emit)) {
          const b = pend.get(emit);
          pend.delete(emit);
          await onFrame(b, frames[emit], emit);
          emit++;
          if (emit % 90 === 0) log(`  已渲染 ${emit}/${frames.length} 帧  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
          feed();
        }
      } catch (e) {
        return fail(e);
      } finally {
        busy = false;
      }
      if (emit === frames.length && !done) {
        done = true;
        workers.forEach((w) => w.terminate());
        resolve((Date.now() - t0) / 1000);
      } else if (pend.has(emit)) flush();
    };
    for (let k = 0; k < nW; k++) {
      const w = new Worker(__filename, { workerData: { meta } });
      workers.push(w);
      w.on('error', fail);
      w.on('message', (m) => {
        if (m.ready) {
          idle.push(w);
          feed();
          return;
        }
        if (m.err) return fail(new Error(m.err));
        pend.set(m.i, Buffer.from(m.buf));
        idle.push(w);
        feed();
        flush();
      });
    }
  });
}
const X264_COLOR = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'];
async function encodeSink(file, frames, meta, log) { // 无损中间片（便于两遍编码）
  const p = spawn(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p', '-c:v', 'libx264', '-qp', '0', '-preset', 'ultrafast', ...X264_COLOR, file], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => {
    err += d;
  });
  const closed = new Promise((ok, no) => {
    p.on('close', (c) => (c === 0 ? ok() : no(new Error('FFmpeg 写入失败: ' + err.slice(-800)))));
    p.on('error', no);
  });
  const sec = await renderFrames(frames, meta, (b) => new Promise((ok) => {
    if (p.stdin.write(b)) ok();
    else p.stdin.once('drain', ok);
  }), log);
  p.stdin.end();
  await closed;
  return sec;
}
function verify(file, log) {
  const j = JSON.parse(run(FFPROBE, ['-v', 'error', '-count_frames', '-show_format', '-show_streams', '-of', 'json', file]).toString()), v = j.streams.find((s) => s.codec_type === 'video'), a = j.streams.find((s) => s.codec_type === 'audio'), size = fs.statSync(file).size;
  const ck = [['容器时长 30.000s', Math.abs(+j.format.duration - 30) < 0.005, j.format.duration], ['视频 H.264 1280x720', v && v.codec_name === 'h264' && v.width === 1280 && v.height === 720, v && `${v.codec_name} ${v.profile} ${v.width}x${v.height} ${v.pix_fmt}`], ['30fps 共 900 帧', v && v.r_frame_rate === '30/1' && +v.nb_read_frames === 900, v && `${v.r_frame_rate} / ${v.nb_read_frames}`], ['视频轨 30.000s', v && Math.abs(+v.duration - 30) < 0.005, v && v.duration], ['音频 AAC 44.1kHz 立体声', a && a.codec_name === 'aac' && a.channels === 2 && a.sample_rate === '44100', a && `${a.codec_name} ${a.sample_rate}Hz ${a.channels}ch`], ['音频轨 30.000s', a && Math.abs(+a.duration - 30) < 0.005, a && a.duration], ['体积 < 12MB', size < 12e6, `${(size / 1e6).toFixed(2)} MB`]];
  let ok = true;
  ck.forEach(([n0, r, d]) => {
    ok = ok && r;
    log(`  ${r ? '✔' : '✘'} ${n0.padEnd(22)} ${d}`);
  });
  return ok;
}
async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  const argv = process.argv.slice(2), has = (k) => argv.includes(k), val = (k) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : null;
  }, log = console.log;
  const wav = path.join(WORK, 'score.wav');
  if (has('--audio-only')) {
    const { report, bus } = buildScoreWav(wav, log);
    log('各轨分段响度 LUFS   [0-4] [4-10] [10-14] [14-18] [18-24] [25-29]');
    Object.keys(report).forEach((k) => log('  ' + k.padEnd(6), report[k].map((x) => x.padStart(6)).join(' ')));
    if (has('--stems')) Object.keys(bus).forEach((k) => {
      const b = bus[k], buf = Buffer.alloc(NS * 8);
      for (let i = 0; i < NS; i++) {
        buf.writeFloatLE(b.L[i], i * 8);
        buf.writeFloatLE(b.R[i], i * 8 + 4);
      }
      fs.writeFileSync(path.join(WORK, `stem_${k}.f32`), buf);
    });
    log('WAV:', wav);
    return;
  }
  const need = [FFMPEG, FFPROBE, FONT_FILE, RAW_WEBM, ...['public/models/mage_ref.jpg', 'public/models/boss_ref.jpg', 'public/textures/skybox.jpg', 'public/ppt_assets/hw_dual_glow.jpg'].map((q) => path.join(ROOT, q))].filter((q) => !fs.existsSync(q));
  if (need.length) throw new Error('缺少输入文件：\n  ' + need.join('\n  '));
  log('[1/5] 烘焙素材');
  const meta = await bakeAll(has('--rebake'), log);
  if (val('--stills')) {
    const dir = path.join(WORK, 'stills');
    fs.mkdirSync(dir, { recursive: true });
    const fr = val('--stills').split(',').map(Number);
    await renderFrames(fr, meta, (b, f) => {
      run(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', '-', path.join(dir, `f${String(f).padStart(4, '0')}.png`)], { input: b });
    }, log);
    log('STILLS:', dir);
    return;
  }
  if (val('--range')) {
    const [a, b] = val('--range').split('-').map(Number), fr = [];
    for (let f = a; f <= b; f++) fr.push(f);
    const o = path.join(WORK, 'preview.mkv');
    const s = await encodeSink(o, fr, meta, log);
    log('PREVIEW:', o, s.toFixed(1) + 's');
    return;
  }
  log('[2/5] 合成 30s 立体声配乐');
  buildScoreWav(wav, log);
  log('[3/5] 多线程逐帧渲染');
  const master = path.join(WORK, 'master.mkv'), all = Array.from({ length: TOTAL }, (_, i) => i), sec = await encodeSink(master, all, meta, log);
  log(`  900 帧渲染完成 ${sec.toFixed(1)}s`);
  log('[4/5] H.264 两遍编码 + AAC 混流');
  const passlog = path.join(WORK, 'x264pass'), VB = '2960k', common = ['-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-preset', 'veryslow', '-b:v', VB, '-maxrate', '6000k', '-bufsize', '9000k', '-g', '150', '-bf', '4', '-x264-params', 'aq-mode=3:aq-strength=0.9:psy-rd=0.9,0.08:deblock=-1,-1', '-pix_fmt', 'yuv420p', '-r', '30', ...X264_COLOR, '-passlogfile', passlog];
  run(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-i', master, ...common, '-pass', '1', '-an', '-f', 'null', '-']);
  run(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-i', master, '-i', wav, '-map', '0:v:0', '-map', '1:a:0', ...common, '-pass', '2', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2', '-t', '30', '-metadata', 'title=星辰小法师 3D · 官方宣传片', '-movflags', '+faststart', OUT_CLAUDE]);
  log('[5/5] 校验');
  const ok = verify(OUT_CLAUDE, log);
  log(ok ? 'PROMO_CLAUDE_OK: ' + OUT_CLAUDE : 'PROMO_CLAUDE_FAILED');
  if (!ok) {
    process.exitCode = 1;
    return;
  }
  if (has('--publish')) {
    fs.copyFileSync(OUT_CLAUDE, OUT_MAIN);
    log('PUBLISHED: ' + OUT_MAIN);
  }
  if (!has('--keep')) {
    ['bake', 'stills', 'master.mkv', 'preview.mkv', 'x264pass-0.log', 'x264pass-0.log.mbtree'].forEach((q) => fs.rmSync(path.join(WORK, q), { recursive: true, force: true }));
    log('已清理烘焙缓存：' + WORK);
  }
}
if (isMainThread) main().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});
else {
  const R = new Renderer(workerData.meta);
  parentPort.on('message', ({ i, f }) => {
    try {
      const b = R.render(f);
      parentPort.postMessage({ i, f, buf: b }, [b.buffer]);
    } catch (e) {
      parentPort.postMessage({ err: `帧 ${f}: ` + (e && e.stack || e) });
    }
  });
  parentPort.postMessage({ ready: true });
}
