// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Arquitectura 06: tablero de bomba con pantalla táctil DWIN.
//
// El JWPLC Basic manda la bomba (contactor KM1) por tiempo y la pantalla DWIN
// (Modbus RTU, esclavo 1, 115200 8N1 por el RS-485) muestra el estado y
// permite operarla y ajustar el tiempo de marcha.
//
//   I0_0 S1 marcha (NA)   I0_1 S0 paro (NC: 1 = sin pulsar)   I0_2 KM1 13-14
//   Q0_0 bobina de KM1    Q0_1 H1 piloto de marcha             Q0_2 H2 piloto de falla
//
// Pantalla (pantalla/tablero-dwin.jwdwin.json):
//   Página 0x10 Operación: tiempo 0x1000, avance 0x1001, arranques 0x1002,
//     piloto 0x1010 (0 parada, 1 marcha, 2 falla), estado 0x1080 (texto),
//     teclas MARCHA 0x1031, PARO 0x1032, AJUSTES 0x1033.
//   Página 0x11 Ajustes: tiempo de marcha 0x1100 (5 a 600 s), VOLVER 0x1131.
// Con la bomba en marcha, MARCHA y AJUSTES quedan desactivadas en la pantalla.
// Si KM1 no confirma (13-14) en 300 ms: falla, hasta pulsar PARO.

#include <Arduino.h>
#include <JW_DWIN.h>
#include <JW_DWIN_ModbusRTU.h>

JW_RS485 rs485(Serial2, JWPLC_RS485_RX_PIN, JWPLC_RS485_TX_PIN);
JW_ModbusRTU modbus(rs485);
JW_DWIN_ModbusRTU transport(modbus, 1, 115200, SERIAL_8N1);
JW_DWIN dwin(transport);

const uint16_t PAG_OPERACION = 0x10;
const uint16_t PAG_AJUSTES = 0x11;

DWIN_Value tiempoV = {0x10, 0x00, 0, 0, 0};
DWIN_Value avanceV = {0x10, 0x01, 0, 0, 0};
DWIN_Value arranquesV = {0x10, 0x02, 0, 0, 0};
DWIN_Value pilotoV = {0x10, 0x10, 0, 0, 0};
DWIN_String estadoT = {0x10, 0x80, "", 12};
DWIN_Value consigna = {0x11, 0x00, 1, 0, 0};

DWIN_Key kMarcha = {0x10, 0x31, 1, 5};
DWIN_Key kParo = {0x10, 0x32, 2, 5};
DWIN_Key kAjustes = {0x10, 0x33, 3, 5};
DWIN_Key kVolver = {0x11, 0x31, 4, 5};
DWIN_Key *const teclas[] = {&kMarcha, &kParo, &kAjustes, &kVolver};

enum Estado : uint8_t { PARADA = 0, MARCHA = 1, FALLA = 2 };
Estado estado = PARADA;
uint32_t inicio = 0;
uint16_t tiempoMarcha = 30; // s
uint16_t arranques = 0;
uint16_t pagina = PAG_OPERACION;
bool antMarcha = false;

static void log(const char *msg)
{
    Serial.printf("%lu ms %s\n", (unsigned long)millis(), msg);
}

static void arrancar(const char *por)
{
    if (estado != PARADA)
        return;
    estado = MARCHA;
    inicio = millis();
    arranques++;
    Serial.printf("%lu ms marcha (%s), arranque %u\n", (unsigned long)millis(), por, arranques);
}

static void parar(const char *por)
{
    if (estado == PARADA)
        return;
    estado = PARADA;
    Serial.printf("%lu ms paro (%s)\n", (unsigned long)millis(), por);
}

static void irA(uint16_t p)
{
    pagina = p;
    dwin.setPage(p);
}

// Lee teclas y consigna, y escribe lo que muestra la pantalla.
static void pantalla()
{
    // Tras recuperar la pantalla (se apagó o se cortó el cable), volver a la página.
    if (dwin.reconnected())
        irA(pagina);
    static bool enLinea = false;
    if (dwin.isOnline() != enLinea)
    {
        enLinea = dwin.isOnline();
        log(enLinea ? "pantalla en linea" : "pantalla sin enlace");
    }

    dwin.checkKeys(teclas, 4);
    if (kMarcha.Enable)
    {
        kMarcha.Enable = 0;
        arrancar("pantalla");
    }
    if (kParo.Enable)
    {
        kParo.Enable = 0;
        parar("pantalla");
    }
    if (kAjustes.Enable)
    {
        kAjustes.Enable = 0;
        if (estado == PARADA)
            irA(PAG_AJUSTES);
    }
    if (kVolver.Enable)
    {
        kVolver.Enable = 0;
        irA(PAG_OPERACION);
    }

    // Tiempo de marcha: lo cambia el operador en la página de ajustes.
    if (dwin.readValue(consigna))
    {
        tiempoMarcha = constrain(consigna.val, 5, 600);
        Serial.printf("%lu ms tiempo de marcha %u s\n", (unsigned long)millis(), tiempoMarcha);
    }

    // Con la bomba en marcha no se arranca de nuevo ni se cambian ajustes.
    dwin.enableTouch(kMarcha, estado == PARADA);
    dwin.enableTouch(kAjustes, estado == PARADA);

    const uint32_t pasado = estado == MARCHA ? (millis() - inicio) / 1000 : 0;
    const uint16_t restante = estado == MARCHA ? tiempoMarcha - min<uint32_t>(pasado, tiempoMarcha) : tiempoMarcha;
    dwin.sendValue(tiempoV, restante);
    dwin.sendValue(avanceV, estado == MARCHA ? (uint16_t)(pasado * 100 / tiempoMarcha) : 0);
    dwin.sendValue(arranquesV, arranques);
    dwin.sendValue(pilotoV, estado);
    dwin.sendText(estadoT, estado == MARCHA ? "EN MARCHA" : estado == FALLA ? "FALLA KM1" : "PARADA");
}

void setup()
{
    Serial.begin(115200);
    for (uint8_t i = 0; i < I0_COUNT; i++) pinMode(I0_X[i], INPUT);
    for (uint8_t i = 0; i < Q0_COUNT; i++) pinMode(Q0_X[i], OUTPUT);

    rs485.setAutoDirection();
    dwin.setDebug(Serial, DWIN_DBG_ERR);
    if (!dwin.begin())
        Serial.println(dwin.lastErrorString());
    irA(PAG_OPERACION);
    log("listo");
}

void loop()
{
    const bool pMarcha = digitalRead(I0_0);
    const bool pParo = !digitalRead(I0_1);
    const bool km1 = digitalRead(I0_2);

    if (pParo)
        parar("S0");
    else if (pMarcha && !antMarcha)
        arrancar("S1");
    antMarcha = pMarcha;

    if (estado == MARCHA && !km1 && millis() - inicio > 300)
    {
        estado = FALLA;
        log("FALLA KM1 sin confirmacion");
    }
    if (estado == MARCHA && millis() - inicio >= (uint32_t)tiempoMarcha * 1000)
        parar("fin de tiempo");

    // La pantalla cada 100 ms: el resto del tiempo el lazo atiende las entradas.
    static uint32_t tPantalla = 0;
    if (millis() - tPantalla >= 100)
    {
        tPantalla = millis();
        pantalla();
    }

    digitalWrite(Q0_0, estado == MARCHA);
    digitalWrite(Q0_1, estado == MARCHA);
    digitalWrite(Q0_2, estado == FALLA);
    delay(1);
}
