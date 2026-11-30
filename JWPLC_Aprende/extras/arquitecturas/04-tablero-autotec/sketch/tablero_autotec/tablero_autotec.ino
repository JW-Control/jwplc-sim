// Tablero didáctico de arranque de motores · JWPLC Basic
//
// Recreación de un tablero de escuela: tres termomagnéticos (Q1 3P fuerza,
// Q2 2P mando y fuente, Q3 2P variadores), fuente de 24 V, PLC, cuatro relés
// de interfaz, inversión de giro con KM1/KM2 y térmico F1 (motor M1) y dos
// variadores (M2 y M3). Borneras de paso para entradas (X4, X5) y para la
// salida a cada motor (X1, X2, X3); barra de tierra XE1.
//   I0_0 SA1 selector VF1                   Q0_0 K1 → KM1, M1 adelante
//   I0_1 SA2 selector VF2                   Q0_1 K2 → KM2, M1 atrás
//   I0_2 SB1 adelante (NA)                  Q0_2 K3 → marcha VF1 (MI1)
//   I0_3 SB2 atrás (NA)                     Q0_3 K4 → marcha VF2 (MI1)
//   I0_4 SB0 paro (NC)                      Q0_4 H1 M1 en marcha
//   I0_5 ES parada de emergencia (NC)       Q0_5 H2 VF1 en marcha
//   I0_6 F1 térmico 95-96 (NC)              Q0_6 H3 VF2 en marcha
//                                           Q0_7 H4 falla (parpadea)
// Para cambiar de giro hay que parar primero (SB0). KM1 y KM2 además están
// enclavados entre sí por sus contactos auxiliares NC.

#define SEL_VF1   I0_0
#define SEL_VF2   I0_1
#define ADELANTE  I0_2
#define ATRAS     I0_3
#define PARO_NC   I0_4
#define EMERG_NC  I0_5
#define TERMICO   I0_6

#define K_ADELANTE Q0_0
#define K_ATRAS    Q0_1
#define K_VF1      Q0_2
#define K_VF2      Q0_3
#define H_M1       Q0_4
#define H_VF1      Q0_5
#define H_VF2      Q0_6
#define H_FALLA    Q0_7

enum Giro { PARADO, ADELANTE_M1, ATRAS_M1 };
Giro giro = PARADO;

void setup() {
  digitalWrite(K_ADELANTE, LOW);
  digitalWrite(K_ATRAS, LOW);
  digitalWrite(K_VF1, LOW);
  digitalWrite(K_VF2, LOW);
}

void loop() {
  bool paro = !digitalRead(PARO_NC);
  bool emergencia = !digitalRead(EMERG_NC);
  bool termico = !digitalRead(TERMICO);
  bool ok = !emergencia && !termico;

  if (!ok || paro) giro = PARADO;
  else if (giro == PARADO && digitalRead(ADELANTE)) giro = ADELANTE_M1;
  else if (giro == PARADO && digitalRead(ATRAS)) giro = ATRAS_M1;

  bool vf1 = ok && digitalRead(SEL_VF1);
  bool vf2 = ok && digitalRead(SEL_VF2);
  bool parpadeo = (millis() / 500) % 2;

  // Escritura única por ciclo.
  digitalWrite(K_ADELANTE, giro == ADELANTE_M1);
  digitalWrite(K_ATRAS, giro == ATRAS_M1);
  digitalWrite(K_VF1, vf1);
  digitalWrite(K_VF2, vf2);
  digitalWrite(H_M1, giro != PARADO);
  digitalWrite(H_VF1, vf1);
  digitalWrite(H_VF2, vf2);
  digitalWrite(H_FALLA, !ok && parpadeo);
}
