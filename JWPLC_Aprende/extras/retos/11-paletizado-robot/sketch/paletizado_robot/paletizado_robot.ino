// Ejercicio 11 · Paletizado con robot KUKA (ver ENUNCIADO.md)
//   I0_0  S1, pulsador NA: marcha del ciclo      Q0_0  M1, motor de la cinta
//   I0_1  S2, pulsador NC: paro del ciclo        Q0_1  H1, piloto verde: robot en línea
//   I0_2  B2, fotocelda: caja en la toma         Q0_2  H2, piloto rojo: falla (parpadea)
//   R1: robot KUKA KR 60-3 con KR C4 en 192.168.250.30, KUKAVARPROXY en el puerto 7000.
//
// RobotKuka.h (en esta carpeta) habla con el robot por Ethernet:
//   robot.conectado()                    true si hay conexión (si no, la intenta)
//   robot.leerBool("JW_OCUPADO")         lee una variable BOOL del robot (también JW_FIN, JW_TOMA_LIBRE)
//   robot.leerEntero("JW_FALLA")         lee una variable INT del robot
//   robot.escribir("JW_PROG", 1)         escribe una variable INT
//   robot.escribirBool("JW_START", true) escribe una variable BOOL
// Cada lectura o escritura es un pedido por la red: no los hagas en cada vuelta
// de loop(), basta una vez cada 100 ms.
#include "RobotKuka.h"

IPAddress IP_ROBOT(192, 168, 250, 30);   // IP del KR C4

RobotKuka robot;

void setup()
{
    Serial.begin(115200);
    robot.begin(IP_ROBOT);
    // Las entradas y salidas del JWPLC ya vienen configuradas: no hace falta pinMode.
}

void loop()
{
    // Escribe aquí tu programa.
}
