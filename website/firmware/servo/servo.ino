// Point a servo on pin 9 with a potentiometer on A0.
#include <Servo.h>

const int POT_PIN = A0;
const int SERVO_PIN = 9;

Servo arm;
int last = -1;

void setup() {
  arm.attach(SERVO_PIN);
  Serial.begin(115200);
}

void loop() {
  int angle = map(analogRead(POT_PIN), 0, 1023, 0, 180);
  arm.write(angle);

  if (abs(angle - last) > 1) {
    Serial.print("angle ");
    Serial.println(angle);
    last = angle;
  }
  delay(20);
}
