// Blink the onboard LED every 500 ms and print each toggle to Serial.
const int LED_PIN = LED_BUILTIN;

bool on = false;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  on = !on;
  digitalWrite(LED_PIN, on);
  Serial.println(on ? "LED on" : "LED off");
  delay(500);
}
