// @run 3s
// @expect serial contains "ready"
// @expect serial matches /distance=\d+ cm/
// @expect pin 13 frequency 2Hz ±5%

const int TRIG = 7, ECHO = 6, LIGHT = 13;

void setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LIGHT, OUTPUT);
  Serial.begin(9600);
  Serial.println("ready");
}

void loop() {
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long cm = pulseIn(ECHO, HIGH) / 58;
  Serial.print("distance=");
  Serial.print(cm);
  Serial.println(" cm");
  digitalWrite(LIGHT, HIGH);
  delay(250);
  digitalWrite(LIGHT, LOW);
  delay(250);
}
