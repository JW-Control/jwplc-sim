Laboratorio · Banco electroneumático A-B-C-D
Banco prearmado con cuatro cilindros de doble efecto (A, B, C, D), cada uno con su electroválvula 5/2 biestable (A+ sale, A- entra) y finales de carrera a0 (adentro) y a1 (afuera), con compresor y unidad de mantenimiento. Bajo cada cilindro están sus bornes banana; abajo, el PLC JWPLC Basic con su fuente, sus entradas y salidas, y la botonera.

Cómo cablear
- En la Planta 3D: clic en un borne banana y clic en otro. El cable aparece también en el esquema (vista Normalizado IEC).
- Clic en un cable para elegirlo; Supr lo quita. Esc suelta el cable en curso.
- De fábrica: el retorno de cada bobina va a 0 V y el común de cada final de carrera a +24 V.

Qué probar
- El programa (Ladder, OpenPLC) hace A+ B+ C+ C- B- A- con los cilindros A, B y C y la botonera; el cilindro D queda libre (en OpenPLC el PLC tiene 8 entradas y 8 salidas, sin las teclas del frente).
- Salidas: borne rojo de Q0.k a +24V y borne negro de Q0.k a: Q0.0 A+, Q0.1 A-, Q0.2 B+, Q0.3 B-, Q0.4 C+, Q0.5 C-, Q0.6 H1 (y H1 X2 a 0V).
- Entradas: a0 → I0.0, a1 → I0.1, b0 → I0.2, b1 → I0.3, c0 → I0.4, c1 → I0.5.
- Botonera: +24V → SB1 13 y SB1 14 → I0.6 (marcha); +24V → SB2 11 y SB2 12 → I0.7 (paro, NC).
- Ejecute y pulse SB1 (marcha) con los cilindros adentro: un ciclo, con H1 encendido. SB2 (paro) detiene y retrae los cilindros.
