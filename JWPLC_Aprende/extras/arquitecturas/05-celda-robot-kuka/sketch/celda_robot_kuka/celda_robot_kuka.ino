// Celda de paletizado con robot KUKA KR 60-3 · JWPLC Basic
//
// El JWPLC Basic dirige la celda y el robot hace las trayectorias: el KR C4
// guarda los programas (JW_CELDA, archivos en docs/robot/KRL) y el JWPLC le
// dice qué hacer por Ethernet (KUKAVARPROXY, TCP 7000; ver RobotKuka.h).
//
//   I0_0 S1 marcha del ciclo (NA)        Q0_0 M1 motor de la cinta
//   I0_1 S2 paro del ciclo (NC)          Q0_1 H1 robot en línea (verde)
//   I0_2 SA1 modo: 0 = programas,        Q0_2 H2 falla (rojo, parpadea)
//            1 = punto a punto           Q0_3 Y1 empujador del cargador
//   I0_3 B1 fotocelda caja en la entrada
//   I0_4 B2 fotocelda caja en la toma (contra el tope)
//   I0_5 B3 (1S1) empujador adentro
//   I0_6 B4 (1S2) empujador afuera
//
// Modo programas (SA1 en 0): con el ciclo en marcha, el empujador Y1 saca
// la caja de abajo del cargador a la cinta (solo con el vástago adentro, la
// entrada libre y menos de 3 cajas en la cinta) y vuelve al ver B4. La cinta
// lleva las cajas hasta el tope y se detiene cuando B2 ve una en la toma.
// Tampoco se mueve mientras la pinza está en la toma (JW_TOMA_LIBRE en
// FALSE): la caja siguiente chocaría con la que el robot está levantando.
// Por seguridad, además espera 2 s desde que la caja dejó la toma.
// Entonces el JWPLC escribe JW_PROG = 1 (tomar y paletizar) y JW_START; el
// robot responde JW_OCUPADO y al terminar JW_FIN. Con el pallet lleno el
// robot da JW_FALLA = 2: se cambia el pallet (en el robot) y S1 acusa y sigue.
//
// Modo punto a punto (SA1 en 1): el JWPLC decide a dónde va el robot.
// Teclas del frente: ▲▼ suben y bajan 100 mm, ◀▶ mueven en Y 100 mm, OK
// abre/cierra la pinza, ESC vuelve a reposo. S1 hace un recorrido de demo
// por cuatro puntos (un cuadrado de 600 mm sobre la mesa).
//
// El robot real debe tener KUKAVARPROXY corriendo y las variables JW_* en
// $config.dat (docs/robot/KRL/LEEME.md).

#include "RobotKuka.h"

#define MARCHA    I0_0
#define PARO_NC   I0_1
#define MODO_PAP  I0_2
#define B_ENTRADA I0_3
#define B_TOMA    I0_4
#define B_ADENTRO I0_5
#define B_AFUERA  I0_6

#define CINTA     Q0_0
#define H_LINEA   Q0_1
#define H_FALLA   Q0_2
#define EMPUJADOR Q0_3

IPAddress IP_ROBOT(192, 168, 250, 30);   // IP del KR C4 (KLI)

RobotKuka robot;

// Estado leído del robot.
bool enLinea = false, ocupado = false, fin = false, enPos = false;
bool tomaLibre = false;   // la pinza salió de la toma: la cinta puede avanzar
long falla = 0, enPallet = 0;

// Modo programas.
bool ciclo = false;
bool pedido = false;   // se mandó JW_START y aún no terminó
bool cajaEnToma = false;  // B2
unsigned long tSalida = 0;          // cuándo la última caja dejó la toma (B2 se apagó)
const unsigned long ESPERA_MS = 2000;  // margen antes de mover la cinta
bool empujando = false;   // Y1 afuera (hasta que B4 lo confirma)
int enCinta = 0;          // cajas entre el cargador y la toma
const int MAX_EN_CINTA = 3;

// Modo punto a punto.
float x = 1200, y = 0, z = 900;
bool pinzaCerrada = false;
int demo = -1;         // paso del recorrido de demo (-1 = sin demo)
const float CUADRADO[4][2] = {{1500, -300}, {1500, 300}, {900, 300}, {900, -300}};

bool antes[2];
bool flanco(int i, bool ahora)
{
    bool f = ahora && !antes[i];
    antes[i] = ahora;
    return f;
}

unsigned long ultimaLectura = 0;
bool marchaPendiente = false;
int tecla = -1;         // última tecla del frente (se atiende en la próxima lectura)

void setup()
{
    Serial.begin(115200);
    // En el Sim la red virtual da IP por DHCP (192.168.250.10). En la celda
    // real (red aislada con la KLI del KR C4) va IP fija en su subred, p. ej.:
    // JWPLC_Ethernet.setStaticIP(IPAddress(172, 31, 1, 50), IPAddress(172, 31, 1, 1),
    //                            IPAddress(172, 31, 1, 1), IPAddress(255, 255, 0, 0));
    robot.begin(IP_ROBOT);
    digitalWrite(CINTA, LOW);
    digitalWrite(H_LINEA, LOW);
    digitalWrite(H_FALLA, LOW);
    digitalWrite(EMPUJADOR, LOW);
    Serial.println("Celda KUKA KR 60-3: JWPLC por Ethernet (KUKAVARPROXY 7000)");
}

void leerRobot()
{
    bool ok = robot.conectado();
    if (ok != enLinea)
        Serial.println(ok ? "Robot en línea" : "Sin conexión con el robot");
    enLinea = ok;
    if (!ok)
        return;
    ocupado = robot.leerBool("JW_OCUPADO");
    fin = robot.leerBool("JW_FIN");
    enPos = robot.leerBool("JW_EN_POS");
    tomaLibre = robot.leerBool("JW_TOMA_LIBRE");
    long f = robot.leerEntero("JW_FALLA");
    if (f != falla && f != 0)
    {
        Serial.print("Falla del robot: ");
        Serial.println(f);
    }
    falla = f;
    long p = robot.leerEntero("JW_PALLET");
    if (p != enPallet)
    {
        Serial.print("Cajas en el pallet: ");
        Serial.println(p);
    }
    enPallet = p;
}

void modoProgramas(bool marcha, bool paro)
{
    if (paro)
        ciclo = false;
    if (marcha)
    {
        if (falla)
            robot.escribirBool("JW_ACUSAR", true);   // acusa y sigue
        ciclo = true;
    }
    if (!ciclo || falla)
        return;
    // Fin de un programa: se baja JW_FIN (lo leerá el PLC una sola vez).
    if (pedido && fin && !ocupado)
    {
        pedido = false;
        robot.escribirBool("JW_FIN", false);
    }
    if (!pedido && cajaEnToma && !ocupado)
    {
        robot.escribir("JW_PROG", 1);
        robot.escribirBool("JW_START", true);
        pedido = true;
        Serial.println("Robot: programa 1 (tomar y paletizar)");
    }
}

void modoPuntoAPunto(bool marcha)
{
    ciclo = false;
    if (ocupado)
        return;
    bool mover = false;
    int t = tecla;
    tecla = -1;
    if (t == BTN_UP) { z += 100; mover = true; }
    if (t == BTN_DOWN) { z -= 100; mover = true; }
    if (t == BTN_LEFT) { y += 100; mover = true; }
    if (t == BTN_RIGHT) { y -= 100; mover = true; }
    if (t == BTN_OK)
    {
        pinzaCerrada = !pinzaCerrada;
        robot.pinza(pinzaCerrada);
    }
    if (t == BTN_ESC)
    {
        demo = -1;
        robot.escribir("JW_PROG", 3);
        robot.escribirBool("JW_START", true);
        x = 1200; y = 0; z = 900;
        return;
    }
    if (marcha)
        demo = 0;
    if (demo >= 0 && enPos)
    {
        x = CUADRADO[demo][0];
        y = CUADRADO[demo][1];
        z = 700;
        mover = true;
        demo = demo < 3 ? demo + 1 : -1;
    }
    if (mover)
    {
        Serial.print("Mover a X ");
        Serial.print(x, 0);
        Serial.print(" Y ");
        Serial.print(y, 0);
        Serial.print(" Z ");
        Serial.println(z, 0);
        robot.moverA(x, y, z);
        enPos = false;
    }
}

void loop()
{
    if (flanco(0, digitalRead(MARCHA)))
        marchaPendiente = true;   // se atiende en la próxima lectura del robot
    const int TECLAS[] = {BTN_UP, BTN_DOWN, BTN_LEFT, BTN_RIGHT, BTN_OK, BTN_ESC};
    for (int k : TECLAS)
        if (JWPLC_Buttons.pressed(k))
            tecla = k;
    bool paro = !digitalRead(PARO_NC);
    bool puntoAPunto = digitalRead(MODO_PAP);
    cajaEnToma = digitalRead(B_TOMA);
    // El robot levantó la caja de la toma: una menos en la cinta.
    if (flanco(1, !cajaEnToma))
    {
        tSalida = millis();
        if (enCinta > 0)
            enCinta--;
    }

    if (millis() - ultimaLectura >= 100)
    {
        ultimaLectura = millis();
        leerRobot();
        if (enLinea)
        {
            if (puntoAPunto)
                modoPuntoAPunto(marchaPendiente);
            else
                modoProgramas(marchaPendiente, paro);
            if (!(puntoAPunto && ocupado))
                marchaPendiente = false;   // con el robot ocupado, espera
        }
    }
    if (!enLinea)
        ciclo = false;

    // Cargador: una caja por empuje, con el vástago adentro y la entrada libre.
    bool cintaEnMarcha = ciclo && !cajaEnToma && !falla && tomaLibre &&
                         millis() - tSalida >= ESPERA_MS;
    if (!empujando && cintaEnMarcha && enCinta < MAX_EN_CINTA &&
        digitalRead(B_ADENTRO) && !digitalRead(B_ENTRADA))
        empujando = true;
    if (empujando && digitalRead(B_AFUERA))
    {
        empujando = false;   // B4: la caja ya está en la cinta, vuelve
        enCinta++;
        Serial.print("Caja a la cinta (en la cinta: ");
        Serial.print(enCinta);
        Serial.println(")");
    }
    if (!ciclo && !digitalRead(B_AFUERA))
        empujando = false;

    // Escritura única por ciclo.
    bool parpadeo = (millis() / 400) % 2;
    digitalWrite(CINTA, cintaEnMarcha);
    digitalWrite(EMPUJADOR, empujando);
    digitalWrite(H_LINEA, enLinea && !falla);
    digitalWrite(H_FALLA, (falla != 0 || !enLinea) && parpadeo);
}
