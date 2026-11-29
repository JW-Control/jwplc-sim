[Arquitectura 01] Bombeo de edificio a presión constante
  Dos bombas con variador de frecuencia (Modbus RTU, dir. 1 y 2) y un transmisor de presión RS-485 (dir. 3)
  mantienen la red del edificio a 4,0 bar. El JWPLC Basic hace el PI, alterna las bombas y protege la cisterna.
  Recorrido: Ejecutar a ×10 → girar S1 a «I» (Auto). RED1 sigue un día de edificio desde las 05:00 (cada hora
  del día dura 10 min simulados, 1 min a ×10; la hora se ve en el símbolo): de madrugada duerme y despierta
  con cada descarga alternando la líder, en las puntas de 07:00 y 20:30 entra la de apoyo y si la líder lleva
  1 h seguida le pasa el trabajo a la otra. «A mano» en RED1 deja el día y el consumo se arrastra en la perilla
  (180 L/min: entra la de apoyo; 5 L/min: duerme y alterna).
  Fallas para mostrar: STOP en el teclado de VF1 (no confirma marcha: E1M y entra B2) · PT1 «Sensor abierto» (E02, para todo)
  · cortar el cable RS-485 (E02/E1C) · bajar la cisterna T1 (flotador LS1: E01, protección en seco).
