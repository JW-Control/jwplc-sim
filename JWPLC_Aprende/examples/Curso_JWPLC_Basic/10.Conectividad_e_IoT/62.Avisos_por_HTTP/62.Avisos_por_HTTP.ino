// Curso JWPLC Basic · Lección 62 · Avisos por HTTP: el térmico avisa solo
// La guía de la lección (qué vas a aprender, qué conectar, cómo probarlo y
// qué practicar) está en el README.md del ejemplo; en JWPLC Sim se ve a la
// izquierda del código.

// La máquina: la bomba de pozo con su relé térmico F1 (contacto NC en I0.1).
// Si el térmico dispara, la bomba para y el JWPLC manda un aviso por HTTP
// POST a un webhook (Node-RED, n8n, Make o un servidor propio), que lo pasa
// a WhatsApp, correo o a una planilla. Avisa también cuando se normaliza.
//
// JWPLC_HTTP manda la petición desde una tarea aparte: el loop no espera y
// done() avisa cuando llegó la respuesta. Si falla, se reintenta a los 10 s.

#include <JWPLC_HTTP.h>

const char WEBHOOK[] = "http://192.168.250.1:1880/alarma";

bool fallaAntes = false;
bool avisoPendiente = false;
uint32_t ultimoIntento = 0;

void setup()
{
    Serial.begin(115200);
    Serial.println("Lección 62: avisos del pozo por HTTP");
    JWPLC_Red.useEthernet();
}

void loop()
{
    const bool falla = !digitalRead(I0_1); // NC: abierto = térmico disparado
    digitalWrite(Q0_0, digitalRead(I0_0) && !falla);

    if (falla != fallaAntes)
    {
        fallaAntes = falla;
        avisoPendiente = true;
        ultimoIntento = 0;
        Serial.println(falla ? "FALLA: térmico disparado" : "Térmico normal");
    }

    if (avisoPendiente && !JWPLC_HTTP.busy() && (ultimoIntento == 0 || millis() - ultimoIntento >= 10000))
    {
        ultimoIntento = millis();
        String json = "{\"equipo\":\"pozo1\",\"falla\":";
        json += falla ? "true" : "false";
        json += ",\"texto\":\"";
        json += falla ? "Térmico de la bomba disparado" : "Térmico normal";
        json += "\"}";
        JWPLC_HTTP.post(WEBHOOK, json);
    }

    if (JWPLC_HTTP.done())
    {
        if (JWPLC_HTTP.ok())
        {
            avisoPendiente = false;
            Serial.print("Aviso enviado: HTTP ");
            Serial.println(JWPLC_HTTP.code());
        }
        else
        {
            Serial.print("No se pudo avisar (");
            Serial.print(JWPLC_HTTP.errorString());
            Serial.println("), reintento en 10 s");
        }
    }
}
