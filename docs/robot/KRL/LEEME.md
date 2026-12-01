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
   base reales. Revisar `JW_IN_CAJA` (sensor de caja) y `JW_OUT_PINZA`
   (electroválvula de la pinza).
6. **Probar en T1** (velocidad reducida, pulsador de hombre muerto), luego
   en AUT con el programa seleccionado y en marcha.

## Pasos en el JWPLC

- El sketch `celda_robot_kuka` y su `RobotKuka.h` (cliente KUKAVARPROXY)
  son los mismos que corren en el Sim. Con `robot.leer("$AXIS_ACT")` o
  `robot.leer("$POS_ACT")` se ve la posición del robot sin moverlo: es la
  primera prueba recomendada.

## Seguridad

KUKAVARPROXY no tiene contraseña: cualquiera en la red puede escribir
variables. Usar una red aislada para la celda. El paro de emergencia, el
vallado y los dispositivos de protección van cableados al circuito de
seguridad del KR C4; el JWPLC nunca reemplaza ese circuito.

## Lo que hay que verificar en el robot real

Estos archivos se probaron en el Sim, no en un KR C4. Antes de usarlos en la
UPC: la versión de KSS, si el proxy ya está instalado, la IP de la KLI, la
configuración de herramienta y base, los estados S y T de los puntos (se
corrigen al re-enseñarlos) y que `INVERSE()` esté disponible (KSS 8.x).
