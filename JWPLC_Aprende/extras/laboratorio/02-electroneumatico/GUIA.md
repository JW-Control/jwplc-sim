Laboratorio · Banco electroneumático A-B-C-D
Banco prearmado con cuatro cilindros de doble efecto (A, B, C, D), cada uno con su electroválvula 5/2 biestable (A+ sale, A- entra) y finales de carrera a0 (adentro) y a1 (afuera), con compresor y unidad de mantenimiento. Bajo cada cilindro están sus bornes banana; abajo, la fuente de 24 V, cuatro relés auxiliares de 4 contactos (K1-K4) y la botonera. El PLC es un módulo aparte sobre la mesa: el JWPLC Basic, o ninguno para trabajar solo con relés (selector «Módulo PLC», abajo a la izquierda de la Planta 3D).

Cómo cablear
- En la Planta 3D: clic en un borne banana y clic en otro. El cable aparece también en el esquema (vista Normalizado IEC).
- Clic en un cable para elegirlo; Supr lo quita. Esc suelta el cable en curso.
- Nada de los cilindros viene cableado: cada bobina y cada final de carrera tiene su borne + (rojo, arriba) y − (negro, abajo), y el alumno los cablea. Solo el módulo PLC viene alimentado del banco.
- Cambiar el módulo PLC quita los cables banana del PLC anterior.
- Fusibles (arriba a la izquierda del tablero): F1 protege la barra de +24 V del banco y F2 el módulo PLC. Un cortocircuito (por ejemplo +24 V unido a 0 V) funde el fusible de ese circuito: su ventana se pone roja, sale un aviso en la Planta 3D y lo demás sigue con tensión. Detenga la simulación, corrija el cableado y vuelva a ejecutar; con la simulación en marcha, el fusible se repone con clic en él o con Rearmar (si el corto sigue, se vuelve a fundir).

Qué probar
- El programa (Ladder, OpenPLC) hace A+ B+ C+ C- B- A- con los cilindros A, B y C y la botonera; el cilindro D queda libre (en OpenPLC el PLC tiene 8 entradas y 8 salidas, sin las teclas del frente).
Con el módulo JWPLC Basic
- Alimentación: el − (negro) de A+, A-, B+, B-, C+ y C- a la barra de 0 V, y el + (rojo) de a0, a1, b0, b1, c0 y c1 a la barra de +24 V.
- Salidas: borne rojo de Q0.k a +24V y borne negro de Q0.k al + (rojo) de: Q0.0 A+, Q0.1 A-, Q0.2 B+, Q0.3 B-, Q0.4 C+, Q0.5 C-, Q0.6 H1 (y H1 X2 a 0V).
- Entradas, desde el − (negro) de cada final: a0 → I0.0, a1 → I0.1, b0 → I0.2, b1 → I0.3, c0 → I0.4, c1 → I0.5.
- Botonera: +24V → SB1 13 y SB1 14 → I0.6 (marcha); +24V → SB2 11 y SB2 12 → I0.7 (paro, NC).
- Bajo cada cilindro hay dos filas de bornes (A+ A- a0 a1): arriba el + (rojo) y abajo el − (negro) de cada elemento; la corriente va de arriba hacia abajo. Una bobina se acciona con +24 V en su rojo y 0 V en su negro; un final de carrera, con +24 V en su rojo, da la señal por su negro.
- La botonera (de arriba abajo): emergencia ES, paro SB2 (NC), SB3 con enclavamiento (cada pulsación lo cambia y queda así) y marcha SB1 (NA); sus bornes, al lado; debajo, el piloto H1 con sus bornes X1 y X2 al costado.
- Al elegir un borne se iluminan, más tenues, los que están unidos por dentro con él (los bornes de la misma barra de 24 V y el 24 V del módulo PLC).
- «Editar bornes» (abajo a la izquierda) permite mover los bornes y cambiar su rótulo; se guarda en el proyecto.
- Ctrl+Z deshace y Ctrl+Y rehace (cables, bornes editados, módulo PLC).
- En «Caminar» también se cablea: clic en un borne y en otro (con el mouse capturado, lo que está en la mira).
- Ejecute y pulse SB1 (marcha) con los cilindros adentro: un ciclo, con H1 encendido. SB2 (paro) detiene y retrae los cilindros.

Sin PLC (relés)
- Ciclo A+ A- con un relé: +24V → SB1 13; SB1 14 → K1 A1; K1 A2 → 0V; +24V → K1 11; K1 14 → A+ (rojo); A+ (negro) → 0V; +24V → a1 (rojo); a1 (negro) → A- (rojo); A- (negro) → 0V. Al pulsar SB1 el cilindro A sale y, al llegar afuera, vuelve.
- Cada relé tiene cuatro contactos conmutados (11-12-14, 21-22-24, 31-32-34 y 41-42-44): con ellos se arman la memoria (autorretención) y las secuencias.
