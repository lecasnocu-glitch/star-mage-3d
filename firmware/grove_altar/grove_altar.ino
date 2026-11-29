/**
 * 赛博法师：物理结印打 AI BOSS
 * 硬件 1：Grove Beginner Kit for Arduino (Seeeduino Lotus / Arduino Uno)
 * 角色：左手「实体元素祭坛」
 *
 * 功能映射：
 * - A0 旋转电位器：切换元素 (0=烈焰 FIRE, 1=寒冰 ICE, 2=雷霆 THUNDER)
 * - A6 光线传感器：捂住遮光 -> 暗影隐身躲避全屏激光
 * - A2 声音传感器：拍手 / 大喊 -> 声波震荡波清除弹幕
 * - D6 物理按键  ：引爆元素法阵 / 确认
 * - I2C 加速度计 ：拍桌 / 摇晃 -> 震碎 BOSS 护盾 (原生 I2C 直读 LIS3DHTR，免装额外库)
 * - D4 LED + D5 蜂鸣器 + I2C OLED：声光屏实时反馈
 *
 * 依赖库：仅需在 Arduino IDE 库管理器安装 "U8g2" (如暂未安装，可将下方 USE_OLED 改为 0 即可直接编译)
 */

#include <Wire.h>

#define USE_OLED 1  // 1=启用 0.96 寸 OLED 屏（需安装 U8g2 库）；0=暂不启用 OLED，零库依赖秒编译

#if USE_OLED
  #include <U8g2lib.h>
  U8X8_SSD1306_128X64_NONAME_HW_I2C u8x8(/* reset=*/ U8X8_PIN_NONE);
#endif

// 引脚定义（严格对应 Grove Beginner Kit 默认板载丝印）
const int PIN_LED    = 4;   // D4 红色 LED
const int PIN_BUZZER = 5;   // D5 蜂鸣器
const int PIN_BUTTON = 6;   // D6 按键
const int PIN_ROTARY = A0;  // A0 旋转电位器
const int PIN_SOUND  = A2;  // A2 声音传感器
const int PIN_LIGHT  = A6;  // A6 光线传感器

// 板载 LIS3DHTR 加速度计 I2C 地址（默认 0x19，部分批次为 0x18）
uint8_t lisAddr = 0x19;
bool hasAccel = false;

// 板载气压/高度传感器自动识别（兼容 BMP280 与新版 SPA06-003，免装第三方库）
uint8_t baroAddr = 0x77;
uint8_t baroType = 0; // 0=无, 1=BMP280, 2=SPA06-003
long baroBaseline = 0;
bool baroReady = false;

bool initBaroChip(uint8_t addr) {
  // 1) 探测 BMP280 (WHO_AM_I 0xD0 == 0x58)
  Wire.beginTransmission(addr);
  Wire.write(0xD0);
  if (Wire.endTransmission(false) == 0) {
    Wire.requestFrom(addr, (uint8_t)1);
    if (Wire.available() && Wire.read() == 0x58) {
      // ctrl_meas(0xF4): 温度/气压 1x 采样 + 连续正常模式 (0x27)
      Wire.beginTransmission(addr);
      Wire.write(0xF4);
      Wire.write(0x27);
      Wire.endTransmission();
      baroAddr = addr;
      baroType = 1;
      return true;
    }
  }
  // 2) 探测新版 SPA06-003 (PROD_ID 0x0D == 0x10)
  Wire.beginTransmission(addr);
  Wire.write(0x0D);
  if (Wire.endTransmission(false) == 0) {
    Wire.requestFrom(addr, (uint8_t)1);
    if (Wire.available() && Wire.read() == 0x10) {
      // PRS_CFG(0x06): 16Hz, 4x; MEAS_CFG(0x08): 连续气压+温度(0x07)
      Wire.beginTransmission(addr); Wire.write(0x06); Wire.write(0x42); Wire.endTransmission();
      Wire.beginTransmission(addr); Wire.write(0x08); Wire.write(0x07); Wire.endTransmission();
      baroAddr = addr;
      baroType = 2;
      return true;
    }
  }
  return false;
}

// 读取气压/高度相对变化值（吹气或快速抬高/压低板子时瞬间飙升）
int readBaroDelta() {
  if (baroType == 0) return 0;
  long raw = 0;
  if (baroType == 1) {
    // BMP280: 0xF7..0xF9 (20-bit unsigned pressure)
    Wire.beginTransmission(baroAddr);
    Wire.write(0xF7);
    if (Wire.endTransmission(false) != 0) return 0;
    Wire.requestFrom(baroAddr, (uint8_t)3);
    if (Wire.available() < 3) return 0;
    uint32_t b0 = Wire.read(), b1 = Wire.read(), b2 = Wire.read();
    raw = (long)((b0 << 12) | (b1 << 4) | (b2 >> 4));
  } else {
    // SPA06-003: 0x00..0x02 (24-bit signed pressure)
    Wire.beginTransmission(baroAddr);
    Wire.write(0x00);
    if (Wire.endTransmission(false) != 0) return 0;
    Wire.requestFrom(baroAddr, (uint8_t)3);
    if (Wire.available() < 3) return 0;
    uint32_t b0 = Wire.read(), b1 = Wire.read(), b2 = Wire.read();
    int32_t val = (int32_t)((b0 << 16) | (b1 << 8) | b2);
    if (val & 0x800000) val |= 0xFF000000;
    raw = val >> 4;
  }

  if (!baroReady) {
    baroBaseline = raw;
    baroReady = true;
    return 0;
  }
  long diff = labs(raw - baroBaseline);
  // 缓慢跟随环境气压基线，保留吹气/高度突变的瞬时尖峰
  baroBaseline = (baroBaseline * 15 + raw) / 16;
  return (int)constrain(diff, 0, 2000);
}

// 板载温湿度传感器原生 I2C 驱动（新版 DHT20，地址 0x38，免装第三方库）
bool hasDht20 = false;
int humBase = -1;
unsigned long lastDhtMs = 0;
int lastHumDelta = 0;

bool initDHT20() {
  Wire.beginTransmission(0x38);
  if (Wire.endTransmission() != 0) return false;
  hasDht20 = true;
  return true;
}

// 每 600ms 读一次湿度相对飙升值（用手捂热或哈一口热气，湿度会瞬间飙升 +5%~+30%！）
int readHumDelta(unsigned long now) {
  if (!hasDht20) return 0;
  if (now - lastDhtMs < 600) return lastHumDelta;
  lastDhtMs = now;

  // 发送测量命令 0xAC 0x33 0x00
  Wire.beginTransmission(0x38);
  Wire.write(0xAC); Wire.write(0x33); Wire.write(0x00);
  if (Wire.endTransmission() != 0) return 0;
  delay(12); // 快速读取上次/本次采样
  Wire.requestFrom((uint8_t)0x38, (uint8_t)6);
  if (Wire.available() < 6) return lastHumDelta;
  uint8_t d0 = Wire.read(), d1 = Wire.read(), d2 = Wire.read(), d3 = Wire.read();
  Wire.read(); Wire.read();
  if (d0 & 0x80) return lastHumDelta; // 忙状态跳过

  uint32_t rawH = ((uint32_t)d1 << 12) | ((uint32_t)d2 << 4) | (d3 >> 4);
  int humPct10 = (int)((rawH * 1000UL) >> 20); // 0~1000 (十分之一百分比)
  if (humBase < 0) { humBase = humPct10; return 0; }
  int delta = humPct10 - humBase;
  humBase = (humBase * 15 + humPct10) / 16;
  lastHumDelta = constrain(delta, 0, 500);
  return lastHumDelta;
}

// 状态变量
int bossHp = 100;
int energy = 0;
int lastElem = -1;
unsigned long lastSendMs = 0;
unsigned long lastOledMs = 0;
unsigned long ledOffMs = 0;
String cmdBuf = "";

// 自动探测并初始化 LIS3DHTR 加速度计（无需第三方库）
bool initLIS3DH(uint8_t addr) {
  Wire.beginTransmission(addr);
  Wire.write(0x0F); // WHO_AM_I 寄存器
  if (Wire.endTransmission(false) != 0) return false;
  Wire.requestFrom(addr, (uint8_t)1);
  if (Wire.available() && Wire.read() == 0x33) {
    // 开启 XYZ 轴，100Hz 正常模式
    Wire.beginTransmission(addr);
    Wire.write(0x20); // CTRL_REG1
    Wire.write(0x57);
    Wire.endTransmission();
    // ±4g 量程
    Wire.beginTransmission(addr);
    Wire.write(0x23); // CTRL_REG4
    Wire.write(0x10);
    Wire.endTransmission();
    return true;
  }
  return false;
}

// 读取加速度合成震动强度（单位：mg 偏差值）
int readShakeMagnitude() {
  if (!hasAccel) return 0;
  Wire.beginTransmission(lisAddr);
  Wire.write(0x28 | 0x80); // 自动地址递增读取 6 字节
  if (Wire.endTransmission(false) != 0) return 0;
  Wire.requestFrom(lisAddr, (uint8_t)6);
  if (Wire.available() < 6) return 0;

  int16_t x = (int16_t)(Wire.read() | (Wire.read() << 8));
  int16_t y = (int16_t)(Wire.read() | (Wire.read() << 8));
  int16_t z = (int16_t)(Wire.read() | (Wire.read() << 8));

  // 归一化大致重力矢量（±4g 下 1g ≈ 8192）
  float gx = x / 8192.0f;
  float gy = y / 8192.0f;
  float gz = z / 8192.0f;
  float mag = sqrt(gx * gx + gy * gy + gz * gz);
  int delta = (int)(fabs(mag - 1.0f) * 1000.0f);
  return delta;
}

// 触发声光反馈
void triggerFeedback(int freq, int durationMs, bool flashLed) {
  if (flashLed) {
    digitalWrite(PIN_LED, HIGH);
    ledOffMs = millis() + durationMs + 120;
  }
  if (freq > 0) {
    tone(PIN_BUZZER, freq, durationMs);
  }
}

// 更新 OLED 副屏显示（实时显示 360° 电影云台旋钮角度 + BOSS 血量 + 传感读数）
void updateOled(int rotary, int lightVal, int soundVal) {
#if USE_OLED
  int camDeg = map(rotary, 0, 1023, -180, 180);
  u8x8.setCursor(0, 0);
  u8x8.print("SKY ALTAR 3D  ");
  u8x8.setCursor(0, 2);
  u8x8.print("CAM:");
  u8x8.print(camDeg);
  u8x8.print(" deg    ");
  u8x8.setCursor(0, 4);
  u8x8.print("BOSS HP: ");
  u8x8.print(bossHp);
  u8x8.print("%  ");
  u8x8.setCursor(0, 6);
  u8x8.print("L:");
  u8x8.print(lightVal);
  u8x8.print(" S:");
  u8x8.print(soundVal);
  u8x8.print("  ");
#endif
}

// 处理来自电脑端的指令（格式：CMD:ARG\n）
void handleCommand(const String& line) {
  if (line.startsWith("HIT")) {
    triggerFeedback(880, 90, true);
  } else if (line.startsWith("WARN")) {
    triggerFeedback(440, 200, true);
  } else if (line.startsWith("ULT")) {
    triggerFeedback(1200, 250, true);
  } else if (line.startsWith("WIN")) {
    tone(PIN_BUZZER, 523, 120); delay(130);
    tone(PIN_BUZZER, 659, 120); delay(130);
    tone(PIN_BUZZER, 784, 150); delay(160);
    tone(PIN_BUZZER, 1046, 300);
    digitalWrite(PIN_LED, HIGH);
    ledOffMs = millis() + 800;
  } else if (line.startsWith("HP:")) {
    bossHp = constrain(line.substring(3).toInt(), 0, 100);
  } else if (line.startsWith("EN:")) {
    energy = constrain(line.substring(3).toInt(), 0, 100);
  }
}

void setup() {
  Serial.begin(115200);
  Wire.begin();

  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_BUTTON, INPUT);

  if (initLIS3DH(0x19)) {
    lisAddr = 0x19;
    hasAccel = true;
  } else if (initLIS3DH(0x18)) {
    lisAddr = 0x18;
    hasAccel = true;
  }

  // 自动探测气压/高度传感器（兼容 BMP280 与 SPA06-003）
  if (!initBaroChip(0x77)) {
    initBaroChip(0x76);
  }
  // 自动探测温湿度传感器 (DHT20)
  initDHT20();

#if USE_OLED
  u8x8.begin();
  u8x8.setFlipMode(1);
  u8x8.setFont(u8x8_font_chroma48medium8_r);
  u8x8.clear();
  u8x8.setCursor(0, 2);
  u8x8.print("CYBER ALTAR");
  u8x8.setCursor(0, 4);
  u8x8.print("READY...");
#endif

  // 开机自检声光
  triggerFeedback(660, 100, true);
}

void loop() {
  unsigned long now = millis();

  // 关闭闪烁后的 LED
  if (ledOffMs > 0 && now >= ledOffMs) {
    digitalWrite(PIN_LED, LOW);
    ledOffMs = 0;
  }

  // 读取串口下行指令
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (cmdBuf.length() > 0) {
        handleCommand(cmdBuf);
        cmdBuf = "";
      }
    } else if (cmdBuf.length() < 32) {
      cmdBuf += c;
    }
  }

  // 每 50ms (20Hz) 采集一次全传感器并上报 JSON
  if (now - lastSendMs >= 50) {
    lastSendMs = now;

    int rotary = analogRead(PIN_ROTARY);
    int lightVal = analogRead(PIN_LIGHT);

    // 声音传感器短窗口峰值采样（提高拍手/大喊捕捉率）
    int soundPeak = 0;
    for (int i = 0; i < 16; i++) {
      int s = analogRead(PIN_SOUND);
      if (s > soundPeak) soundPeak = s;
    }

    int btn = digitalRead(PIN_BUTTON) == HIGH ? 1 : 0;
    int shake = readShakeMagnitude();
    int air = readBaroDelta();
    int hum = readHumDelta(now);

    // 映射旋钮到三大元素（保留兼容字段，旋钮在 3D 端专职 360° 电影云台视角）
    int elem = (rotary < 341) ? 0 : ((rotary < 682) ? 1 : 2);

    // 紧凑 JSON 输出（避免使用动态 String 防止 Uno 2KB RAM 溢出）
    Serial.print("{\"dev\":\"grove\",\"rot\":");
    Serial.print(rotary);
    Serial.print(",\"elem\":");
    Serial.print(elem);
    Serial.print(",\"light\":");
    Serial.print(lightVal);
    Serial.print(",\"sound\":");
    Serial.print(soundPeak);
    Serial.print(",\"btn\":");
    Serial.print(btn);
    Serial.print(",\"shake\":");
    Serial.print(shake);
    Serial.print(",\"air\":");
    Serial.print(air);
    Serial.print(",\"hum\":");
    Serial.print(hum);
    Serial.println("}");

    // 每 250ms 刷新一次 OLED（避免 I2C 刷新阻塞高频采样）
    if (now - lastOledMs >= 250) {
      lastOledMs = now;
      updateOled(rotary, lightVal, soundPeak);
    }
  }
}
