Laboratorio · Banco electroneumático A-B-C-D
Banco prearmado con cuatro cilindros de doble efecto (A, B, C, D), cada uno con su electroválvula 5/2 biestable (A+ sale, A- entra) y finales de carrera a0 (adentro) y a1 (afuera), con compresor y unidad de mantenimiento. Bajo cada cilindro están sus bornes banana; abajo, el PLC JWPLC Basic con su fuente, sus entradas y salidas, y la botonera.

Cómo cablear
- En la Planta 3D: clic en un borne banana y clic en otro. El cable aparece también en el esquema (vista Normalizado IEC).
- Clic en un cable para elegirlo; Supr lo quita. Esc suelta el cable en curso.
- De fábrica: el retorno de cada bobina va a 0 V y el común de cada final de carrera a +24 V.

Qué probar
- Salidas: borne rojo de Q0.k a +24V y borne negro de Q0.k a la bobina (Q0.0 A+, Q0.1 A-, Q0.2 B+ … Q0.7 D-).
- Entradas: a0 → I0.0, a1 → I0.1, b0 → I0.2 … d1 → I0.7.
- Ejecute: al arrancar lleva todos los cilindros adentro.
- Teclas del PLC: UP/DOWN eligen la secuencia, OK la arranca, RIGHT pone ciclo continuo, ESC detiene.
- Secuencias: 1 A+ A-, 2 A+ B+ B- A-, 3 A+ B+ C+ D+ D- C- B- A-, 4 A+ B+ B- A- C+ D+ D- C-, 5 A+ B+ C+ D+ A- B- C- D-, 6 cada cilindro por turno.
- Si un final de carrera no llega en 3 s, el monitor serie dice cuál falta (p. ej. «falta b1»).
