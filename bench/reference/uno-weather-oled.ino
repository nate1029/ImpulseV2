#include <Wire.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>
Adafruit_SSD1306 display(128, 64, &Wire, -1);
DHT dht(2, DHT22);
void setup() {
  Serial.begin(9600);
  dht.begin();
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println(F("OLED ok"));
  display.setTextColor(SSD1306_WHITE);
}
void loop() {
  delay(2000);
  float t = dht.readTemperature(), h = dht.readHumidity();
  if (isnan(t) || isnan(h)) return;
  Serial.print(F("T=")); Serial.print(t, 1); Serial.print(F(" H=")); Serial.println(h, 1);
  display.clearDisplay();
  display.setCursor(0, 0);
  display.print(t, 1); display.println(F(" C"));
  display.print(h, 1); display.println(F(" %"));
  display.display();
}
