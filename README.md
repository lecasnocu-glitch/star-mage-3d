<div align="center">

# 🌟 星辰小法师 3D（Star Mage 3D）

**海陆空双世界奇幻冒险 × 双开源硬件 100% 物理结印 × AI 动态语音 BOSS × 全键鼠 3A 操控**

[![Live Demo](https://img.shields.io/badge/🎮_在线试玩-GitHub_Pages-10b981?style=for-the-badge)](https://lecasnocu-glitch.github.io/star-mage-3d/)
[![Keynote PPT](https://img.shields.io/badge/🎬_路演_PPT-在线全屏演示-ec4899?style=for-the-badge)](https://lecasnocu-glitch.github.io/star-mage-3d/ppt.html)
[![Promo Video](https://img.shields.io/badge/🎥_30s官方宣传片-在线观看-f59e0b?style=for-the-badge)](https://lecasnocu-glitch.github.io/star-mage-3d/ppt_assets/promo.mp4)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL_3D-38bdf8?style=for-the-badge)](#)
[![Web Serial](https://img.shields.io/badge/Web_Serial-双硬件零驱动直连-f59e0b?style=for-the-badge)](#)
[![Node.js](https://img.shields.io/badge/Node.js_v24-零依赖后端-8b5cf6?style=for-the-badge)](#)

> **星阙 OPC 超级个体孵化器 ·「挑战吧！BUILDER 第 4 期」AI × 硬件开发黑客松参赛作品**
> **第 17 组 · 星辰小队（树叶 · 粒秋 · 小梅）**

<br/>

<img src="public/ppt_assets/demon_wings_live.png" alt="星辰小法师 3D 主视觉：暗夜紫晶恶魔大翼高空腾飞" width="100%" />

**👉 点击即玩，无需安装**：[**https://lecasnocu-glitch.github.io/star-mage-3d/**](https://lecasnocu-glitch.github.io/star-mage-3d/) &nbsp;|&nbsp; **🎬 在线路演 PPT**：[**https://lecasnocu-glitch.github.io/star-mage-3d/ppt.html**](https://lecasnocu-glitch.github.io/star-mage-3d/ppt.html) &nbsp;|&nbsp; **🎥 30s 官方宣传大片**：[**https://lecasnocu-glitch.github.io/star-mage-3d/ppt_assets/promo.mp4**](https://lecasnocu-glitch.github.io/star-mage-3d/ppt_assets/promo.mp4)（PPT 第 2 页自动加载全屏播放）

> ✨ **最新更新**：游戏右上角新增 **「🎭 换模型」** 按钮，支持一键点击切换 **3D 主角/BOSS 模型** 与 **AI 对话模型**（含 Gemini / Claude / DeepSeek 等主流预设）！

</div>

---

## 📑 快速目录

- [✨ 一、项目概述与核心亮点](#-一项目概述与核心亮点)
- [🧸 二、原创 3D 潮玩角色图鉴](#-二原创-3d-潮玩角色图鉴)
- [🌇 三、第一关：黄金夕阳 · 星辰海畔自由岛](#-三第一关黄金夕阳--星辰海畔自由岛)
- [🌊 四、第二关：梦幻发光 · 深海亚特兰蒂斯](#-四第二关梦幻发光--深海亚特兰蒂斯)
- [😈 五、炸裂视觉特效与物理元素组合技](#-五炸裂视觉特效与物理元素组合技)
- [🎼 六、三大场景专属 Web Audio 电影级配乐](#-六三大场景专属-web-audio-电影级配乐)
- [🔌 七、双开源硬件 100% 全模块深度联动说明书](#-七双开源硬件-100-全模块深度联动说明书)
- [⌨️🖱️ 八、电脑键鼠全套 3A 操控对照表](#️️-八电脑键鼠全套-3a-操控对照表)
- [🤖 九、AI 导演引擎、路演 PPT 与全栈架构](#-九ai-导演引擎路演-ppt-与全栈架构)
- [🚀 十、本地运行、硬件烧录与目录结构](#-十本地运行硬件烧录与目录结构)

---

## ✨ 一、项目概述与核心亮点

**《星辰小法师 3D》** 打破传统硬件黑客松“只在 2 寸小屏画方块、只用一两个按钮凑数”的局限，将 **Wio Terminal** 与 **Grove Beginner Kit for Arduino** 全部板载按键与传感器 **100% 满血利用**，通过浏览器原生 **Web Serial API** 毫秒级双向同步至 **Three.js 电影级 3D 双世界大屏**。即使手边没有硬件，也可以直接使用完整键盘 + 鼠标流畅通关，或直接打开 GitHub Pages 链接在浏览器中一键试玩！

<table>
  <tr>
    <td width="46%" valign="middle">
      <img src="public/ppt_assets/hackathon_poster.jpg" alt="挑战吧 BUILDER 黑客松" width="100%" />
    </td>
    <td width="54%" valign="top">
      <h3>🏆 四大降维打击亮点</h3>
      <ul>
        <li><b>双 3D 奇幻世界热切换</b>：从宫崎骏风「黄金夕阳海岛」一键潜入发光「深海亚特兰蒂斯」。</li>
        <li><b>双硬件 10/10 零闲置</b>：摇杆、三按键、旋钮、光敏、声音、加速度计、气压高度、温湿度、双屏、蜂鸣器全员参战。</li>
        <li><b>3A 级键鼠 + 体感双模</b>：无硬件照样能通过鼠标左/右键、拖拽视角、WASD 与技能键打通全部两关。</li>
        <li><b>混元 3D + AI 动态 BOSS</b>：实时语音嘲讽玩家操作，通关颁发专属 <code>S+</code> 物理数据战报。</li>
      </ul>
    </td>
  </tr>
</table>

---

## 🧸 二、原创 3D 潮玩角色图鉴

项目采用 **混元 3D** 美术管线生成高精度潮玩盲盒风格 `.glb` 模型，并完全离线本地托管渲染（`mage.glb`、`boss.glb`、`cat_boss.glb`）。

<table>
  <tr>
    <th width="50%">🧙‍♂️ 主角：星辰小法师（<code>mage.glb</code>）</th>
    <th width="50%">👑 终极 BOSS：皇冠小黑猫大魔王（<code>cat_boss.glb</code>）</th>
  </tr>
  <tr>
    <td><img src="public/models/mage_ref.jpg" alt="星辰小法师 3D 潮玩角色" width="100%" /></td>
    <td><img src="public/models/boss_ref.jpg" alt="皇冠小黑猫大魔王 3D 潮玩角色" width="100%" /></td>
  </tr>
  <tr>
    <td>
      <ul>
        <li><b>造型特色</b>：浅蓝星辰法师帽 + 发光星辰法杖 + 魔法斗篷</li>
        <li><b>三元素切换</b>：🔥 烈焰 / ❄️ 寒冰 / ⚡ 雷霆形态随心切</li>
        <li><b>专属大招</b>：😈 暗夜紫晶恶魔大翼腾飞 + 🌀 720° 星光前滚翻</li>
      </ul>
    </td>
    <td>
      <ul>
        <li><b>造型特色</b>：头戴金色皇冠、傲娇又可爱的深海黑猫魔王</li>
        <li><b>多阶段进化</b>：护盾重构动态切换弱点，逼迫玩家变换策略</li>
        <li><b>AI 语音嘲讽</b>：实时吐槽你的大喊/拍桌/暗影操作，甜美中文语音播报</li>
      </ul>
    </td>
  </tr>
</table>

---

## 🌇 三、第一关：黄金夕阳 · 星辰海畔自由岛

> 宫崎骏风海滨商铺长街、落日熔金海平面、旋转风车、樱花森林、暖光灯笼与治愈系钢琴圆舞曲。

<div align="center">
  <img src="public/ppt_assets/lv1_island_ref.jpg" alt="第 1 关黄金夕阳海畔自由岛全景" width="100%" />
  <br/>
  <sub><b>▲ 第 1 关全景：黄金夕阳海畔自由岛、红色魔法邮筒主线与天空圣殿</b></sub>
</div>

<br/>

<table>
  <tr>
    <th width="50%">📣 金色共鸣光球 × 海滨战斗实机</th>
    <th width="50%">🌿 翡翠森灵羽翼 × 高空俯瞰海岛</th>
  </tr>
  <tr>
    <td><img src="docs/images/lv1_combat.png" alt="第 1 关海滨战斗与金色共鸣特效" width="100%" /></td>
    <td><img src="public/ppt_assets/elf_wings_live.png" alt="第 1 关展翼高空俯瞰海岛" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub>挥杖与金色共鸣清屏（<code>Space</code> / <code>E</code>），逐个清理史莱姆并解封三座元素石碑</sub></td>
    <td align="center"><sub>对着气压/高度传感器吹气或按 <code>R</code> 键展翼腾飞，360° 高空航拍俯瞰整座海岛</sub></td>
  </tr>
</table>

### 📍 第一关核心探索流程
1. **📮 红色魔法邮筒取信**：沿金色星尘路标前往小镇红色邮筒，按 Grove 白键 / `F` 键取信开启主线。
2. **💎 解封三座物理传感水晶石碑**：
   - **🌑 暗影水晶**：用手捂住光敏传感器 / 按住 `Shift` 隐身激活；
   - **📣 回声水晶**：对着麦克风大喊 / 按 `E` 键释放《光·遇》金色共鸣波激活；
   - **💥 雷鸣水晶**：用力拍桌子 / 按 `Q` 键触发金色地裂震碎激活。
3. **🌈 点亮彩虹星桥决战**：集齐三颗水晶点亮通往天空圣殿的彩虹星桥，击败守护魔龙！

---

## 🌊 四、第二关：梦幻发光 · 深海亚特兰蒂斯

> 丁达尔水下阳光穹顶、水波焦散白沙海床、24 簇荧光珊瑚礁、16 只脉动发光 3D 水母、200+ 升腾气泡与珍珠圣殿！

<div align="center">
  <img src="public/ppt_assets/lv2_ocean_live.png" alt="第 2 关深海亚特兰蒂斯全景" width="100%" />
  <br/>
  <sub><b>▲ 第 2 关全景：深海亚特兰蒂斯珊瑚水母秘境 × 珍珠圣殿皇冠小黑猫大魔王</b></sub>
</div>

<br/>

<table>
  <tr>
    <th width="50%">😈 暗夜紫晶恶魔大翼 · 深海高空巡航</th>
    <th width="50%">💥 深海破盾漩涡 × 合体共鸣爆发</th>
  </tr>
  <tr>
    <td><img src="docs/images/lv2_demon_wings.png" alt="第 2 关深海暗夜紫晶恶魔大翼巡航" width="100%" /></td>
    <td><img src="docs/images/lv2_vortex_combo.png" alt="第 2 关深海地裂漩涡与合体共鸣" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub>抬高硬件或按 <code>R</code> 键展开暗夜紫晶恶魔大翼，在荧光珊瑚与水母群上方自由上浮航拍</sub></td>
    <td align="center"><sub>摇晃板子（<code>Q</code>）或双器共鸣（<code>C</code>）掀起巨型波动，一举震碎皇冠小黑猫护盾</sub></td>
  </tr>
</table>

### 🫧 第二关深海生态与机制特色
- **环境骤变奇观**：点击右上角 **`🌊 切第2关:深海世界`** 一键潜入深海，隐藏第 1 关陆地城镇，全面替换天空穹顶、海底白沙水波焦散与深海雾效。
- **物理传感器深海专属玩法**：
  - **气压/高度传感器（`R`）** → 控制小法师展开紫晶恶魔大翼，在水下气泡群中自由上浮巡航；
  - **摇晃/加速度传感器（`Q`）** → 在水底掀起强力漩涡冲击波，震碎皇冠小黑猫的护盾。

---

## 😈 五、炸裂视觉特效与物理元素组合技

<table>
  <tr>
    <th width="50%">😈 哥特暗夜紫晶恶魔大翼（高空航拍）</th>
    <th width="50%">🌀 720° 翻滚 × 双元素共鸣高光</th>
  </tr>
  <tr>
    <td><img src="public/ppt_assets/demon_wings_live.png" alt="暗夜紫晶恶魔大翼" width="100%" /></td>
    <td><img src="docs/images/lv2_vortex_combo.png" alt="合体共鸣超级爆发" width="100%" /></td>
  </tr>
</table>

| 组合技 / 特效名称 | 硬件物理触发方式 | 键鼠触发 | 视觉与战斗效果 |
| :--- | :--- | :--- | :--- |
| **✨ 双硬件合体共鸣** | 按住 **Grove 白键** + **猛挥 Wio 魔杖** | **`C` 键** | 召唤金色天柱 + 蓝电狂雷，对 BOSS 造成 **220 点** 巨额爆发 + 双板声光齐闪 |
| **🔥🌬️ 风助火势·火龙卷** | Wio 切 **🔥 烈焰** + Grove **吹气 / 抬高** | `1` + **`R` 键** | 展开暗夜紫晶恶魔翼直冲云霄，脚下卷起 **26 米高火龙卷** + HP +25 |
| **⚡📣 雷公怒吼·天雷阵** | Wio 切 **⚡ 雷霆** + 对 Grove **大喊** | `3` + **`E` 键** | 《光·遇》金色共鸣波叠加全屏天雷审判，瞬间清场弹幕与小怪 |
| **😈 暗夜紫晶恶魔大翼** | Grove **吹气 / 抬高高度传感器** | **`R` 键** | 曜石骨脊 + 霓虹紫绯红渐层翼膜 + 紫金魔环 + 星尘瀑布，高空/海底悬浮 4.2 秒 |
| **🌀 720° 星光前滚翻** | 按 **Wio 顶部 `A` 键** | **鼠标右键** / **`J` 键** | 高速前滚两整圈飞跃 15 米 + 青白光柱与无敌帧 |

---

## 🎼 六、三大场景专属 Web Audio 电影级配乐

游戏内置 **全程序化 Web Audio 音乐厅级合成器**（搭载暖色低通滤波与立体声延时空间混响总线），根据玩家所处关卡与战斗状态 **自动无缝切歌**：

| 场景状态 | 主题曲名称 | 调式与音色编排 | 听觉氛围 |
| :--- | :--- | :--- | :--- |
| **🌇 第 1 关探索** | 《海畔星光圆舞曲》 | C 大调暖色电钢 + 温暖弦乐 Pad + 日系和弦分解 | 宫崎骏 / 久石让式悠扬治愈海风 |
| **🌊 第 2 关深海** | 《水晶人鱼梦境》 | D Lydian 调式剔透水晶竖琴 + 长延时深海氛围 Pad | 《光·遇》× 德彪西般空灵水下幻境 |
| **👑 BOSS 决战** | 《魔法圆舞交响》 | A 小调动感弦乐拨弦 + 轻快脉冲底鼓 + 高音华彩 | 任天堂风俏皮又燃的巅峰对决感 |

---

## 🔌 七、双开源硬件 100% 全模块深度联动说明书

<table>
  <tr>
    <th width="50%">🪄 双硬件同步亮屏实拍（Wio + Grove）</th>
    <th width="50%">💻 双板直连笔记本桌面实战全景</th>
  </tr>
  <tr>
    <td><img src="public/ppt_assets/hw_dual_glow.jpg" alt="双硬件彩屏与 OLED 同步实拍" width="100%" /></td>
    <td><img src="public/ppt_assets/hw_desk_setup.jpg" alt="双硬件连接笔记本桌面实拍" width="100%" /></td>
  </tr>
</table>

### 1. 左手硬件：Wio Terminal 赛博魔杖（`COM7`）

> 正面横握（5 向摇杆在右下角，顶部三按键从左到右丝印为 `C` — `B` — `A`）。

| 板载模块 / 按键 | 物理操作方式 | 游戏内映射效果 |
| :--- | :--- | :--- |
| **🕹️ 5 向摇杆（推拉）** | 上下左右推动摇杆 | 控制星辰小法师 360° 丝滑跑图走位（自动对齐当前镜头朝向） |
| **💎 5 向摇杆（中心按压）** | 垂直往下按一下摇杆 | 一键切换 🔥 烈焰 / ❄️ 寒冰 / ⚡ 雷霆形态，2.4 寸彩屏法印同步切换 |
| **🌀 顶部 `A` 键（最右）** | 短按 | **720° 星光前滚翻冲刺**（15 米高速位移 + 青白光柱 + 无敌帧） |
| **✨ 顶部 `B` 键（中间）** | 短按 / 连按 | **按键魔法普攻连发**（发射当前元素飞弹） |
| **☄️ 顶部 `C` 键（最左）** | 短按 | 能量满 100% 释放 **星陨终极必杀**；未满时快捷切换元素 |
| **🪄 LIS3DHTR 加速度计** | 凌空挥动主板 | **体感挥杖施法**（动态静止基线防误触，挥得越猛最高 2 倍暴击） |
| **📺 2.4 寸彩屏 + 🔊 蜂鸣器** | 自动双向反馈 | 实时绘制元素几何法印、连击数、双方血条与能量条；受伤红屏闪烁、大招全屏白闪 |

### 2. 右手硬件：Grove Beginner Kit 魔法祭坛（`COM9` · 10/10 全模块大满贯）

| 序号 | 板载传感器 / 模块 | 物理动作 | 双关卡联动功能（零闲置） |
| :---: | :--- | :--- | :--- |
| **01** | **🎛️ 旋转电位器 (`A0`)** | 左右拧动旋钮 | **360° 电影级云台视角旋转**，环顾海岛与深海全景 |
| **02** | **🔘 白色实体按键 (`D6`)** | 短按 / 长按 | 邮筒取信、引爆元素共鸣；按住配挥 Wio 触发 **双器合体共鸣** |
| **03** | **🌑 光敏传感器 (`A6`)** | 用手遮挡光线 | 进入 **暗影透明隐身**（解封暗影水晶 + 免疫 BOSS 激光与索敌） |
| **04** | **📣 声音传感器 (`A2`)** | 对麦大喊（3 帧抗噪防抖） | 炸开 **《光·遇》金色共鸣光球**清怪、震散弹幕、触发【雷公怒吼】 |
| **05** | **💥 三轴加速度计 (`I2C`)** | 拍桌 / 摇晃板子 | 第 1 关拍出 8 道金刺破盾；第 2 关摇晃掀起 **深海漩涡** |
| **06** | **🌬️ 气压/高度 (`BMP280/SPA06`)** | 吹气 / 快速抬高板子 | 展开 **暗夜紫晶恶魔大翼**高空航拍 / 海底上浮 + 回血 `+25` |
| **07** | **🔥 温湿度传感器 (`DHT20`)** | 哈热气 / 手心捂热 | 触发 **10 秒「魔力沸腾暴走」**，全技能伤害大幅飙升 |
| **08-10** | **📺 OLED + 💡 LED + 🔊 蜂鸣器** | 自动声光电联动 | OLED 实时显示 `SKY ALTAR 3D` 与云台角度；施法/受击全维声光反馈 |

> **30 秒硬件连接步骤**：① 关闭 Arduino IDE 释放端口 → ② USB 连接 Wio（`COM7`）与 Grove（`COM9`，Win11 需装 CP210x Universal 驱动） → ③ Chrome/Edge 打开游戏点击右上角分别连接即可。

---

## ⌨️🖱️ 八、电脑键鼠全套 3A 操控对照表

没有硬件？打开 [**在线试玩链接**](https://lecasnocu-glitch.github.io/star-mage-3d/) 或本地页面，直接使用键鼠即可体验 **100% 全部技能与关卡内容**：

| 操控分类 | 键盘 / 鼠标操作 | 对应功能 |
| :--- | :--- | :--- |
| **移动跑图** | **`W` `A` `S` `D`** 或 **方向键** | 360° 自由移动（自动对齐镜头） |
| **镜头控制** | **鼠标按住拖拽** / **滚轮** / **`V` 键** | 360° 自由旋转俯仰 / 缩放远近 / 切换第一人称视角 |
| **基础施法** | **鼠标左键单击** / **`Space`** / **`K`** | 发射当前元素魔法飞弹（支持连发） |
| **翻滚闪避** | **鼠标右键单击** / **`J`** | **🌀 720° 星光前滚翻冲刺**（15 米高速位移 + 无敌帧） |
| **元素切换** | **`1` / `2` / `3`** 或 **`Tab`** | 切换 **🔥 烈焰 / ❄️ 寒冰 / ⚡ 雷霆** |
| **交互与隐身** | **`F`** / **按住 `Shift`** | 📮 邮筒取信与引爆共鸣 / 🌑 暗影隐身（免疫激光） |
| **四大神技** | **`E`** / **`Q`** / **`R`** / **`T`** | 📣 声波清屏 / 💥 金刺漩涡破盾 / 😈 恶魔翼起飞 / 🔥 魔力沸腾 |
| **终极爆发** | **`C`** / **`L`** 或 **`X`** | ✨ 合体共鸣金柱天雷 / ☄️ 星陨终极必杀 |
| **关卡切换** | **`G` 键** 或右上角 **`🌊 切第2关`** 按钮 | 一键在「黄金夕阳岛」与「深海亚特兰蒂斯」间切换 |

---

## 🤖 九、AI 导演引擎、路演 PPT 与全栈架构

<table>
  <tr>
    <th width="50%">🎬 网页版星海发布会级路演 PPT</th>
    <th width="50%">🎨 3D 场景手绘贴图资产（云海 &amp; 石板）</th>
  </tr>
  <tr>
    <td><img src="docs/images/ppt_cover.png" alt="星海奇幻网页版路演 PPT 首页" width="100%" /></td>
    <td>
      <img src="public/textures/skybox.jpg" alt="奇幻云海天空盒贴图" width="49%" />
      <img src="public/textures/stone_floor.jpg" alt="手绘魔法石板地面贴图" width="49%" />
    </td>
  </tr>
  <tr>
    <td align="center"><sub>内置支持本地 MP4 宣传片拖放放映、星尘粒子与一键直达实机游戏（<a href="https://lecasnocu-glitch.github.io/star-mage-3d/ppt.html">在线预览 PPT</a>）</sub></td>
    <td align="center"><sub>零外部 CDN 依赖：<code>three.min.js</code>、<code>GLTFLoader.js</code>、模型与贴图全量本地托管</sub></td>
  </tr>
</table>

```mermaid
flowchart LR
    subgraph HW["🔌 双开源硬件感知层 (28Hz JSON)"]
        WIO["Wio Terminal (COM7)<br/>摇杆 · A/B/C键 · 挥杖 · 2.4寸彩屏"]
        GRV["Grove Kit (COM9)<br/>旋钮 · 白键 · 光敏 · 声音 · 气压 · 温湿度 · OLED"]
    end

    subgraph FE["🌐 浏览器 3D 引擎 (Web Serial + Three.js)"]
        SER["Web Serial API 双向串口流<br/>(<35ms 延迟 + 静止基线防误触)"]
        GAME["3D 双世界渲染 & 键鼠交互<br/>第1关夕阳岛 ↔ 第2关深海 + 恶魔大翼"]
        BGM["Web Audio 电影级配乐引擎<br/>三套场景专属主题曲无缝切换"]
    end

    subgraph AI["🤖 AI 导演层 (Node.js v24 / 纯静态兜底)"]
        TAUNT["/api/boss-taunt<br/>BOSS 实时语音嘲讽"]
        REPORT["/api/battle-report<br/>战后 S+ 物理数据战报"]
    end

    WIO <-->|"115200bps"| SER
    GRV <-->|"115200bps"| SER
    SER --> GAME
    GAME <--> BGM
    GAME <--> TAUNT
    GAME <--> REPORT
```

---

## 🚀 十、本地运行、硬件烧录与目录结构

### 1. 零依赖 10 秒启动本地版（含完整 AI 后端代理）

无需安装任何第三方 `npm` 包，确保本机有 **Node.js**（推荐 v18+ / v24）即可直接启动：

```bash
git clone https://github.com/lecasnocu-glitch/star-mage-3d.git
cd star-mage-3d
node server.js
```

启动后用 **Chrome / Edge** 打开：
- **🎮 本地 3D 游戏**：`http://localhost:3000`
- **🎬 本地路演 PPT**：`http://localhost:3000/ppt.html`
- *(可选)* 点击页面右上角 **`⚙️ AI 配置`** 填写任意 OpenAI 兼容 API Key（DeepSeek / OpenAI 等），即可切换为云端实时大模型生成台词；未配置或离线状态下会自动启用内置高燃兜底引擎。

### 2. 硬件固件位置
- **Wio Terminal 固件**：[`firmware/wio_wand/wio_wand.ino`](firmware/wio_wand/wio_wand.ino)
- **Grove Beginner Kit 固件**：[`firmware/grove_altar/grove_altar.ino`](firmware/grove_altar/grove_altar.ino)（已兼容 BMP280 与新版 SPA06-003 气压传感器、DHT20 温湿度与双地址加速度计）

### 3. 完整仓库目录结构

```text
star-mage-3d/
├── server.js                          # 零依赖 Node.js 游戏托管与 AI 导演后端
├── package.json                       # 项目配置（CommonJS）
├── generate_ppt.js                    # 标准 PowerPoint (.pptx) 自动生成脚本
├── 星辰小法师3D_黑客松路演PPT.pptx      # 可直接用于主办方投屏的标准 PPTX 文件
├── firmware/
│   ├── wio_wand/wio_wand.ino          # 左手 Wio Terminal 赛博魔杖完整固件
│   └── grove_altar/grove_altar.ino    # 右手 Grove Beginner Kit 10/10 全模块固件
├── docs/
│   └── images/                        # README 图文画廊实机高清截图
└── public/
    ├── index.html                     # 完整 Three.js 3D 双关卡游戏 + 键鼠/串口 + Web Audio BGM
    ├── ppt.html                       # 星海奇幻发布会级网页路演 PPT（支持拖放 MP4 宣传片）
    ├── three.min.js                   # 本地托管 Three.js 核心库
    ├── GLTFLoader.js                  # 本地托管 GLB 模型加载器
    ├── models/                        # 混元 3D 角色模型（mage.glb / boss.glb / cat_boss.glb）与立绘
    ├── textures/                      # 3D 奇幻云海天空盒 & 魔法石板地面贴图
    └── ppt_assets/                    # 双关卡实机大图 & 双硬件亮屏实拍图
```

---

<div align="center">

**🌟 第 17 组 · 星辰小队（树叶 · 粒秋 · 小梅）出品 🌟**

如果觉得这个双硬件 × 3D × AI 项目酷炫好玩，欢迎点个 **Star ⭐** 支持！

[**🎮 立即在线试玩**](https://lecasnocu-glitch.github.io/star-mage-3d/) &nbsp;·&nbsp; [**🎬 查看路演 PPT**](https://lecasnocu-glitch.github.io/star-mage-3d/ppt.html)

</div>
