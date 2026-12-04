// Módulo de presión constante · JWPLC Basic (en lugar del LOGO! 8)
//
// Dos bombas con variador de frecuencia (VF1, VF2), cada una con su contactor
// de línea (KM1, KM2), mantienen la red a la consigna. El JWPLC es maestro
// Modbus RTU (RS-485, 9600 8N1):
//   VF1 (dirección 1) y VF2 (dirección 2): 2000H orden, 2001H frecuencia × 100,
//                                          2100H-2103H falla, estado, F y H;
//                                          0200H (Pr.02.00) fuente de la frecuencia
//   PT1 (dirección 3): transmisor de presión, registro 0 = bar × 100
// E/S:
//   I0_0 SA1 en M (manual)        Q0_0 K1 → KM1 (contactor de línea de VF1)
//   I0_1 SA1 en A (automático)    Q0_1 K2 → KM2 (contactor de línea de VF2)
//   I0_2 SB1 marcha (NA)          Q0_2 H1 ámbar: automático
//   I0_3 SB2 paro (NC)            Q0_3 H2 verde: B1 en marcha
//   I0_4 VF1 RA-RC (falla)        Q0_4 H3 rojo: falla de B1
//   I0_5 VF2 RA-RC (falla)        Q0_5 H4 verde: B2 en marcha
//   I0_6 KM1 13-14 (cerrado)      Q0_6 H5 rojo: falla de B2
//   I0_7 KM2 13-14 (cerrado)      Q0_7 H6 rojo: alarma de presión (parpadea)
//
// Selector M-0-A:
//   0  contactores abiertos (variadores sin tensión); repone las fallas.
//   M  manual: VF1 toma la frecuencia del potenciómetro (AVI, Pr.02.00 = 1)
//      y el JWPLC se la pasa a VF2 por RS-485 (lee 2102H de VF1). MARCHA
//      arranca las dos bombas y PARO las detiene.
//   A  automático: frecuencia por RS-485 (Pr.02.00 = 3). PI de presión sobre
//      la bomba líder; la otra entra de apoyo si la líder va a fondo y falta
//      presión. Con poco consumo refuerza y se duerme; al dormirse alterna la
//      líder. PARO detiene el automático y MARCHA lo vuelve a habilitar.
// Fallas: relé de falla del variador (RA-RC), falla leída por RS-485, variador
// sin respuesta o contactor que no cierra: esa bomba se bloquea (piloto rojo)
// y trabaja la otra. Se repone pasando el selector por 0.

static const float CONSIGNA = 4.0;      // bar
static const float DESPERTAR = 0.5;     // bar bajo la consigna
static const float F_MIN = 25.0;        // Hz
static const float F_DORMIR = 45.6;     // Hz (60 × √(4,0 / 7,0) con caudal 0)
static const float REFUERZO = 0.3;      // bar sobre la consigna antes de dormir
static const float F_MAX = 60.0;        // Hz
static const float KP = 10.0;           // Hz por bar
static const float KI = 6.0;            // Hz por bar·s
static const float P_BAJA = 2.0;        // bar: alarma de baja presión en automático
static const uint32_t CICLO_MS = 200;
static const uint32_t ARRANQUE_VF_MS = 1500;  // el variador responde tras energizarse

enum Modo : uint8_t { CERO, MANUAL, AUTO };
enum Paso : uint8_t { LEER_PT, LEER_VF1, LEER_VF2, ESCRIBIR_VF1, ESCRIBIR_VF2, N_PASOS };

struct Bomba
{
    uint8_t dir;
    bool orden = false;      // el PLC la quiere en marcha
    float hz = 0;            // frecuencia pedida (automático)
    uint16_t falla = 0;      // 2100H
    uint16_t estado = 0;     // 2101H
    float hzRef = 0;         // 2102H
    float hzSalida = 0;      // 2103H
    uint8_t sinRespuesta = 0;
    uint32_t sinConfirmarMs = 0;
    uint32_t energizadoMs = 0;  // tiempo con el contactor cerrado
    uint32_t sinKmMs = 0;       // contactor pedido que no cierra
    uint8_t fuente = 0xFF;      // Pr.02.00 que ya se escribió (0xFF: no se sabe)
    bool bloqueada = false;
    char motivo = 0;            // F falla, R relé de falla, C comunicación, M no marcha, K contactor
};

static Bomba bombas[2] = {{1}, {2}};
static Modo modo = CERO;
static bool habilitado = true;  // automático: PARO lo deshabilita, MARCHA lo habilita
static bool marchaManual = false;
static uint8_t lider = 0;
static bool apoyo = false;
static bool dormido = true;
static bool reforzando = false;
static float presion = 0;
static bool presionOk = false;
static uint8_t ptSinRespuesta = 0;
static float integral = 0, salidaPi = 0;
static uint32_t dormirMs = 0, apoyoOnMs = 0, apoyoOffMs = 0, refuerzoMs = 0;
static uint16_t regs[4];
static uint16_t orden[2];
static uint8_t paso = LEER_PT;
static uint8_t escribiendoFuente = 0xFF;  // bomba cuya Pr.02.00 se está escribiendo
static uint32_t ultimoCiclo = 0, ultimoLog = 0;
static bool marchaAnt = false;
static char codigo[4] = "";

static void alarma(const char *c)
{
    if (strcmp(codigo, c) == 0) return;
    strncpy(codigo, c, 3);
    codigo[3] = 0;
    JWPLC_Display.setErrCode(codigo);
    if (c[0]) Serial.printf("ALARMA %s\n", c);
}

static bool enMarcha(const Bomba &b) { return (b.estado & 0b11) == 0b11; }
static bool listo(const Bomba &b) { return b.energizadoMs >= ARRANQUE_VF_MS; }
// Fuente de la frecuencia (Pr.02.00): 1 AVI (potenciómetro, solo VF1 en manual), 3 RS-485.
static uint8_t fuenteDeseada(const Bomba &b) { return modo == MANUAL && b.dir == 1 ? 1 : 3; }

static void pedirModbus()
{
    if (JWPLC_ModbusRTU.masterBusy() || JWPLC_ModbusRTU.masterDone()) return;
    escribiendoFuente = 0xFF;
    if (paso == LEER_PT)
    {
        JWPLC_ModbusRTU.requestReadInputRegisters(3, 0, 1, regs, 150);
        return;
    }
    Bomba &b = bombas[(paso - LEER_VF1) % 2];
    if (!listo(b))
    {
        // Sin tensión no responde: se salta.
        paso = (Paso)((paso + 1) % N_PASOS);
        return;
    }
    if (paso == LEER_VF1 || paso == LEER_VF2)
    {
        JWPLC_ModbusRTU.requestReadHoldingRegisters(b.dir, 0x2100, 4, regs, 150);
    }
    else if (b.fuente != fuenteDeseada(b))
    {
        // Primero la fuente de la frecuencia (potenciómetro o RS-485).
        escribiendoFuente = paso - ESCRIBIR_VF1;
        JWPLC_ModbusRTU.requestWriteSingleRegister(b.dir, 0x0200, fuenteDeseada(b), 150);
    }
    else
    {
        orden[0] = b.orden ? 0x12 : 0x01;  // marcha adelante / parada
        orden[1] = (uint16_t)(b.hz * 100);
        JWPLC_ModbusRTU.requestWriteMultipleRegisters(b.dir, 0x2000, fuenteDeseada(b) == 1 ? 1 : 2, orden, 150);
    }
}

static void recibirModbus()
{
    if (!JWPLC_ModbusRTU.masterDone()) return;
    const bool ok = JWPLC_ModbusRTU.masterSucceeded();
    if (paso == LEER_PT)
    {
        if (ok && regs[0] != 32767)
        {
            presion = regs[0] / 100.0f;
            presionOk = true;
            ptSinRespuesta = 0;
        }
        else if (!ok && ++ptSinRespuesta < 3)
        {
            // un error suelto se tolera
        }
        else presionOk = false;
    }
    else
    {
        Bomba &b = bombas[(paso - LEER_VF1) % 2];
        if (ok)
        {
            b.sinRespuesta = 0;
            if (paso == LEER_VF1 || paso == LEER_VF2)
            {
                b.falla = regs[0];
                b.estado = regs[1];
                b.hzRef = regs[2] / 100.0f;
                b.hzSalida = regs[3] / 100.0f;
            }
            else if (escribiendoFuente != 0xFF)
            {
                b.fuente = fuenteDeseada(b);
                Serial.printf("VF%u: frecuencia por %s\n", b.dir, b.fuente == 1 ? "potenciómetro (AVI)" : "RS-485");
            }
        }
        else if (b.sinRespuesta < 255) b.sinRespuesta++;
    }
    JWPLC_ModbusRTU.clearMasterResult();
    // Tras escribir la fuente se repite el paso para mandar la orden.
    if (escribiendoFuente == 0xFF || !ok) paso = (Paso)((paso + 1) % N_PASOS);
    escribiendoFuente = 0xFF;
}

static void cambiarLider(const char *motivo)
{
    lider ^= 1;
    Serial.printf("Bomba líder: B%u (%s)\n", lider + 1, motivo);
}

static void bloquear(uint8_t i, char motivo)
{
    Bomba &b = bombas[i];
    if (b.bloqueada) return;
    b.bloqueada = true;
    b.motivo = motivo;
    char c[4] = {'E', (char)('1' + i), motivo, 0};
    alarma(c);
    if (i == lider) cambiarLider("falla de la líder");
}

static void vigilar(const bool releFalla[2], const bool kmCerrado[2], bool pideKm)
{
    for (uint8_t i = 0; i < 2; i++)
    {
        Bomba &b = bombas[i];
        b.energizadoMs = kmCerrado[i] ? b.energizadoMs + CICLO_MS : 0;
        if (!kmCerrado[i])
        {
            b.fuente = 0xFF;  // al volver la tensión se escribe de nuevo
            b.estado = 0;
            b.hzSalida = 0;
            b.sinRespuesta = 0;
        }
        b.sinKmMs = pideKm && !b.bloqueada && !kmCerrado[i] ? b.sinKmMs + CICLO_MS : 0;
        b.sinConfirmarMs = b.orden && listo(b) && !enMarcha(b) ? b.sinConfirmarMs + CICLO_MS : 0;

        if (releFalla[i]) bloquear(i, 'R');
        else if (listo(b) && b.falla != 0) bloquear(i, 'F');
        else if (listo(b) && b.sinRespuesta >= 5) bloquear(i, 'C');
        else if (b.sinConfirmarMs > 3000) bloquear(i, 'M');
        else if (b.sinKmMs > 1000) bloquear(i, 'K');
    }
}

static void automatico(float dt)
{
    Bomba &L = bombas[lider];
    Bomba &A = bombas[lider ^ 1];
    if (L.bloqueada && !A.bloqueada) cambiarLider("la líder está bloqueada");
    Bomba &L1 = bombas[lider];
    Bomba &A1 = bombas[lider ^ 1];

    if (!habilitado || !presionOk || L1.bloqueada || !listo(L1))
    {
        dormido = true;
        apoyo = reforzando = false;
        integral = 0;
    }
    else if (dormido)
    {
        if (presion < CONSIGNA - DESPERTAR)
        {
            dormido = false;
            integral = F_MIN + 10;
            Serial.printf("Despierta con %.2f bar\n", presion);
        }
    }
    else
    {
        const float e = (reforzando ? CONSIGNA + REFUERZO : CONSIGNA) - presion;
        integral += KI * e * dt;
        integral = constrain(integral, F_MIN, F_MAX);
        salidaPi = constrain(KP * e + integral, F_MIN, F_MAX);

        // Bomba de apoyo: entra si la líder va a fondo y falta presión.
        if (!apoyo && !A1.bloqueada && salidaPi >= F_MAX - 0.5 && e > 0.3)
        {
            if ((apoyoOnMs += CICLO_MS) > 5000)
            {
                apoyo = true;
                apoyoOnMs = 0;
                Serial.println("Entra la bomba de apoyo");
            }
        }
        else apoyoOnMs = 0;
        if (apoyo && salidaPi < 48)
        {
            if ((apoyoOffMs += CICLO_MS) > 5000)
            {
                apoyo = false;
                apoyoOffMs = 0;
                Serial.println("Sale la bomba de apoyo");
            }
        }
        else apoyoOffMs = 0;
        if (apoyo && A1.bloqueada) apoyo = false;

        // Dormir: poco consumo y presión en consigna; antes refuerza.
        if (!reforzando)
        {
            if (!apoyo && salidaPi <= F_DORMIR && presion >= CONSIGNA - 0.1)
            {
                if ((dormirMs += CICLO_MS) > 8000)
                {
                    reforzando = true;
                    refuerzoMs = 0;
                    if (integral < F_DORMIR + 2) integral = F_DORMIR + 2;
                    dormirMs = 0;
                }
            }
            else dormirMs = 0;
        }
        else if (apoyo || salidaPi >= F_MAX - 0.5 || (refuerzoMs += CICLO_MS) > 15000)
        {
            reforzando = false;
        }
        else if (presion >= CONSIGNA + REFUERZO - 0.05)
        {
            reforzando = false;
            dormido = true;
            Serial.printf("Duerme con %.2f bar\n", presion);
            cambiarLider("alternancia");
        }
    }

    Bomba &L2 = bombas[lider];
    Bomba &A2 = bombas[lider ^ 1];
    L2.orden = !dormido;
    L2.hz = dormido ? 0 : salidaPi;
    A2.orden = !dormido && apoyo;
    A2.hz = A2.orden ? salidaPi : 0;
}

static void controlar(uint32_t ahora)
{
    const bool selM = digitalRead(I0_0), selA = digitalRead(I0_1);
    const bool marcha = digitalRead(I0_2);
    const bool paro = !digitalRead(I0_3);  // NC: abierto = paro
    const bool releFalla[2] = {(bool)digitalRead(I0_4), (bool)digitalRead(I0_5)};
    const bool kmCerrado[2] = {(bool)digitalRead(I0_6), (bool)digitalRead(I0_7)};
    const bool flancoMarcha = marcha && !marchaAnt;
    marchaAnt = marcha;

    const Modo nuevo = selA ? AUTO : selM ? MANUAL : CERO;
    if (nuevo != modo)
    {
        modo = nuevo;
        marchaManual = false;
        habilitado = true;
        dormido = true;
        apoyo = reforzando = false;
        for (Bomba &b : bombas) b.orden = false, b.hz = 0;
        Serial.printf("Modo %s\n", modo == AUTO ? "automático" : modo == MANUAL ? "manual" : "0");
    }

    if (modo == CERO)
    {
        // Reposición: se libera la bomba cuya causa ya no está.
        for (uint8_t i = 0; i < 2; i++)
            if (bombas[i].bloqueada && !releFalla[i]) bombas[i].bloqueada = false, bombas[i].falla = 0;
    }
    vigilar(releFalla, kmCerrado, modo != CERO);

    if (modo == MANUAL)
    {
        if (paro) marchaManual = false;
        else if (flancoMarcha) marchaManual = true;
        for (Bomba &b : bombas) b.orden = marchaManual && !b.bloqueada;
        bombas[0].hz = 0;
        // VF2 sigue la frecuencia del potenciómetro que lee VF1 (o 30 Hz si VF1 no responde).
        bombas[1].hz = listo(bombas[0]) && bombas[0].sinRespuesta < 5 ? bombas[0].hzRef : 30.0f;
    }
    else if (modo == AUTO)
    {
        if (paro) habilitado = false;
        else if (flancoMarcha) habilitado = true;
        automatico(CICLO_MS / 1000.0f);
    }

    // Alarmas generales: transmisor y baja presión en automático.
    const bool hayBloqueo = bombas[0].bloqueada || bombas[1].bloqueada;
    const bool alarmaPresion = modo == AUTO && habilitado && (!presionOk || (!dormido && presion < P_BAJA && salidaPi >= F_MAX - 0.5));
    if (modo == AUTO && !presionOk) alarma("E02");
    else if (alarmaPresion) alarma("E03");
    else if (!hayBloqueo) alarma("");

    const bool parpadeo = (ahora / 500) % 2;
    digitalWrite(Q0_0, modo != CERO && !bombas[0].bloqueada);
    digitalWrite(Q0_1, modo != CERO && !bombas[1].bloqueada);
    digitalWrite(Q0_2, modo == AUTO && habilitado && (!dormido || parpadeo));
    digitalWrite(Q0_3, enMarcha(bombas[0]));
    digitalWrite(Q0_4, bombas[0].bloqueada && parpadeo);
    digitalWrite(Q0_5, enMarcha(bombas[1]));
    digitalWrite(Q0_6, bombas[1].bloqueada && parpadeo);
    digitalWrite(Q0_7, alarmaPresion && parpadeo);
}

void setup()
{
    Serial.begin(115200);
    JWPLC_Display.setIdleWakeMode(IDLE_WAKE_DISABLED);
    JWPLC_Display.setErrCode("");
    if (!JWPLC_ModbusRTU.begin(247, 9600, SERIAL_8N1)) Serial.println("Modbus: begin falló");
    Serial.println("Módulo de presión constante: consigna 4,0 bar");
}

void loop()
{
    JWPLC_ModbusRTU.task();
    recibirModbus();
    pedirModbus();

    const uint32_t ahora = millis();
    if (ahora - ultimoCiclo >= CICLO_MS)
    {
        ultimoCiclo = ahora;
        controlar(ahora);
    }
    if (ahora - ultimoLog >= 2000)
    {
        ultimoLog = ahora;
        Serial.printf("%s P=%.2f bar  B1 %s %.1f Hz  B2 %s %.1f Hz%s\n",
                      modo == AUTO ? "A" : modo == MANUAL ? "M" : "0", presion,
                      bombas[0].orden ? "ON " : "off", bombas[0].hzSalida,
                      bombas[1].orden ? "ON " : "off", bombas[1].hzSalida,
                      modo == AUTO ? (dormido ? "  durmiendo" : "  regulando") : "");
    }
}
