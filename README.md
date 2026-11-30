# 🌟 星辰小法师 3D（Star Mage 3D）

> **星阙 OPC 超级个体孵化器 · 挑战吧！BUILDER 第 4 期黑客松作品**
> **第 17 组 · 星辰小队（树叶 · 粒秋 · 小梅）**

- 🎮 **在线直接试玩（GitHub Pages）**：https://lecasnocu-glitch.github.io/star-mage-3d/
- 🎬 **在线路演 PPT**：https://lecasnocu-glitch.github.io/star-mage-3d/ppt.html

一款融合 **Three.js 原生 3D 奇幻双世界**、**双开源硬件 100% 全模块物理结印**、**全套键鼠 3A 操控**、**AI 动态语音 BOSS** 与 **三套场景专属电影级 BGM** 的沉浸式 3D 魔法冒险游戏。

![黄金夕阳海畔自由岛](public/ppt_assets/lv1_island_ref.jpg)
![深海亚特兰蒂斯](public/ppt_assets/lv2_ocean_live.png)

---

## ✨ 核心亮点

- **🌇 🌊 双 3D 奇幻世界无缝热切换**
  - **第 1 关 · 黄金夕阳：星辰海畔自由岛**：宫崎骏风海滨商铺长街、红色魔法邮筒主线、樱花森林、旋转风车、3 座物理水晶石碑。
  - **第 2 关 · 梦幻发光：深海亚特兰蒂斯**：丁达尔水下光柱、24 簇荧光珊瑚礁、16 只脉动 3D 水母、200+ 升腾气泡、珍珠圣殿与终极 BOSS **皇冠小黑猫大魔王**（`cat_boss.glb`）。
- **😈 炸裂视觉与动作特效**
  - **暗夜紫晶恶魔大翼**：高空腾飞 / 海底上浮 360° 航拍全景 + 霓虹紫红星尘瀑布。
  - **720° 星光前滚翻冲刺**、**风助火势火龙卷**、**雷公怒吼天雷阵**、**深海巨型漩涡**、**双器合体共鸣爆发**。
- **🎼 三大场景专属 Web Audio 电影级配乐**
  - 自动随关卡与 BOSS 战无缝切歌（黄金夕阳钢琴圆舞曲 / 深海水晶竖琴梦境 / 皇冠黑猫奇幻交响）。
- **🔌 双硬件 100% 全模块满贯 + ⌨️ 全套键鼠操控**
  - 支持 **Wio Terminal (`COM7`)** + **Grove Beginner Kit (`COM9`)** 通过 Chrome Web Serial API 零驱动直连；
  - 无硬件时也可直接使用完整键盘 + 鼠标流畅通关！

---

## 🚀 10 秒快速启动

本项目服务端为**零依赖原生 Node.js**，直接运行即可：

```bash
node server.js
```

启动后用 **Chrome / Edge** 打开：
- **🎮 3D 游戏主页**：`http://localhost:3000`
- **🎬 网页版路演 PPT**：`http://localhost:3000/ppt.html`

---

## ⌨️🖱️ 键盘与鼠标操作指南

| 操作 | 功能 |
| :--- | :--- |
| `W / A / S / D` 或方向键 | 360° 跑图走位 |
| 鼠标拖拽 / 滚轮 | 360° 自由视角旋转 / 镜头缩放 |
| 鼠标左键 / `Space` / `K` | 发射元素魔法飞弹 |
| 鼠标右键 / `J` | 🌀 720° 星光前滚翻冲刺 |
| `1 / 2 / 3` 或 `Tab` | 切换 🔥 烈焰 / ❄️ 寒冰 / ⚡ 雷霆 |
| `F` | 📮 邮筒取信 / 引爆元素共鸣 |
| 按住 `Shift` | 🌑 暗影透明隐身 |
| `E` | 📣 《光·遇》金色共鸣光球清屏 |
| `Q` | 💥 金色地裂碎盾 / 深海巨型漩涡 |
| `R` | 😈 展开暗夜紫晶恶魔大翼起飞 / 上浮 |
| `T` | 🔥 10 秒魔力沸腾暴走 |
| `C` | ✨ 合体共鸣超级爆发 |
| `L` / `X` | ☄️ 终极星陨大招 |
| `G` / `V` | 切换第 1/2 关 / 切换第一人称视角 |

---

## 📂 目录结构

```text
cyber-mage-boss/
├── server.js                      # 零依赖 Node.js 游戏托管与 AI 导演后端
├── public/
│   ├── index.html                 # 完整 Three.js 3D 双关卡游戏与 Web Audio 引擎
│   ├── ppt.html                   # 星海奇幻发布会级网页路演 PPT
│   ├── models/                    # 混元 3D 生成的小法师与皇冠小黑猫 .glb 模型
│   ├── textures/                  # 3D 天空盒与魔法石板贴图
│   └── ppt_assets/                # 双关卡实机高清图
├── firmware/
│   ├── wio_wand/wio_wand.ino      # Wio Terminal 赛博魔杖固件
│   └── grove_altar/grove_altar.ino# Grove Beginner Kit 10/10 全模块固件
├── generate_ppt.js                # 标准 PowerPoint (.pptx) 生成脚本
└── 星辰小法师3D_黑客松路演PPT.pptx  # 可直接投屏的路演 PPTX 文件
```
