# JWPLC Basic ↔ robot KUKA (KR C4) por Ethernet

Archivos para llevar la arquitectura 05 del JWPLC Sim
(`JWPLC_Aprende/extras/arquitecturas/05-celda-robot-kuka`) a un robot KUKA
real con controlador KR C4 (probado en el Sim con el KR 60-3).

## Cómo se reparte el trabajo

- **El robot guarda las trayectorias.** `JW_CELDA.src` corre en el KR C4,
  calcula los movimientos (PTP/LIN), maneja la pinza y avisa el estado.
- **El JWPLC dirige la celda.** Por Ethernet escribe qué hacer
  (`JW_PROG` + `JW_START`, o `JW_DESTINO` + `JW_MOVER`) y lee `JW_OCUPADO`,
  `JW_FIN`, `JW_EN_POS`, `JW_FALLA`, `JW_TOMA` y `JW_PALLET`.
- **El enlace es KUKAVARPROXY**, un servidor TCP gratuito (puerto 7000) que
  corre en el lado Windows del KR C4 y deja leer y escribir las variables
  globales de KRL. Es el mismo que usan RoboDK y OpenShowVar.

## Pasos en el robot

1. **KUKAVARPROXY.** Copiar `KukavarProxy.exe` al KR C4 (lado Windows,
   p. ej. `C:\KRC\USER\KukavarProxy`), ejecutarlo y dejarlo en el inicio de
   Windows (acceso directo en la carpeta Inicio). Hace falta el nivel
   «Experto» o «Administrador» en el smartPAD para minimizar la HMI.
2. **Puerto 7000.** En KSS 8.x: Puesta en servicio › Configuración de red ›
   Avanzado › NAT: agregar el puerto 7000 TCP/UDP. Reiniciar el controlador.
3. **Red.** El JWPLC va en la misma subred que la interfaz KLI del KR C4
   (por defecto suele ser 172.31.1.147/16; mirar la del robot). En el
   sketch: `IP_ROBOT` y `JWPLC_Ethernet.setStaticIP(...)` en `setup()`.
4. **Variables.** Pegar `config_JW.dat` en `KRC:\R1\System\$config.dat`,
   sección USER GLOBALS (antes de `ENDDAT`).
5. **Programa.** Copiar `JW_CELDA.src` y `JW_CELDA.dat` a `KRC:\R1\Program`.
   Re-enseñar con el smartPAD (Touchup) `XP_TOMA`, `XP_PALLET` (la primera
   caja de la primera capa), `XP_SALIDA` y `XP_REF`, con la herramienta y la
   base reales. Mantener el **agarre a lo ancho** (A 90 en los valores del
   Sim): las mordazas bajan por las caras largas de la caja, cruzadas a la
   cinta. A lo largo, la mordaza delantera bajaría sobre el tope. Revisar
   también `JW_PASO_FILA`, `JW_PASO_COL` y `JW_ALTO` con el pallet y la caja
   reales: entre filas hace falta lugar para las mordazas abiertas. Revisar `JW_IN_CAJA` (sensor de caja) y `JW_OUT_PINZA`
   (electroválvula de la pinza).
6. **Probar en T1** (velocidad reducida, pulsador de hombre muerto), luego
   en AUT con el programa seleccionado y en marcha.

## Pasos en el JWPLC

- El sketch `celda_robot_kuka` y su `RobotKuka.h` (cliente KUKAVARPROXY)
  son los mismos que corren en el Sim. Con `robot.leer("$AXIS_ACT")` o
  `robot.leer("$POS_ACT")` se ve la posición del robot sin moverlo: es la
  primera prueba recomendada.

## Cómo se comporta la celda

- **Pallet lleno.** Cada ciclo termina en HOME. Con `JW_PALLET` igual a
  filas × columnas × capas, el siguiente `JW_PROG = 1` no mueve el robot:
  queda en reposo con `JW_FALLA = 2`. Se cambia el pallet, se escribe
  `JW_PALLET = 0` y se acusa (`JW_ACUSAR`, en el sketch con S1).
- **Después de una colisión.** En el KR C4 la detección de colisión es un
  paro del sistema (`$STOPMESS`), no una variable `JW_*`. Se acusa en el
  smartPAD, se cancela el programa y se vuelve a seleccionar y arrancar
  `JW_CELDA`. Al arrancar fuera de reposo, el robot primero sube `JW_SUBIR`
  en vertical (`LIN_REL`), luego va a HOME y da `JW_FIN`, así el JWPLC que
  esperaba el fin del programa cortado sigue con el ciclo. Es lo mismo que
  hace el Sim al acusar la falla 7.

- **Toma libre.** Las cajas esperan en fila, pegadas, detrás de la que se
  toma. `JW_TOMA_LIBRE` está en FALSE desde que la pinza baja a la toma
  hasta que la caja subió `JW_SUBIR_TOMA` (500 mm). Mientras tanto el JWPLC
  no mueve la cinta: si no, la caja siguiente chocaría con la que se está
  levantando.

## Seguridad

KUKAVARPROXY no tiene contraseña: cualquiera en la red puede escribir
variables. Usar una red aislada para la celda. El paro de emergencia, el
vallado y los dispositivos de protección van cableados al circuito de
seguridad del KR C4; el JWPLC nunca reemplaza ese circuito.

## Lo que hay que verificar en el robot real

Estos archivos se probaron en el Sim, no en un KR C4. Antes de usarlos en la
UPC: la versión de KSS, si el proxy ya está instalado, la IP de la KLI, la
configuración de herramienta y base, los estados S y T de los puntos (se
corrigen al re-enseñarlos), que `INVERSE()` esté disponible (KSS 8.x) y,
en T1, que la salida segura del arranque (`PTP $POS_ACT` y `LIN_REL` en la
base) suba en vertical con la base real.
