// Fade an LED on pin 9 with a potentiometer on A0.
const int POT_PIN = A0;
const int LED_PIN = 9;

int last = -1;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  int level = map(analogRead(POT_PIN), 0, 1023, 0, 255);
  analogWrite(LED_PIN, level);

  if (abs(level - last) > 2) {
    Serial.print("brightness ");
    Serial.println(level);
    last = level;
  }
  delay(20);
}
