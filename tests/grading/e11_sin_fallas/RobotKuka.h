// RobotKuka: el JWPLC Basic habla con un robot KUKA (KR C4) por Ethernet.
//
// Usa KUKAVARPROXY, un servidor TCP (puerto 7000) que corre en el lado
// Windows del KR C4 y deja leer y escribir las variables globales de KRL
// ($config.dat). Es gratuito y es el mismo que usan RoboDK y OpenShowVar.
//
//   RobotKuka robot;
//   robot.begin(IPAddress(192, 168, 250, 30));
//   robot.escribir("JW_PROG", 1);
//   robot.escribirBool("JW_START", true);
//   if (robot.leerBool("JW_FIN")) { ... }
//   String pos = robot.leer("$POS_ACT");
//   robot.moverA(1200, 0, 600);            // punto a punto (JW_DESTINO + JW_MOVER)
//
// Trama (todo en big endian):
//   pedido     [id 2][largo 2][modo 1: 0 leer, 1 escribir][largo nombre 2][nombre]([largo valor 2][valor])
//   respuesta  [id 2][largo 2][modo 1][largo valor 2][valor][3 bytes; el último 1 = correcto]
//
// Cada pedido espera su respuesta (unos milisegundos en la red local). Sin
// respuesta en TIEMPO_MS se cierra la conexión y se reintenta luego.
#pragma once

#include <JWPLC_Red.h>

class RobotKuka
{
public:
    void begin(IPAddress ip, uint16_t puerto = 7000)
    {
        ip_ = ip;
        puerto_ = puerto;
    }

    // ¿Hay conexión con el KR C4? Si no, la intenta (como mucho cada 2 s).
    bool conectado()
    {
        if (cliente_.connected())
            return true;
        if (!JWPLC_Red.isReady())
            return false;
        if (intentado_ && millis() - ultimoIntento_ < 2000)
            return false;
        intentado_ = true;
        ultimoIntento_ = millis();
        cliente_.stop();
        return cliente_.connect(ip_, puerto_) == 1;
    }

    // Lee una variable como texto de KRL («TRUE», «3», «{E6POS: X 1200.0, …}»).
    String leer(const char nombre[])
    {
        String valor;
        pedir(0, nombre, nullptr, valor);
        return valor;
    }

    bool leerBool(const char nombre[]) { return leer(nombre) == "TRUE"; }
    long leerEntero(const char nombre[]) { return leer(nombre).toInt(); }

    bool escribir(const char nombre[], const char valor[])
    {
        String eco;
        return pedir(1, nombre, valor, eco);
    }
    bool escribir(const char nombre[], long valor)
    {
        char texto[16];
        snprintf(texto, sizeof(texto), "%ld", valor);
        return escribir(nombre, texto);
    }
    bool escribirBool(const char nombre[], bool valor) { return escribir(nombre, valor ? "TRUE" : "FALSE"); }

    // Punto a punto: el programa JW_CELDA del robot mueve el TCP a X, Y, Z (mm)
    // con la pinza vertical y giro A (°). Se espera con enPosicion().
    bool moverA(float x, float y, float z, float a = 0)
    {
        char texto[64];
        snprintf(texto, sizeof(texto), "{X %.1f,Y %.1f,Z %.1f,A %.1f}", x, y, z, a);
        return escribir("JW_DESTINO", texto) && escribirBool("JW_MOVER", true);
    }
    bool enPosicion() { return leerBool("JW_EN_POS"); }
    bool pinza(bool cerrar) { return escribirBool("JW_PINZA", cerrar); }

    // Pedidos que respondieron bien y los que no (diagnóstico).
    unsigned long correctos() { return correctos_; }
    unsigned long errores() { return errores_; }

private:
    static const unsigned long TIEMPO_MS = 300;

    bool pedir(uint8_t modo, const char *nombre, const char *valor, String &respuesta)
    {
        respuesta = "";
        if (!conectado())
            return false;
        uint16_t ln = strlen(nombre);
        uint16_t lv = valor ? strlen(valor) : 0;
        uint16_t cuerpo = 1 + 2 + ln + (modo == 1 ? 2 + lv : 0);
        uint8_t trama[8 + 64 + 2 + 96];
        if (cuerpo + 4 > sizeof(trama))
            return false;
        id_++;
        size_t n = 0;
        trama[n++] = id_ >> 8;
        trama[n++] = id_ & 0xFF;
        trama[n++] = cuerpo >> 8;
        trama[n++] = cuerpo & 0xFF;
        trama[n++] = modo;
        trama[n++] = ln >> 8;
        trama[n++] = ln & 0xFF;
        memcpy(trama + n, nombre, ln);
        n += ln;
        if (modo == 1)
        {
            trama[n++] = lv >> 8;
            trama[n++] = lv & 0xFF;
            memcpy(trama + n, valor, lv);
            n += lv;
        }
        while (cliente_.available())
            cliente_.read(); // restos de una respuesta vieja
        cliente_.write(trama, n);

        // Respuesta: cabecera de 4 bytes y luego «largo» bytes.
        // $AXIS_ACT y $POS_ACT del robot real pasan de 170 bytes
        // (A1 5.22445662E-05, …): con 160 se perdían.
        uint8_t rx[512];
        size_t got = 0, total = 4;
        unsigned long t0 = millis();
        while (got < total)
        {
            if (millis() - t0 > TIEMPO_MS || !cliente_.connected())
            {
                errores_++;
                cliente_.stop();
                return false;
            }
            int c = cliente_.read();
            if (c < 0)
            {
                delay(1);
                continue;
            }
            if (got < sizeof(rx))
                rx[got] = (uint8_t)c;
            got++;
            if (got == 4)
                total = 4 + ((rx[2] << 8) | rx[3]);
        }
        if (total > sizeof(rx) || ((rx[0] << 8) | rx[1]) != id_)
        {
            errores_++;
            return false;
        }
        uint16_t largo = (rx[5] << 8) | rx[6];
        for (uint16_t i = 0; i < largo && 7 + i < total - 3; i++)
            respuesta += (char)rx[7 + i];
        bool ok = rx[total - 1] == 1;
        if (ok)
            correctos_++;
        else
            errores_++;
        return ok;
    }

    JWPLC_RedClient cliente_;
    IPAddress ip_;
    uint16_t puerto_ = 7000;
    uint16_t id_ = 0;
    bool intentado_ = false;
    unsigned long ultimoIntento_ = 0;
    unsigned long correctos_ = 0;
    unsigned long errores_ = 0;
};
