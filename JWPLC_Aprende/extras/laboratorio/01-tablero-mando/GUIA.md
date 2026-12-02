Laboratorio · Tablero de mando
Tablero didáctico prearmado con el PLC JWPLC Basic y su fuente de 24 VDC ya alimentados, dos marchas, dos paros, selector MAN-0-AUT, parada de emergencia y ocho pilotos (uno por salida). Las entradas, las salidas y los mandos salen a bornes banana: se cablea con cables banana en la Planta 3D.

Cómo cablear
- En la Planta 3D: clic en un borne banana y clic en otro. El cable aparece también en el esquema (vista Normalizado IEC).
- Clic en un cable para elegirlo; Supr lo quita. Esc suelta el cable en curso.
- Para cablear, la simulación debe estar detenida.

Qué probar
- El programa (Ladder, OpenPLC) copia cada entrada en su salida: un peldaño por E/S, Q0.k = I0.k. Se ve y se edita en la pestaña Programa.
- Entrada: +24V → SB1 13 y SB1 14 → I0.0.
- Salida: Q0.0 (borne rojo) → +24V, Q0.0 (borne negro) → H1 X1 y H1 X2 → 0V.
- Ejecute y pulse SB1: se enciende H1.
