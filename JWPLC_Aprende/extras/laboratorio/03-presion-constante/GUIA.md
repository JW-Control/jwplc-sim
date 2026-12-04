Laboratorio · Módulo de presión constante
Dos bombas con variador de frecuencia (VF1, VF2) y su contactor de línea (KM1, KM2), diferencial, termomagnéticos, fuente de 24 VDC, cuatro relés de interfaz y el JWPLC Basic en lugar del LOGO! 8. A la izquierda los pilotos (ámbar, verde, rojo, verde, rojo, rojo) y a la derecha la botonera: selector M-0-A, MARCHA, PARO y el potenciómetro (en el riel, al lado de KM2). La potencia, el bus RS-485 (JWPLC, VF1, VF2 y el transmisor PT1) y el potenciómetro a AVI de VF1 vienen de fábrica. Entradas, salidas, +24 V/0 V, bobinas y contactos de los relés, falla de los variadores (RA-RC), auxiliares de los contactores (13-14), mandos y pilotos salen a borneras de tornillo junto a cada equipo, cableadas de fábrica por la canaleta: se cablea con cable de terminal de horquilla (clic en una borna y en otra; clic en el cable y Supr lo quita). El proyecto trae tendidos los cables del programa de ejemplo. En la Planta 3D, «Cableado» pasa a bornes banana con los mismos cables.

E/S del programa (C++, sketch presion_constante)
- I0.0 SA1 en M · I0.1 SA1 en A · I0.2 MARCHA · I0.3 PARO (NC) · I0.4/I0.5 falla de VF1/VF2 (RA-RC) · I0.6/I0.7 KM1/KM2 cerrado (13-14).
- Q0.0/Q0.1 K1/K2 (bobinas de KM1/KM2 a 230 VAC) · Q0.2 H1 ámbar automático · Q0.3/Q0.5 H2/H4 verde bomba en marcha · Q0.4/Q0.6 H3/H5 rojo falla · Q0.7 H6 rojo alarma de presión.

Qué probar
- Ejecute y gire SA1 a A: cierran KM1 y KM2, B1 arranca y la red sube a 4,0 bar; si la líder va a 60 Hz y falta presión entra B2 de apoyo. Con poco consumo (RED1) refuerza, se duerme (H1 parpadea) y alterna la líder.
- SA1 a M: VF1 toma la frecuencia del potenciómetro (AVI) y el JWPLC se la pasa a VF2 por RS-485. MARCHA arranca las dos bombas y PARO las detiene. Gire la perilla del potenciómetro.
- SA1 a 0: abren los contactores y se reponen las fallas.
- Fallas: STOP en el teclado de VF1 (no confirma marcha: E1M, H3 parpadea y trabaja B2) · quitar el cable de KM1 13-14 (E1K) · PT1 «Sensor abierto» (E02, H6 parpadea).
