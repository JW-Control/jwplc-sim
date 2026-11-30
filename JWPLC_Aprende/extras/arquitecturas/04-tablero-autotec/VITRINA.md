[Arquitectura 04] Tablero de dos variadores y un motor con inversión
  Recreación de un tablero didáctico real (Autotech): termomagnéticos Q1 3P fuerza, Q2 2P mando y fuente, Q3 2P
  variadores; fuente de 24 V, JWPLC Basic y cuatro relés de interfaz K1-K4. M1 arranca con inversión (KM1/KM2
  enclavados, térmico F1) y M2/M3 con variadores VF1/VF2 por bornes. Borneras de paso de 4 (X1-X5) y barra de
  tierra XE1. Puerta con 4 pilotos, 2 selectores, adelante/atrás/paro y parada de emergencia.
  Recorrido: Ejecutar → SA1 a 1: VF1 arranca M2 → «Adelante» (SB1): K1→KM1, M1 gira → «Atrás» no invierte en
  marcha: primero «Paro» (SB0), luego «Atrás» → ES corta todo y H4 parpadea.
  Fallas para mostrar: lengüeta TEST del térmico F1 (H4 parpadea, M1 para; RESET azul repone) · ES ·
  Armar › tablero: mover equipos de la placa y de la puerta a mano.
