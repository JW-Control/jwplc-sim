// Curso JWPLC Basic · Lección 59 · La hora de internet: horario punta sin poner en hora
// La guía de la lección (qué vas a aprender, qué conectar, cómo probarlo y
// qué practicar) está en el README.md del ejemplo; en JWPLC Sim se ve a la
// izquierda del código.

// La máquina: la bomba de pozo llena el reservorio cuando el flotador B1
// (I0.0) pide agua. En hora punta (18:00 a 23:00) la energía es más cara y
// la bomba espera, salvo que el nivel esté crítico (B2, I0.1). Q0.1 enciende
// la iluminación del pozo de 18:00 a 06:00.
//
// JWPLC_NTP pide la hora exacta a internet (pool.ntp.org) y la mantiene con
// el reloj interno entre consultas: no hay que ponerla en hora a mano.

#include <JWPLC_NTP.h>

const float ZONA_HORARIA = -5; // Perú, UTC-5
const uint8_t PUNTA_DESDE = 18;
const uint8_t PUNTA_HASTA = 23;

uint32_t ultimoAviso = 0;

void setup()
{
    Serial.begin(115200);
    Serial.println("Lección 59: horario punta del pozo");

    JWPLC_Red.useEthernet();
    JWPLC_NTP.begin(ZONA_HORARIA);
}

void loop()
{
    const bool enHora = JWPLC_NTP.isSynced();
    const uint8_t h = JWPLC_NTP.hour();

    // Sin hora todavía, no se sabe si es punta: la bomba trabaja normal.
    const bool punta = enHora && h >= PUNTA_DESDE && h < PUNTA_HASTA;
    const bool noche = enHora && (h >= 18 || h < 6);

    const bool pide = digitalRead(I0_0);
    const bool critico = digitalRead(I0_1);
    const bool bomba = critico || (pide && !punta);

    digitalWrite(Q0_0, bomba);
    digitalWrite(Q0_1, noche);

    if (millis() - ultimoAviso >= 5000)
    {
        ultimoAviso = millis();
        Serial.print(JWPLC_NTP.dateString());
        Serial.print(" ");
        Serial.print(JWPLC_NTP.timeString());
        Serial.print(" ");
        Serial.print(JWPLC_NTP.statusString());
        Serial.print(punta ? " | PUNTA" : " | normal");
        Serial.println(bomba ? " | bomba: SÍ" : " | bomba: NO");
    }
}
