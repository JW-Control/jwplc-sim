// Curso JWPLC Basic · Lección 61 · MQTT: la bomba en el sistema de la planta
// La guía de la lección (qué vas a aprender, qué conectar, cómo probarlo y
// qué practicar) está en el README.md del ejemplo; en JWPLC Sim se ve a la
// izquierda del código.

// La máquina: la bomba de pozo. El selector S1 (I0.0) la arranca en local y
// la sala de control también puede mandarla por MQTT: «ON» u «OFF» al tema
// pozo1/bomba/orden. El JWPLC publica si está en marcha (pozo1/bomba/marcha)
// y cada 10 s sus horas de trabajo (pozo1/bomba/horas).
//
// JWPLC_MQTT habla con un broker (Mosquitto, Node-RED, EMQX…): conecta y
// envía desde una tarea aparte y reconecta solo; el loop nunca espera.

#include <JWPLC_MQTT.h>

const char BROKER[] = "192.168.250.1"; // IP de la PC o del servidor con el broker

bool ordenRemota = false;
bool marchaAntes = false;
uint32_t segundosMarcha = 0;
uint32_t ultimoSegundo = 0;
uint32_t ultimoEnvio = 0;
uint8_t estadoAntes = 255;

void setup()
{
    Serial.begin(115200);
    Serial.println("Lección 61: la bomba por MQTT");

    JWPLC_Red.useEthernet();
    JWPLC_MQTT.setServer(BROKER, 1883);
    JWPLC_MQTT.setWill("pozo1/estado"); // «offline» si el equipo se cae sin avisar
    JWPLC_MQTT.subscribe("pozo1/bomba/orden");
    JWPLC_MQTT.begin();
}

void loop()
{
    // Órdenes de la sala de control.
    while (JWPLC_MQTT.received())
    {
        if (JWPLC_MQTT.topic() == "pozo1/bomba/orden")
        {
            if (JWPLC_MQTT.message() == "ON")
                ordenRemota = true;
            if (JWPLC_MQTT.message() == "OFF")
                ordenRemota = false;
            Serial.print("Orden remota: ");
            Serial.println(JWPLC_MQTT.message());
        }
    }

    const bool marcha = ordenRemota || digitalRead(I0_0);
    digitalWrite(Q0_0, marcha);

    // El estado se publica solo cuando cambia, retenido.
    if (marcha != marchaAntes)
    {
        marchaAntes = marcha;
        JWPLC_MQTT.publish("pozo1/bomba/marcha", marcha, true);
        Serial.println(marcha ? "Bomba en marcha" : "Bomba parada");
    }

    if (millis() - ultimoSegundo >= 1000)
    {
        ultimoSegundo += 1000;
        if (marcha)
            segundosMarcha++;
    }
    if (millis() - ultimoEnvio >= 10000)
    {
        ultimoEnvio = millis();
        JWPLC_MQTT.publish("pozo1/bomba/horas", segundosMarcha / 3600.0);
    }

    if (JWPLC_MQTT.status() != estadoAntes)
    {
        estadoAntes = JWPLC_MQTT.status();
        Serial.print("MQTT: ");
        Serial.println(JWPLC_MQTT.statusString());
    }
}
