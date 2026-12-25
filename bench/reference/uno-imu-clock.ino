#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <RTClib.h>
Adafruit_MPU6050 imu;
RTC_DS1307 rtc;
void setup() {
  Serial.begin(9600);
  Serial.println(imu.begin(0x69) ? F("IMU ok") : F("IMU missing"));
  Serial.println(rtc.begin() ? F("CLOCK ok") : F("CLOCK missing"));
}
void loop() {
  sensors_event_t a, g, t;
  imu.getEvent(&a, &g, &t);
  Serial.println(a.acceleration.x);
  delay(1000);
}
