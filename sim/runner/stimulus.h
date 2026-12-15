// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Entradas externas del runner: asignación de una entrada de bornera y
// forzado/desforzado de entradas y salidas (G3). Las mismas para un archivo
// .stim, la línea de comandos y la interfaz (--port), de modo que una sesión
// interactiva grabada se reproduce desde archivo con el mismo hash.
//
// Formato .stim (T en ms; '#' fuera de comillas inicia comentario):
//   T I0_0=1            asignar una entrada
//   T force Q0_3=1      forzar una entrada o salida
//   T unforce Q0_3      quitar el forzado
//   T uart0 "START\n"   bytes recibidos por la UART 0 (consola) o 2 (RS-485);
//                       escapes \n \r \t \\ \" \xHH
//   T net 0 connected 192.168.250.1:50123   la red responde al socket 0 del
//   T net 0 data 48656c6c6f                 W5500: conexión, datos (hex), FIN
//   T net 0 peer_closed | reset | timeout   del par, RST, rechazo/plazo,
//   T net 3 udp 192.168.250.1:67 0201...    datagrama UDP
//   T noise uart2 0.05 [semilla]  ruido en la línea (falla G9): cada byte que
//                       llega sale con un bit invertido con esa probabilidad
//                       (0 = sin ruido); semilla del pseudoaleatorio (1 por
//                       defecto)
#ifndef JWSIM_RUNNER_STIMULUS_H
#define JWSIM_RUNNER_STIMULUS_H

#include <string>

#include "board.h"
#include "jwsim/engine.h"

namespace jwsim::runner {

enum class InputOp { Set, Force, Unforce, Uart, Net, Noise, Value };

struct InputEvent {
  jwsim_ns_t when = 0;
  InputOp op = InputOp::Set;
  std::string signal;
  bool level = false;
  int port = -1;      // InputOp::Uart
  std::string data;   // bytes recibidos (InputOp::Uart, InputOp::Net)
  std::string net_op;  // InputOp::Net: connected, data, peer_closed, reset, timeout, udp (socket en `port`)
  uint32_t ip = 0;
  uint16_t ip_port = 0;
  double rate = 0;    // InputOp::Noise (puerto en `port`)
  double value = 0;   // InputOp::Value (nombre en `signal`; NaN = sensor abierto)
  uint64_t seed = 1;
  bool applied = false;   // ya se aplicó (para reanudar tras un reinicio)
};

// Interpreta "I0_0=1", "force Q0_3=1", "unforce Q0_3" o 'uart0 "texto"' (sin
// el tiempo).
// Devuelve un mensaje de error vacío si es válida para la placa.
std::string parse_input(const std::string &text, InputEvent &out);
std::string validate_input(jwsim::boards::RunnerBoard &board, const InputEvent &ev);

// Agenda la entrada como evento externo en ev.when. `ev` debe seguir vivo
// hasta que se aplique.
void schedule_input(jwsim::boards::RunnerBoard &board, InputEvent *ev);

// Texto .stim equivalente (sin el tiempo), para la grabación.
std::string format_input(const InputEvent &ev);

// Quita el comentario ('#' fuera de comillas) de una línea .stim.
std::string strip_comment(const std::string &line);

} // namespace jwsim::runner

#endif
