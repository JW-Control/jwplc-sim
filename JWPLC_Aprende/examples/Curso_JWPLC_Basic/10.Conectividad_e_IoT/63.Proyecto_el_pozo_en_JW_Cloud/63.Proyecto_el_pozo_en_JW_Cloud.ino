// Curso JWPLC Basic · Lección 63 · Proyecto: el pozo en JW Cloud
// La guía de la lección (qué vas a aprender, qué conectar, cómo probarlo y
// qué practicar) está en el README.md del ejemplo; en JWPLC Sim se ve a la
// izquierda del código.

// La máquina: la bomba de pozo completa. El flotador B1 (I0.0) pide agua,
// el térmico F1 (I0.1, NC) y la parada de emergencia ES (I0.2, NC) la
// protegen, KM1 (Q0.0) la mueve y H1 (Q0.1) avisa una falla.
//
// JWPLC_Cloud manda a JW Cloud el estado del pozo cada 10 s: el dueño lo ve
// en la app desde cualquier lugar y las alarmas le llegan como aviso al
// celular. Sin red guarda las muestras y las manda al volver.

#include <JWPLC_Cloud.h>

const char TOKEN[] = "pega-aqui-el-token-del-equipo"; // lo entrega JW Control
const char SERVIDOR[] = "ota.jw-control.com";
const uint16_t PUERTO = 443;
const bool TLS = true;

uint32_t segundosMarcha = 0;
uint32_t arranques = 0;
bool marchaAntes = false;
uint32_t ultimoSegundo = 0;
uint32_t ultimoAviso = 0;

void setup()
{
    Serial.begin(115200);
    Serial.println("Lección 63: el pozo en JW Cloud");

    JWPLC_Red.useEthernet();
    JWPLC_Cloud.setServer(SERVIDOR, PUERTO, TLS);
    JWPLC_Cloud.setProgram("Pozo v1.0");
    JWPLC_Cloud.addBool("bomba", "Bomba en marcha");
    JWPLC_Cloud.addBool("pide", "Reservorio pide agua");
    JWPLC_Cloud.addNumber("horas", "Horas de trabajo", "h", 2);
    JWPLC_Cloud.addNumber("arranques", "Arranques", "", 0);
    JWPLC_Cloud.addAlarm("F1", "Térmico de la bomba");
    JWPLC_Cloud.addAlarm("ES", "Parada de emergencia");
    JWPLC_Cloud.begin(TOKEN);
}

void loop()
{
    const bool pide = digitalRead(I0_0);
    const bool termico = !digitalRead(I0_1);
    const bool emergencia = !digitalRead(I0_2);
    const bool bomba = pide && !termico && !emergencia;

    digitalWrite(Q0_0, bomba);
    digitalWrite(Q0_1, termico || emergencia);

    if (bomba && !marchaAntes)
        arranques++;
    marchaAntes = bomba;
    if (millis() - ultimoSegundo >= 1000)
    {
        ultimoSegundo += 1000;
        if (bomba)
            segundosMarcha++;
    }

    JWPLC_Cloud.set("bomba", bomba);
    JWPLC_Cloud.set("pide", pide);
    JWPLC_Cloud.set("horas", segundosMarcha / 3600.0);
    JWPLC_Cloud.set("arranques", arranques);
    JWPLC_Cloud.alarm("F1", termico);
    JWPLC_Cloud.alarm("ES", emergencia);

    if (millis() - ultimoAviso >= 10000)
    {
        ultimoAviso = millis();
        Serial.print("JW Cloud: ");
        Serial.print(JWPLC_Cloud.statusString());
        Serial.print(", ");
        Serial.print(JWPLC_Cloud.sentCount());
        Serial.print(" envíos");
        if (JWPLC_Cloud.pending() > 0)
        {
            Serial.print(", ");
            Serial.print(JWPLC_Cloud.pending());
            Serial.print(" esperando red");
        }
        Serial.println();
    }
}
