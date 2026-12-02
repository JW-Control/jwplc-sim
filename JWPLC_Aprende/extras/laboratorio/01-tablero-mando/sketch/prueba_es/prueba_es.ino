// Laboratorio · Tablero de mando · JWPLC Basic
//
// Prueba de E/S del tablero: cada salida copia su entrada (Q0.k = I0.k) y el
// monitor serie avisa cada cambio. Sirve para comprobar el cableado banana:
// por ejemplo, +24V → SB1 13, SB1 14 → I0.0, Q0.0 (borne rojo) → +24V,
// Q0.0 (borne negro) → H1 X1 y H1 X2 → 0V: al pulsar SB1 se enciende H1.
// Cambie este programa por el de su práctica.

static const uint16_t ENTRADA[8] = {I0_0, I0_1, I0_2, I0_3, I0_4, I0_5, I0_6, I0_7};
static const uint16_t SALIDA[8] = {Q0_0, Q0_1, Q0_2, Q0_3, Q0_4, Q0_5, Q0_6, Q0_7};
static bool antes[8] = {};

void setup()
{
    Serial.begin(115200);
    for (uint8_t k = 0; k < 8; k++) pinMode(SALIDA[k], OUTPUT);
    Serial.println("Tablero de mando: prueba de E/S (Q0.k = I0.k)");
}

void loop()
{
    for (uint8_t k = 0; k < 8; k++)
    {
        const bool v = digitalRead(ENTRADA[k]);
        digitalWrite(SALIDA[k], v ? HIGH : LOW);
        if (v != antes[k])
        {
            antes[k] = v;
            Serial.printf("I0.%u %s -> Q0.%u\n", k, v ? "ON" : "OFF", k);
        }
    }
    delay(10);
}
