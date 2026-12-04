// Ejercicio 11 · Paletizado con robot KUKA (solución de referencia, ver ENUNCIADO.md)
//   I0_0  S1, pulsador NA: marcha del ciclo      Q0_0  M1, motor de la cinta
//   I0_1  S2, pulsador NC: paro del ciclo        Q0_1  H1, piloto verde: robot en línea
//   I0_2  B2, fotocelda: caja en la toma         Q0_2  H2, piloto rojo: falla (parpadea)
//   R1: robot KUKA KR 60-3 con KR C4 en 192.168.250.30, KUKAVARPROXY en el puerto 7000.
//
// El robot guarda las trayectorias (programa JW_CELDA del KR C4); el JWPLC
// decide cuándo: escribe JW_PROG = 1 (tomar y paletizar) y JW_START, y lee
// JW_OCUPADO, JW_FIN y JW_FALLA.
#include "RobotKuka.h"

#define MARCHA  I0_0
#define PARO_NC I0_1
#define B_TOMA  I0_2

#define CINTA   Q0_0
#define H_LINEA Q0_1
#define H_FALLA Q0_2

IPAddress IP_ROBOT(192, 168, 250, 30);   // IP del KR C4

RobotKuka robot;

// Estado leído del robot.
bool enLinea = false, ocupado = false, fin = false;
bool tomaLibre = false;        // la pinza salió de la toma: la cinta puede avanzar
long falla = 0;

bool ciclo = false;            // S1 lo arranca, S2 lo detiene
bool pedido = false;           // se mandó JW_START y aún no llegó JW_FIN
bool marchaAntes = false;
bool cajaAntes = false;
unsigned long tSalida = 0;               // cuándo la última caja dejó la toma (B2 se apagó)
const unsigned long ESPERA_MS = 2000;    // margen antes de mover la cinta
bool marchaPendiente = false;  // S1 se atiende en la próxima lectura del robot
unsigned long ultimaLectura = 0;

void setup()
{
    Serial.begin(115200);
    robot.begin(IP_ROBOT);
    Serial.println("Reto 11: paletizado con robot KUKA");
}

// Lee el estado del robot (una vez cada 100 ms: cada lectura es un pedido por la red).
void leerRobot()
{
    bool ok = robot.conectado();
    if (ok != enLinea)
        Serial.println(ok ? "ROBOT EN LINEA" : "SIN ROBOT");
    enLinea = ok;
    if (!ok)
        return;
    ocupado = robot.leerBool("JW_OCUPADO");
    fin = robot.leerBool("JW_FIN");
    tomaLibre = robot.leerBool("JW_TOMA_LIBRE");
    long f = robot.leerEntero("JW_FALLA");
    if (f != falla && f != 0)
    {
        Serial.print("FALLA ");
        Serial.println(f);
    }
    falla = f;
}

void loop()
{
    bool marcha = digitalRead(MARCHA);
    if (marcha && !marchaAntes)
        marchaPendiente = true;
    marchaAntes = marcha;
    if (!digitalRead(PARO_NC))
        ciclo = false;
    bool cajaEnToma = digitalRead(B_TOMA);
    if (!cajaEnToma && cajaAntes)
        tSalida = millis();   // el robot se llevó la caja
    cajaAntes = cajaEnToma;

    if (millis() - ultimaLectura >= 100)
    {
        ultimaLectura = millis();
        leerRobot();
        if (enLinea)
        {
            if (marchaPendiente)
            {
                marchaPendiente = false;
                if (falla)
                {
                    // Acusa la falla. El programa que la dio no terminó: se
                    // vuelve a pedir cuando haga falta.
                    robot.escribirBool("JW_ACUSAR", true);
                    falla = 0;
                    pedido = false;
                }
                ciclo = true;
            }
            // Fin de un programa: se baja JW_FIN (el PLC lo lee una sola vez).
            if (pedido && fin && !ocupado)
            {
                pedido = false;
                robot.escribirBool("JW_FIN", false);
            }
            // Caja en la toma y robot libre: una sola orden por caja.
            if (ciclo && !falla && !pedido && cajaEnToma && !ocupado)
            {
                robot.escribir("JW_PROG", 1);
                robot.escribirBool("JW_START", true);
                pedido = true;
                Serial.println("ROBOT PROG 1");
            }
        }
    }
    if (!enLinea)
        ciclo = false;

    bool parpadeo = (millis() / 400) % 2;
    // La cinta no se mueve mientras la pinza está en la toma: empujaría la
    // caja siguiente contra la que el robot está levantando. Por seguridad,
    // además espera 2 s desde que la caja dejó la toma.
    bool espera = millis() - tSalida < ESPERA_MS && tSalida != 0;
    digitalWrite(CINTA, ciclo && enLinea && !falla && !cajaEnToma && tomaLibre && !espera);
    digitalWrite(H_LINEA, enLinea && !falla);
    digitalWrite(H_FALLA, (falla != 0 || !enLinea) && parpadeo);
}
