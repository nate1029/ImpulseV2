#include <WiFi.h>
#include <DHT.h>
#include <ESP32Servo.h>
DHT dht(4, DHT22);
Servo vent;
void setup() {
  Serial.begin(115200);
  dht.begin();
  vent.attach(13);
  vent.write(0);
  WiFi.begin("ImpulseNet", "impulse123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("IP: "); Serial.println(WiFi.localIP());
}
void loop() {
  delay(2000);
  float t = dht.readTemperature(), h = dht.readHumidity();
  if (isnan(t) || isnan(h)) return;
  Serial.printf("T=%.1f H=%.1f\n", t, h);
  vent.write(t > 20 ? 90 : 0);
}
