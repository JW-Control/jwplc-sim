# Invernadero con 5 extractores

Invernadero con malla antiáfida y Raschel (de unos 8,8 × 10 × 3,2 m). Emula la hora del día: el sol sigue una curva de seno entre la salida y la puesta, y la temperatura exterior oscila entre la mínima (≈ 3 a. m.) y la máxima (≈ 3 p. m.). El deslizador «Cielo despejado» baja el sol en días nublados. Cada extractor que gira enfría el aire: lee M1…M5 de la escena (salida running). Entrega dos PT100 de 3 hilos: B1 (centro, a 1,5 m en sombra) y B2 (cerca de los extractores, un poco más caliente). Modelo de 1.er orden: T objetivo = T exterior + ganancia solar × sol / (1 + k × extractores); la temperatura la sigue con τ.

Componente hecho con el editor de componentes de JWPLC Sim (Herramientas → Editor de componentes). Es solo datos: `component.json` (E/S, modelo por bloques y comunicación) y `symbol.svg` (generado; el dibujo original está en `art.svg`). Formato: `docs/COMPONENTES.md`.

Bornes: `B1.1`, `B1.2`, `B1.3`, `B2.1`, `B2.2`, `B2.3`.
