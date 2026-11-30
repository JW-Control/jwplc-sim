# Curso JWPLC Basic

Un curso paso a paso para programar el **JWPLC Basic** con Arduino IDE,
pensado para quien nunca ha programado un microcontrolador. Cada lección es
un ejemplo de la librería **JWPLC_Aprende**: en JWPLC Sim se abre desde la
pestaña **Aprender**, y la clase completa está en la wiki
(https://jw-control.com/wiki/curso-jwplc-basic/).

Las lecciones van de lo simple a lo completo: primero se aprende una idea
con pocas líneas y después se usa en un ejemplo más grande. Cada lección trae
su guía en un `README.md` (qué vas a aprender, qué conectar, cómo probarla y
un reto para practicar) y el sketch queda solo con el código.

Placa: **JWPLC Basic** (Herramientas → Placa → JWPLC).

## Antes de empezar

- Entradas `I0.0` a `I0.7`: 24 V DC, sinking, para sensores PNP. El común de
  los sensores (`1M`) va a 0 V; la entrada se activa cuando recibe +24 V.
- Salidas `Q0.0` a `Q0.7`: relés de contacto seco de 5 A (hasta 250 V AC o
  30 V DC), con su `COM` y su `NO`.
- En el programa se llaman `I0_0` … `I0_7` y `Q0_0` … `Q0_7`. Al arrancar ya
  quedan listas: no hace falta `pinMode()`.

## Hoja de ruta

| Unidad | Lección |
|---|---|
| **1. Primeros pasos** | 01. Hola, JWPLC |
| | 02. Encender un relé |
| | 03. Leer una entrada |
| | 04. Variables y decisiones |
| | 05. Las 8 entradas y las 8 salidas |
| **2. El tiempo y la lógica** | 06. Esperar sin detener el programa |
| | 07. Flancos: encender y apagar con un pulsador |
| | 08. Marcha y parada de un motor |
| | 09. Temporizadores |
| | 10. Contadores |
| | 11. Máquina de estados: un semáforo |
| **3. C++ para el tablero** | 12. Clases: un motor con sus funciones |
| | 13. Arreglos de objetos: cuatro cintas |
| | 14. Temporizadores y flancos como clases |
| | 15. Modos de operación: manual y automático |
| | 16. El programa en pestañas |
| | 17. Mensajes para el operador: un horómetro |
| | 18. Encuentra el error: depurar un programa |
| **4. El equipo por dentro** | 19. La botonera del frente: ajustar sin la PC |
| | 20. El buzzer: avisos que se oyen |
| | 21. El reloj: encender por horario |
| | 22. La FRAM: un contador que sobrevive a un corte |
| | 23. La microSD: un registro con fecha y hora |
| | 24. El escaneo de E/S: las 8 entradas de una vez |
| | 25. Proyecto: un contador de lotes con todo el equipo |
| **5. Pantalla y HMI** | 26. La pantalla: el estado de la máquina a la vista |
| | 27. Campos HMI: el tanque en la pantalla |
| | 28. Páginas: la botonera recorre la pantalla |
| | 29. Ajustar parámetros desde el frente |
| | 30. Alarmas en pantalla |
| | 31. Tendencias: el ritmo de la cinta en una gráfica |
| | 32. Proyecto: la HMI de una cinta de lotes |
| **6. RS-485 y Modbus RTU** | 33. El bus RS-485: leer un controlador de temperatura |
| | 34. Escribir un registro: la consigna del horno |
| | 35. El módulo de E/S remotas: 8 entradas y 8 salidas más |
| | 36. Un variador por Modbus: marcha y velocidad |
| | 37. Varios equipos en el bus: un horno con ventilación |
| | 38. Tiempos y errores: cuando un equipo no responde |
| | 39. Proyecto: el extractor de un horno, todo por Modbus |
| **7. Analógicas y control** | 40. Un transmisor: de un número a una presión |
| | 41. Control on-off: el hidroneumático |
| | 42. Rampas: llegar a la velocidad de a poco |
| | 43. Control proporcional: presión constante |
| | 44. Control PI: sin error de régimen |
| | 45. Proyecto: presión constante en un edificio |
| **8. Ethernet y Modbus TCP** | 46. La red del tablero: dirección IP fija |
| | 47. El JWPLC servidor Modbus TCP: la PC mira y manda |
| | 48. E/S remotas por Ethernet: el JWPLC cliente Modbus TCP |
| | 49. El panel web: la banda en el celular |
| | 50. Consignas desde el celular |
| | 51. Alarmas y tendencia en el panel web |
| **9. Oficio industrial** | 52. Parada de emergencia y rearme |
| | 53. Diagnóstico: ¿el contactor hizo caso? |
| | 54. Horómetro: el tiempo de marcha que no se pierde |
| | 55. Recetas: una máquina, varios productos |
| | 56. Primera falla: ¿qué pasó primero? |
| | 57. Proyecto: el tablero de una bomba de pozo |
| **10. Conectividad e IoT** | 58. Cable o WiFi: una sola red para todo |
| | 59. La hora de internet: horario punta sin poner en hora |
| | 60. Un nombre en la red: pozo1.local |
| | 61. MQTT: la bomba en el sistema de la planta |
| | 62. Avisos por HTTP: el térmico avisa solo |
| | 63. Proyecto: el pozo en JW Cloud |

## Probar sin la placa

Las lecciones se pueden correr en el simulador **JWPLC Sim** (pestaña
**Aprender**). Las pruebas automáticas de cada lección están en
`tests/examples/JWPLC_Aprende/` del repositorio de JWPLC Sim.
