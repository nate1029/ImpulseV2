#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_SSD1306.h>
Adafruit_MPU6050 imu;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
void setup() {
  Serial.begin(115200);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
  if (!imu.begin()) { Serial.println("No MPU6050"); return; }
  imu.setAccelerometerRange(MPU6050_RANGE_8_G);
  Serial.printf("Range: %d g\n", 2 << imu.getAccelerometerRange());
}
void loop() {
  sensors_event_t a, g, t;
  imu.getEvent(&a, &g, &t);
  display.clearDisplay();
  display.setCursor(0, 0);
  display.print(a.acceleration.x);
  display.display();
  delay(500);
}
