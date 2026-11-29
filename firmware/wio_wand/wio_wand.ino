/**
 * 赛博法师：物理结印打 AI BOSS
 * 硬件 2：Seeed Studio Wio Terminal
 * 角色：右手「赛博魔杖 + 手持战术法印屏」
 *
 * 功能映射：
 * - 5向摇杆：控制赛博法师 360° 走位躲避弹幕
 * - 顶部 KEY_A (左)：闪现瞬移 (Dash)
 * - 顶部 KEY_B (中)：按键施法 (备用普攻)
 * - 顶部 KEY_C (右)：元素过载必杀技
 * - 板载加速度计 (Wire1 LIS3DHTR)：挥动魔杖触发元素飞弹！(原生 Wire1 直读，免装额外库)
 * - 2.4寸彩屏 (TFT_eSPI)：实时显示当前元素法印、魔力条、BOSS 预警与连击数
 * - 板载蜂鸣器：施法与受击音效反馈
 *
 * 依赖库：仅需安装 Seeed SAMD Boards 开发板包（自带 TFT_eSPI）
 */

#include <TFT_eSPI.h>
#include <Wire.h>

TFT_eSPI tft;

// 板载 LIS3DHTR 加速度计挂在 Wire1，地址 0x18
const uint8_t WIO_LIS_ADDR = 0x18;
bool hasWioAccel = false;

// 同步自电脑端的游戏状态
int currentElem = 0;     // 0=FIRE, 1=ICE, 2=THUNDER
int playerHp = 100;
int bossHp = 100;
int energy = 0;
int combo = 0;
String alertMsg = "READY TO CAST";
bool needRedraw = true;

unsigned long lastSendMs = 0;
unsigned long lastRedrawMs = 0;
unsigned long flashUntilMs = 0;
String cmdBuf = "";

// 颜色配置（RGB565）
const uint16_t COLOR_BG      = 0x0842; // 深赛博黑蓝
const uint16_t COLOR_FIRE    = 0xF9A0; // 烈焰橙红
const uint16_t COLOR_ICE     = 0x07FF; // 寒冰青蓝
const uint16_t COLOR_THUNDER = 0xB81F; // 雷霆霓虹紫
const uint16_t COLOR_DANGER  = 0xF800; // 警报红

bool initWioLIS3DH() {
  Wire1.begin();
  Wire1.beginTransmission(WIO_LIS_ADDR);
  Wire1.write(0x0F); // WHO_AM_I
  if (Wire1.endTransmission(false) != 0) return false;
  Wire1.requestFrom(WIO_LIS_ADDR, (uint8_t)1);
  if (Wire1.available() && Wire1.read() == 0x33) {
    Wire1.beginTransmission(WIO_LIS_ADDR);
    Wire1.write(0x20); // CTRL_REG1: 100Hz XYZ
    Wire1.write(0x57);
    Wire1.endTransmission();

    Wire1.beginTransmission(WIO_LIS_ADDR);
    Wire1.write(0x23); // CTRL_REG4: ±4g
    Wire1.write(0x10);
    Wire1.endTransmission();
    return true;
  }
  return false;
}

// 读取挥杖加速度强度（mg 偏差）
int readSwingPower() {
  if (!hasWioAccel) return 0;
  Wire1.beginTransmission(WIO_LIS_ADDR);
  Wire1.write(0x28 | 0x80);
  if (Wire1.endTransmission(false) != 0) return 0;
  Wire1.requestFrom(WIO_LIS_ADDR, (uint8_t)6);
  if (Wire1.available() < 6) return 0;

  int16_t x = (int16_t)(Wire1.read() | (Wire1.read() << 8));
  int16_t y = (int16_t)(Wire1.read() | (Wire1.read() << 8));
  int16_t z = (int16_t)(Wire1.read() | (Wire1.read() << 8));

  float gx = x / 8192.0f;
  float gy = y / 8192.0f;
  float gz = z / 8192.0f;
  float mag = sqrt(gx * gx + gy * gy + gz * gz);
  return (int)(fabs(mag - 1.0f) * 1000.0f);
}

void beep(int freq, int ms) {
  tone(WIO_BUZZER, freq, ms);
}

uint16_t getElemColor(int e) {
  if (e == 0) return COLOR_FIRE;
  if (e == 1) return COLOR_ICE;
  return COLOR_THUNDER;
}

const char* getElemName(int e) {
  if (e == 0) return "FIRE";
  if (e == 1) return "ICE";
  return "THUNDER";
}

// 绘制魔杖战术法印界面
void drawHud() {
  uint16_t accent = getElemColor(currentElem);

  // 顶部状态栏
  tft.fillRect(0, 0, 320, 36, 0x10A4);
  tft.setTextColor(accent, 0x10A4);
  tft.setTextSize(2);
  tft.setCursor(12, 10);
  tft.print("WAND // ");
  tft.print(getElemName(currentElem));

  tft.setTextColor(TFT_WHITE, 0x10A4);
  tft.setCursor(215, 10);
  tft.print("x");
  tft.print(combo);
  tft.print("   ");

  // 中央法印魔法阵区域
  tft.fillRect(0, 36, 320, 128, COLOR_BG);
  int cx = 160, cy = 98;
  tft.drawCircle(cx, cy, 48, accent);
  tft.drawCircle(cx, cy, 38, TFT_DARKGREY);

  // 根据元素画不同几何法印
  if (currentElem == 0) {
    // 烈焰：正三角
    tft.drawTriangle(cx, cy - 32, cx - 28, cy + 20, cx + 28, cy + 20, accent);
    tft.drawTriangle(cx, cy - 22, cx - 18, cy + 14, cx + 18, cy + 14, TFT_YELLOW);
  } else if (currentElem == 1) {
    // 寒冰：菱形雪花
    tft.drawLine(cx, cy - 32, cx, cy + 32, accent);
    tft.drawLine(cx - 32, cy, cx + 32, cy, accent);
    tft.drawLine(cx - 22, cy - 22, cx + 22, cy + 22, TFT_WHITE);
    tft.drawLine(cx - 22, cy + 22, cx + 22, cy - 22, TFT_WHITE);
  } else {
    // 雷霆：闪电折线
    tft.drawLine(cx + 8, cy - 32, cx - 14, cy + 2, accent);
    tft.drawLine(cx - 14, cy + 2, cx + 10, cy + 2, TFT_YELLOW);
    tft.drawLine(cx + 10, cy + 2, cx - 10, cy + 32, accent);
  }

  // 警报横幅
  uint16_t bannerBg = alertMsg.startsWith("WARN") ? COLOR_DANGER : 0x18E5;
  tft.fillRect(0, 164, 320, 26, bannerBg);
  tft.setTextColor(TFT_WHITE, bannerBg);
  tft.setTextSize(2);
  tft.setCursor(10, 170);
  tft.print(alertMsg.substring(0, 24));

  // 底部血量与能量条
  tft.fillRect(0, 190, 320, 50, 0x0000);
  tft.setTextSize(1);
  tft.setTextColor(TFT_GREEN, TFT_BLACK);
  tft.setCursor(12, 196);
  tft.print("MAGE HP:");
  tft.drawRect(70, 195, 236, 10, TFT_DARKGREY);
  tft.fillRect(72, 197, map(constrain(playerHp, 0, 100), 0, 100, 0, 232), 6, TFT_GREEN);

  tft.setTextColor(TFT_RED, TFT_BLACK);
  tft.setCursor(12, 211);
  tft.print("BOSS HP:");
  tft.drawRect(70, 210, 236, 10, TFT_DARKGREY);
  tft.fillRect(72, 212, map(constrain(bossHp, 0, 100), 0, 100, 0, 232), 6, TFT_RED);

  tft.setTextColor(accent, TFT_BLACK);
  tft.setCursor(12, 226);
  tft.print("ULT ENG:");
  tft.drawRect(70, 225, 236, 10, TFT_DARKGREY);
  tft.fillRect(72, 227, map(constrain(energy, 0, 100), 0, 100, 0, 232), 6, accent);
}

// 处理电脑下发同步指令
// 格式示例：STATE:elem,playerHp,bossHp,energy,combo  或 ALERT:text 或 FX:CAST/HURT/ULT
void handleCommand(const String& line) {
  if (line.startsWith("STATE:")) {
    String p = line.substring(6);
    int c1 = p.indexOf(',');
    int c2 = p.indexOf(',', c1 + 1);
    int c3 = p.indexOf(',', c2 + 1);
    int c4 = p.indexOf(',', c3 + 1);
    if (c1 > 0 && c2 > 0 && c3 > 0 && c4 > 0) {
      currentElem = constrain(p.substring(0, c1).toInt(), 0, 2);
      playerHp    = constrain(p.substring(c1 + 1, c2).toInt(), 0, 100);
      bossHp      = constrain(p.substring(c2 + 1, c3).toInt(), 0, 100);
      energy      = constrain(p.substring(c3 + 1, c4).toInt(), 0, 100);
      combo       = p.substring(c4 + 1).toInt();
      needRedraw = true;
    }
  } else if (line.startsWith("ALERT:")) {
    alertMsg = line.substring(6);
    needRedraw = true;
  } else if (line.startsWith("FX:CAST")) {
    beep(900 + currentElem * 200, 45);
  } else if (line.startsWith("FX:HURT")) {
    beep(220, 150);
    tft.fillScreen(COLOR_DANGER);
    flashUntilMs = millis() + 90;
  } else if (line.startsWith("FX:ULT")) {
    beep(1300, 180);
    tft.fillScreen(TFT_WHITE);
    flashUntilMs = millis() + 100;
  }
}

void setup() {
  Serial.begin(115200);

  // 初始化按键与 5 向摇杆
  pinMode(WIO_KEY_A, INPUT_PULLUP);
  pinMode(WIO_KEY_B, INPUT_PULLUP);
  pinMode(WIO_KEY_C, INPUT_PULLUP);
  pinMode(WIO_5S_UP, INPUT_PULLUP);
  pinMode(WIO_5S_DOWN, INPUT_PULLUP);
  pinMode(WIO_5S_LEFT, INPUT_PULLUP);
  pinMode(WIO_5S_RIGHT, INPUT_PULLUP);
  pinMode(WIO_5S_PRESS, INPUT_PULLUP);
  pinMode(WIO_BUZZER, OUTPUT);

  hasWioAccel = initWioLIS3DH();

  tft.begin();
  tft.setRotation(3); // 横屏（摇杆在右下，三按键在顶部）
  tft.fillScreen(COLOR_BG);
  drawHud();

  beep(784, 80);
}

void loop() {
  unsigned long now = millis();

  // 闪屏恢复
  if (flashUntilMs > 0 && now >= flashUntilMs) {
    flashUntilMs = 0;
    needRedraw = true;
  }

  // 读取串口下行指令
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (cmdBuf.length() > 0) {
        handleCommand(cmdBuf);
        cmdBuf = "";
      }
    } else if (cmdBuf.length() < 64) {
      cmdBuf += c;
    }
  }

  // 每 35ms (~28Hz) 上报摇杆、按键、挥杖动作
  if (now - lastSendMs >= 35) {
    lastSendMs = now;

    int dx = 0, dy = 0;
    if (digitalRead(WIO_5S_LEFT) == LOW)  dx = -1;
    if (digitalRead(WIO_5S_RIGHT) == LOW) dx = 1;
    if (digitalRead(WIO_5S_UP) == LOW)    dy = -1;
    if (digitalRead(WIO_5S_DOWN) == LOW)  dy = 1;

    int kA = (digitalRead(WIO_KEY_A) == LOW) ? 1 : 0; // 闪现
    int kB = (digitalRead(WIO_KEY_B) == LOW) ? 1 : 0; // 施法
    int kC = (digitalRead(WIO_KEY_C) == LOW) ? 1 : 0; // 大招
    int kP = (digitalRead(WIO_5S_PRESS) == LOW) ? 1 : 0;
    int swing = readSwingPower();

    Serial.print("{\"dev\":\"wio\",\"dx\":");
    Serial.print(dx);
    Serial.print(",\"dy\":");
    Serial.print(dy);
    Serial.print(",\"a\":");
    Serial.print(kA);
    Serial.print(",\"b\":");
    Serial.print(kB);
    Serial.print(",\"c\":");
    Serial.print(kC);
    Serial.print(",\"p\":");
    Serial.print(kP);
    Serial.print(",\"swing\":");
    Serial.print(swing);
    Serial.println("}");
  }

  // 限流刷新屏幕（最高 8fps，保证按键和串口零延迟）
  if (needRedraw && flashUntilMs == 0 && (now - lastRedrawMs >= 120)) {
    lastRedrawMs = now;
    needRedraw = false;
    drawHud();
  }
}
