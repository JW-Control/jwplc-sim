// Curso JWPLC Basic · Lección 60 · Un nombre en la red: pozo1.local
// La guía de la lección (qué vas a aprender, qué conectar, cómo probarlo y
// qué practicar) está en el README.md del ejemplo; en JWPLC Sim se ve a la
// izquierda del código.

// La máquina: la bomba de pozo (S1 en I0.0, KM1 en Q0.0) con su panel web de
// la lección 49. El router le da una IP que puede cambiar; con JWPLC_MDNS el
// equipo se llama «pozo1» y el panel se abre siempre con http://pozo1.local.

#include <JWPLC_MDNS.h>
#include <JWPLC_Web.h>

const char NOMBRE[] = "pozo1"; // un nombre distinto por equipo en la misma red

bool bomba = false;
long arranques = 0;

bool bombaAntes = false;
bool avisado = false;

void setup()
{
    Serial.begin(115200);
    Serial.println("Lección 60: el pozo con nombre");

    JWPLC_Red.useEthernet();
    JWPLC_Web.begin("Pozo 1");
    JWPLC_Web.publish("bomba", bomba).label("Bomba en marcha");
    JWPLC_Web.publish("arranques", arranques).label("Arranques");
    JWPLC_MDNS.begin(NOMBRE);
}

void loop()
{
    bomba = digitalRead(I0_0);
    digitalWrite(Q0_0, bomba);
    if (bomba && !bombaAntes)
        arranques++;
    bombaAntes = bomba;

    if (!avisado && JWPLC_Web.url().length() > 0)
    {
        avisado = true;
        Serial.print("Panel web: http://");
        Serial.println(JWPLC_MDNS.hostname());
        Serial.print("(también por IP: ");
        Serial.print(JWPLC_Web.url());
        Serial.println(")");
    }
}
