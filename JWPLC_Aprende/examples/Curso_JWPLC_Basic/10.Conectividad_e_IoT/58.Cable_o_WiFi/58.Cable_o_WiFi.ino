// Curso JWPLC Basic · Lección 58 · Cable o WiFi: una sola red para todo
// La guía de la lección (qué vas a aprender, qué conectar, cómo probarlo y
// qué practicar) está en el README.md del ejemplo; en JWPLC Sim se ve a la
// izquierda del código.

// La máquina: la bomba de pozo de la lección 57. El selector S1 (I0.0) la
// pide y el contactor KM1 (Q0.0) la mueve.
//
// JWPLC_Red es la red del programa: las librerías de la unidad (NTP, MQTT,
// HTTP, mDNS, panel web y JW Cloud) salen por ella sin saber si va por cable
// o por WiFi. Aquí va por cable; para WiFi se cambia una sola línea (ver la
// guía).

#include <JWPLC_Red.h>
// Para WiFi en la placa: descomentar estas dos líneas y la de connect() en setup().
// #include <JWPLC_WiFi.h>
// const char RED[] = "MiRed", CLAVE[] = "MiClave";

bool redAntes = false;
uint32_t ultimoReporte = 0;

void setup()
{
    Serial.begin(115200);
    Serial.println("Lección 58: la red del pozo");

    // JWPLC_WiFi.connect(RED, CLAVE);
    JWPLC_Red.useEthernet(); // con WiFi: JWPLC_Red.useAuto() (cable si hay, si no WiFi)
}

void loop()
{
    // La bomba no depende de la red: el tablero sigue trabajando sin ella.
    digitalWrite(Q0_0, digitalRead(I0_0));

    // Avisar cuando la red queda lista o se pierde.
    const bool red = JWPLC_Red.isReady();
    if (red != redAntes)
    {
        redAntes = red;
        if (red)
        {
            Serial.print("Red lista por ");
            Serial.print(JWPLC_Red.activeName());
            Serial.print(": ");
            Serial.println(JWPLC_Red.localIP());
        }
        else
        {
            Serial.println("Sin red: la bomba sigue en local");
        }
    }

    // Cada 10 s, el estado completo de la red.
    if (millis() - ultimoReporte >= 10000)
    {
        ultimoReporte = millis();
        JWPLC_Red.printStatus(Serial);
    }
}
