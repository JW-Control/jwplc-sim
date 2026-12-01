---
name: crear-proyecto-jwsim
description: Crear o modificar un proyecto completo de JWPLC Sim (.jwsim, código Arduino .ino u OpenPLC, esquema eléctrico 2D y Planta 3D) a partir de un prompt simple usando jwsim-cli. Usar cuando pidan armar un circuito, tablero eléctrico, secuencia neumática, arranque de motor, cinta o automatización de planta en JWPLC Sim.
---

# Crear o editar un proyecto `.jwsim` por JSON

Toda la guía, reglas para prompts simples, plantillas `.ino` / `.jwtest.json` y el catálogo de los **75 dispositivos** viven dentro de **`docs/agentes/`**:

1. Lee primero **`docs/agentes/SKILL.md`** y **`docs/agentes/README.md`**.
2. Consulta las reglas técnicas, eléctricas y 2D/3D en **`docs/agentes/GUIA_ESCENAS_Y_CODIGO.md`**.
3. Consulta equipos y bornes con `node cli/jwsim-cli.mjs scene describe [<tipo>] --json` o en **`docs/agentes/REFERENCIA_DISPOSITIVOS.md`**.
