// Laboratorio · Banco electroneumático A-B-C-D · JWPLC Basic
//
// Programa de prueba del banco: varias secuencias para comprobar el cableado
// y el PLC. Electroválvulas 5/2 biestables: cada paso da tensión a la bobina
// hasta que llega su final de carrera (y la apaga).
//
// Cableado esperado (cables banana):
//   Q0_0 A+   Q0_1 A-   Q0_2 B+   Q0_3 B-   Q0_4 C+   Q0_5 C-   Q0_6 D+   Q0_7 D-
//     cada salida: borne rojo de Q0.k a +24V y borne negro de Q0.k a la bobina
//   I0_0 a0   I0_1 a1   I0_2 b0   I0_3 b1   I0_4 c0   I0_5 c1   I0_6 d0   I0_7 d1
//
// Teclas del frente del JWPLC Basic (el monitor serie dice qué está elegido):
//   UP / DOWN  elegir la secuencia          OK   arrancar
//   RIGHT      ciclo continuo sí / no       ESC  detener (y llevar todo adentro)
//
// Secuencias:
//   1  A+ A-                       (un cilindro)
//   2  A+ B+ B- A-                 (dos cilindros)
//   3  A+ B+ C+ D+ D- C- B- A-     (salen en orden y entran al revés)
//   4  A+ B+ B- A- C+ D+ D- C-     (la del reto 10)
//   5  A+ B+ C+ D+ A- B- C- D-     (salen y entran en el mismo orden)
//   6  prueba de cada cilindro: A+ A- B+ B- C+ C- D+ D-
//
// Si un final de carrera no llega en 3 s, se detiene y lo dice (p. ej.
// «falta b1»): revise ese cilindro, su bobina y su final de carrera.

static const uint16_t SALE[4] = {Q0_0, Q0_2, Q0_4, Q0_6};    // bobinas A+, B+, C+, D+
static const uint16_t ENTRA[4] = {Q0_1, Q0_3, Q0_5, Q0_7};   // bobinas A-, B-, C-, D-
static const uint16_t ADENTRO[4] = {I0_0, I0_2, I0_4, I0_6}; // a0, b0, c0, d0
static const uint16_t AFUERA[4] = {I0_1, I0_3, I0_5, I0_7};  // a1, b1, c1, d1
static const char LETRA[4] = {'A', 'B', 'C', 'D'};
static const uint32_t VIGILANCIA_MS = 3000;

// Cada paso: cilindro (0..3) y sentido (+ sale, - entra), como texto «A+B+B-A-».
static const char *const SECUENCIA[] = {
    "A+A-",
    "A+B+B-A-",
    "A+B+C+D+D-C-B-A-",
    "A+B+B-A-C+D+D-C-",
    "A+B+C+D+A-B-C-D-",
    "A+A-B+B-C+C-D+D-",
};
static const uint8_t N_SEC = sizeof(SECUENCIA) / sizeof(SECUENCIA[0]);

enum Estado : uint8_t { LISTO, MARCHA, RETORNO };
static Estado estado = RETORNO; // al encender, primero todo adentro
static uint8_t sec = 3;         // la 4 (A+ B+ B- A- C+ D+ D- C-)
static uint8_t paso = 0;
static bool continuo = false;
static uint32_t inicio = 0;
static uint16_t ciclos = 0;

static uint8_t pasos() { return strlen(SECUENCIA[sec]) / 2; }
static uint8_t cilindroDe(uint8_t k) { return SECUENCIA[sec][2 * k] - 'A'; }
static bool saleEn(uint8_t k) { return SECUENCIA[sec][2 * k + 1] == '+'; }

static void bobinas(uint8_t c, bool sale, bool on)
{
    digitalWrite(sale ? SALE[c] : ENTRA[c], on ? HIGH : LOW);
    if (on) digitalWrite(sale ? ENTRA[c] : SALE[c], LOW); // nunca las dos a la vez
}

static void apagarTodo()
{
    for (uint8_t c = 0; c < 4; c++)
    {
        digitalWrite(SALE[c], LOW);
        digitalWrite(ENTRA[c], LOW);
    }
}

static void mostrar()
{
    Serial.printf("Secuencia %u: ", sec + 1);
    for (uint8_t k = 0; k < pasos(); k++) Serial.printf("%c%c ", SECUENCIA[sec][2 * k], SECUENCIA[sec][2 * k + 1]);
    Serial.printf(" | ciclo continuo: %s\n", continuo ? "si" : "no");
}

static void sensores()
{
    Serial.print("Finales: ");
    for (uint8_t c = 0; c < 4; c++) Serial.printf("%c0=%d %c1=%d  ", LETRA[c] + 32, digitalRead(ADENTRO[c]), LETRA[c] + 32, digitalRead(AFUERA[c]));
    Serial.println();
}

void setup()
{
    Serial.begin(115200);
    for (uint8_t c = 0; c < 4; c++)
    {
        pinMode(SALE[c], OUTPUT);
        pinMode(ENTRA[c], OUTPUT);
    }
    apagarTodo();
    JWPLC_Display.setErrCode("");
    JWPLC_Buttons.clearPendingInput();
    Serial.println("Banco electroneumatico: UP/DOWN elige, OK arranca, RIGHT continuo, ESC detiene");
    mostrar();
    inicio = millis();
}

void loop()
{
    const uint32_t ahora = millis();

    if (JWPLC_Buttons.pressed(BTN_ESC) && estado == MARCHA)
    {
        apagarTodo();
        estado = RETORNO;
        inicio = ahora;
        Serial.println("Detenido: todos adentro");
    }
    if (estado == LISTO)
    {
        if (JWPLC_Buttons.pressed(BTN_UP)) sec = (sec + 1) % N_SEC, mostrar();
        if (JWPLC_Buttons.pressed(BTN_DOWN)) sec = (sec + N_SEC - 1) % N_SEC, mostrar();
        if (JWPLC_Buttons.pressed(BTN_RIGHT)) continuo = !continuo, mostrar();
        if (JWPLC_Buttons.pressed(BTN_OK))
        {
            estado = MARCHA;
            paso = 0;
            ciclos = 0;
            inicio = ahora;
            JWPLC_Display.setErrCode("");
            Serial.printf("En marcha la secuencia %u\n", sec + 1);
        }
    }

    if (estado == RETORNO)
    {
        // Todos adentro (bobina «-» hasta su final a0/b0/c0/d0).
        bool listos = true;
        for (uint8_t c = 0; c < 4; c++)
        {
            const bool dentro = digitalRead(ADENTRO[c]);
            bobinas(c, false, !dentro);
            listos = listos && dentro;
        }
        if (listos)
        {
            apagarTodo();
            estado = LISTO;
            Serial.println("Listo (todos adentro). OK para arrancar");
            sensores();
        }
        else if (ahora - inicio > VIGILANCIA_MS)
        {
            apagarTodo();
            estado = LISTO;
            Serial.print("Aviso: no todos llegaron adentro. ");
            sensores();
        }
    }
    else if (estado == MARCHA)
    {
        const uint8_t c = cilindroDe(paso);
        const bool sale = saleEn(paso);
        bobinas(c, sale, true);
        if (digitalRead(sale ? AFUERA[c] : ADENTRO[c]))
        {
            bobinas(c, sale, false);
            Serial.printf("%c%c\n", LETRA[c], sale ? '+' : '-');
            paso++;
            inicio = ahora;
            if (paso == pasos())
            {
                ciclos++;
                Serial.printf("Ciclo %u completo\n", ciclos);
                paso = 0;
                if (!continuo) estado = LISTO;
            }
        }
        else if (ahora - inicio > VIGILANCIA_MS)
        {
            apagarTodo();
            estado = LISTO;
            char codigo[4] = {'T', LETRA[c], sale ? '1' : '0', 0};
            JWPLC_Display.setErrCode(codigo);
            Serial.printf("Falla: falta %c%c (el cilindro %c no llego %s)\n", LETRA[c] + 32, sale ? '1' : '0', LETRA[c], sale ? "afuera" : "adentro");
            sensores();
        }
    }
    delay(5);
}
