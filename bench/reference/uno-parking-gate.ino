#include <Servo.h>
Servo gate;
void setup() {
  Serial.begin(9600);
  pinMode(7, OUTPUT);
  pinMode(8, INPUT);
  gate.attach(9);
}
void loop() {
  digitalWrite(7, LOW); delayMicroseconds(2);
  digitalWrite(7, HIGH); delayMicroseconds(10);
  digitalWrite(7, LOW);
  long cm = pulseIn(8, HIGH, 30000) * 0.0343 / 2 + 0.5;
  gate.write(cm > 0 && cm < 20 ? 90 : 0);
  Serial.print("Distance: "); Serial.print(cm); Serial.println(" cm");
  delay(500);
}
