// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Modo interactivo del runner (--port stdio): protocolo motor ↔ interfaz de
// docs/ARCHITECTURE.md §7 sobre stdin/stdout.
//
// Tramas [u32 LE longitud][u8 tipo][payload]; longitud = 1 + payload. Tipo 1
// = JSON UTF-8. Mensajes del MVP de G2:
//   UI → runner : {"type":"run","speed":1|10|0}  (0 = lo más rápido posible)
//                 {"type":"pause"} · {"type":"set","signal":"I0_3","value":1}
//                 {"type":"value","name":"PT1","value":"23.5"} (valor analógico; "nan" = abierto)
//                 {"type":"force","signal":"Q0_1","value":1} · {"type":"unforce","signal":"Q0_1"}
//                 {"type":"subscribe","buses":1|0[,"lossless":1]} · {"type":"quit"}
//                 {"type":"rs485","port":2,"on":1} → {"type":"uart_tx","port":2,"bytes":[[inicio,fin,byte]...]}
//                 {"type":"uart_rx","port":2,"data":"t_ns:hh,t_ns:hh"}
//                 {"type":"tap","port":0|2,"on":1} → {"type":"uart_out","port":N,"hex":"..."}:
//                   bytes transmitidos por esa UART, sin perder binarios, para
//                   el puerto COM virtual (app/lib/com-bridge.mjs). Lo que llega
//                   del COM entra con {"type":"uart",...} y queda en la grabación.
//                 {"type":"net","on":1} → el runner informa lo que el W5500
//                   envía: {"type":"net","op":"listen|connect|send|close|
//                   udp_open|sendto|udp_close","s",...} (app/lib/net-bridge.mjs)
//                 {"type":"net_in","op":"connected|data|peer_closed|reset|
//                   timeout|udp","s",["ip","port"],["hex"]}: lo que llega de
//                   la red, como entrada (queda en la grabación)
//                 {"type":"debug","attached":1|0} (gdb adjunto: sin vigilante)
//                 {"type":"hash"} → {"type":"hash","t_ns","trace_hash","trace_events"}
//                 "run" con "until_ns": corre hasta ese instante, pausa y
//                 responde {"type":"reached",...} con el hash (reproducción)
//                 {"type":"scene","on":1,"watch":"Q0_0,Q0_1"} activa la
//                   co-simulación con el motor de escena (§6.6): el runner
//                   solo avanza hasta el horizonte que le da la escena,
//                   {"type":"horizon","until_ns":H}, y se detiene antes si
//                   cambia una señal vigilada, en ese instante. Responde
//                   {"type":"horizon","t_ns","reason":"output"|"uart"|"until",
//                   "changes":[[señal,nivel]...]} y espera el próximo
//                   horizonte; la escena responde con "set" y "at_ns".
//                   Con "rs485" activo, un byte transmitido por la UART
//                   enlazada también corta el horizonte ("uart"): los
//                   esclavos Modbus de la escena responden a tiempo (G9).
//                 {"type":"yield"} corta el horizonte en curso en el instante
//                   actual ("until"): una acción del usuario en la escena se
//                   aplica sin esperar el resto de un horizonte largo.
//   runner → UI : hello · signals · serial · bus · status · stopped (con hash)
//                 pwm: cambios del LEDC [[t_ns,pin,hz,ciclo]...] (buzzer GPIO26)
//                 input: cada entrada aplicada con su t_ns, en formato .stim,
//                 para grabar la sesión y reproducirla con el mismo hash.
// El firmware avanza en tramos de 1 ms virtual sincronizados con el reloj de
// pared según la velocidad; los comandos se aplican entre tramos como eventos
// en el instante virtual actual, así una sesión interactiva queda en la traza
// igual que un archivo .stim.
#include "port.h"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#define JWSIM_READ _read
#define JWSIM_WRITE _write
#define JWSIM_DUP _dup
#define JWSIM_DUP2 _dup2
#include <process.h>
#define JWSIM_GETPID _getpid
#else
#include <unistd.h>
#if defined(__linux__)
#include <sys/prctl.h>
#endif
#define JWSIM_READ read
#define JWSIM_WRITE write
#define JWSIM_DUP dup
#define JWSIM_DUP2 dup2
#define JWSIM_GETPID getpid
#endif

#include "jwsim/engine.h"
#include "restart.h"
#include "stimulus.h"

namespace jwsim::runner {
namespace {

using Clock = std::chrono::steady_clock;
using Fields = std::map<std::string, std::string>;

constexpr uint8_t kFrameJson = 1;
constexpr int kProtocolVersion = 1;
constexpr auto kFlushPeriod = std::chrono::milliseconds(20);
constexpr uint8_t kFrameDisplay = 2;
constexpr size_t kBusMaxItems = 400;  // por envío; el resto se cuenta como descartado
constexpr size_t kBusMaxUartBytes = 256;
constexpr size_t kBusMaxSpiBytes = 64;
constexpr size_t kPwmMaxItems = 400;  // cambios de PWM por envío (ver PortPwm)
// Silencio que separa dos fragmentos de UART (tramas Modbus RTU incluidas:
// con la UART instantánea de G3, los bytes de una trama llegan juntos).
constexpr jwsim_ns_t kUartGapNs = 500 * JWSIM_NS_PER_US;

std::string hex(const uint8_t *data, size_t len) {
  static const char *digits = "0123456789abcdef";
  std::string out;
  out.reserve(len * 3);
  for (size_t i = 0; i < len; ++i) {
    if (i) out.push_back(' ');
    out.push_back(digits[data[i] >> 4]);
    out.push_back(digits[data[i] & 15]);
  }
  return out;
}

// ---------------------------------------------------------------- JSON
// Lector de objetos JSON planos (cadenas, números, booleanos y null), que es
// todo lo que envía la interfaz. Devuelve false ante un formato inesperado.
bool parse_flat_object(const std::string &s, Fields &out) {
  size_t i = 0;
  auto ws = [&] {
    while (i < s.size() && std::strchr(" \t\r\n", s[i])) ++i;
  };
  auto str = [&](std::string &v) {
    if (s[i] != '"') return false;
    for (++i; i < s.size() && s[i] != '"'; ++i) {
      if (s[i] == '\\' && i + 1 < s.size()) {
        const char e = s[++i];
        v.push_back(e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e);
      } else {
        v.push_back(s[i]);
      }
    }
    if (i >= s.size()) return false;
    ++i;
    return true;
  };
  ws();
  if (i >= s.size() || s[i++] != '{') return false;
  for (;;) {
    ws();
    if (i < s.size() && s[i] == '}') return true;
    std::string key, val;
    if (i >= s.size() || !str(key)) return false;
    ws();
    if (i >= s.size() || s[i++] != ':') return false;
    ws();
    if (i < s.size() && s[i] == '"') {
      if (!str(val)) return false;
    } else {
      while (i < s.size() && !std::strchr(",}", s[i]) && !std::strchr(" \t\r\n", s[i])) val.push_back(s[i++]);
    }
    out[key] = val;
    ws();
    if (i < s.size() && s[i] == ',') {
      ++i;
      continue;
    }
    if (i < s.size() && s[i] == '}') return true;
    return false;
  }
}

void json_escape(std::string &out, const char *data, size_t len) {
  for (size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    if (c == '"' || c == '\\') {
      out.push_back('\\');
      out.push_back(static_cast<char>(c));
    } else if (c == '\n') {
      out += "\\n";
    } else if (c == '\r') {
      out += "\\r";
    } else if (c == '\t') {
      out += "\\t";
    } else if (c < 0x20 || c == 0x7f) {
      char buf[8];
      std::snprintf(buf, sizeof(buf), "\\u%04x", c);
      out += buf;
    } else {
      out.push_back(static_cast<char>(c));  // UTF-8 tal cual
    }
  }
}

std::string quoted(const std::string &s) {
  std::string out = "\"";
  json_escape(out, s.data(), s.size());
  out.push_back('"');
  return out;
}

// Largo del prefijo de `buf` que termina en un límite de carácter UTF-8: un
// carácter partido entre dos envíos se guarda para el siguiente.
size_t utf8_complete_prefix(const std::string &buf) {
  size_t n = buf.size();
  for (size_t back = 1; back <= 3 && back <= n; ++back) {
    const unsigned char c = static_cast<unsigned char>(buf[n - back]);
    if ((c & 0xC0) == 0x80) continue;  // byte de continuación
    const size_t need = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
    return need > back ? n - back : n;
  }
  return n;
}

// ---------------------------------------------------------------- E/S
int g_out_fd = -1;

void send_frame(uint8_t type, const std::string &payload) {
  std::string frame(5, '\0');
  const uint32_t len = static_cast<uint32_t>(payload.size() + 1);
  for (int b = 0; b < 4; ++b) frame[b] = static_cast<char>((len >> (8 * b)) & 0xff);
  frame[4] = static_cast<char>(type);
  frame += payload;
  size_t off = 0;
  while (off < frame.size()) {
    const auto w = JWSIM_WRITE(g_out_fd, frame.data() + off, static_cast<unsigned>(frame.size() - off));
    if (w <= 0) std::_Exit(0);  // la interfaz cerró el pipe
    off += static_cast<size_t>(w);
  }
}

void send_json(const std::string &json) { send_frame(kFrameJson, json); }

// Zona cambiada de la pantalla: [u16 x][u16 y][u16 w][u16 h][w·h píxeles
// RGB565 little-endian], todo little-endian (trama tipo 2).
template <class Screen>
void send_display(Screen &tft) {
  int x, y, w, h;
  if (!tft.take_dirty(x, y, w, h)) return;
  std::string p;
  p.reserve(8 + static_cast<size_t>(w) * h * 2);
  auto u16 = [&p](int v) {
    p.push_back(static_cast<char>(v & 0xff));
    p.push_back(static_cast<char>((v >> 8) & 0xff));
  };
  u16(x);
  u16(y);
  u16(w);
  u16(h);
  for (int yy = y; yy < y + h; ++yy) {
    for (int xx = x; xx < x + w; ++xx) u16(tft.view_pixel(xx, yy));
  }
  send_frame(kFrameDisplay, p);
}

struct Inbox {
  std::mutex mu;
  std::condition_variable cv;
  std::deque<Fields> queue;
  bool closed = false;
};

bool read_exact(void *dst, size_t len) {
  auto *p = static_cast<char *>(dst);
  while (len > 0) {
    const auto r = JWSIM_READ(0, p, static_cast<unsigned>(len));
    if (r <= 0) return false;
    p += r;
    len -= static_cast<size_t>(r);
  }
  return true;
}

void reader_thread(Inbox *inbox) {
  for (;;) {
    uint8_t head[5];
    if (!read_exact(head, sizeof(head))) break;
    const uint32_t len = head[0] | (head[1] << 8) | (head[2] << 16) | (static_cast<uint32_t>(head[3]) << 24);
    if (len == 0 || len > (1u << 20)) break;
    std::string body(len - 1, '\0');
    if (len > 1 && !read_exact(body.data(), body.size())) break;
    Fields f;
    if (head[4] != kFrameJson || !parse_flat_object(body, f)) {
      std::fprintf(stderr, "[jwsim] trama inválida de la interfaz; se ignora\n");
      continue;
    }
    std::lock_guard<std::mutex> lk(inbox->mu);
    inbox->queue.push_back(std::move(f));
    inbox->cv.notify_one();
  }
  std::lock_guard<std::mutex> lk(inbox->mu);
  inbox->closed = true;
  inbox->cv.notify_one();
}

// ---------------------------------------------------------------- estado
} // namespace

int run_port(jwsim::boards::RunnerBoard &board, const std::function<RestartInfo()> &restart) {
#if defined(__linux__) && defined(PR_SET_PTRACER)
  // Depuración (G3): la interfaz adjunta gdb a este proceso, que no es hijo
  // de gdb. Con Yama (ptrace_scope = 1, por defecto en Ubuntu) hace falta
  // autorizarlo explícitamente.
  if (std::getenv("JWSIM_DEBUG")) prctl(PR_SET_PTRACER, PR_SET_PTRACER_ANY, 0, 0, 0);
#endif
  // stdout queda reservado a las tramas: cualquier printf del firmware o del
  // HAL va a stderr, que la interfaz muestra como mensajes del sistema.
  g_out_fd = JWSIM_DUP(1);
  JWSIM_DUP2(2, 1);
#if defined(_WIN32)
  _setmode(g_out_fd, _O_BINARY);
  _setmode(0, _O_BINARY);
#endif
  board.set_echo(false);

  // Cambios de bornera y bytes de UART acumulados hasta el próximo envío.
  std::map<std::string, bool> changed;
  std::string serial[3];
  // Instante en que empieza cada línea de la consola (marcas de tiempo del
  // monitor serie): una entrada por cada línea que empieza en serial[p].
  std::deque<jwsim_ns_t> serial_lines[3];
  bool serial_bol[3] = {true, true, true};
  bool serial_bol_out[3] = {true, true, true};
  const auto names = board.signal_names();
  // Co-simulación con la escena: señales vigiladas, cambios desde el último
  // horizonte y el instante del último cambio.
  bool scene_on = false;
  bool scene_wait = true;
  jwsim_ns_t scene_until = 0;
  jwsim_ns_t scene_t = 0;
  std::map<std::string, bool> scene_watch;  // señal → vigilada
  std::map<std::string, bool> scene_changes;
  for (const auto &name : names) {
    board.signal(name)->on_change([&, name](jwsim::Net &, bool level) {
      changed[name] = level;
      if (scene_on && scene_watch.count(name)) {
        scene_changes[name] = level;
        scene_t = jwsim_now();
        // La tarea que escribió la salida se detiene en su próximo punto de
        // sincronización: la escena responde en este mismo instante.
        jwsim_request_stop();
      }
    });
  }
  // Monitor de buses (pestaña Buses): solo mientras la interfaz lo pide.
  bool bus_on = false;
  std::string bus_items;
  size_t bus_count = 0;
  size_t bus_dropped = 0;
  std::string uart_bus[3];
  jwsim_ns_t uart_t0[3] = {0, 0, 0};
  jwsim_ns_t uart_last[3] = {0, 0, 0};
  // Bus RS-485 entre runners (app/lib/rs485-bus.mjs): caracteres de la UART
  // enlazada con su [inicio, fin], enviados en cada volcado.
  int link_port = -1;
  std::string link_items;
  // Con la escena (esclavos Modbus en el bus, G9): el primer carácter
  // transmitido también corta el horizonte, para que la escena reciba la
  // trama a tiempo y responda en el instante correcto.
  bool scene_uart = false;
  board.set_uart_link([&](int p, uint8_t b, jwsim_ns_t start, jwsim_ns_t end) {
    if (p != link_port) return;
    if (!link_items.empty()) link_items.push_back(',');
    link_items += "[" + std::to_string(start) + "," + std::to_string(end) + "," + std::to_string(b) + "]";
    if (scene_on && !scene_uart) {
      scene_uart = true;
      jwsim_request_stop();
    }
  });
  // PWM del LEDC (buzzer de la placa en GPIO26, y cualquier otro pin): cada
  // cambio de frecuencia o ciclo con su instante, enviado en cada volcado como
  // {"type":"pwm","items":[[t_ns,pin,hz,ciclo]...]}. La interfaz hace sonar el
  // GPIO26 con esos instantes. Con demasiados cambios por volcado (un fade
  // muy rápido a velocidad máxima) se descartan los intermedios y se manda el
  // último estado de cada pin, para que la interfaz no quede con un tono pegado.
  struct PortPwm {
    std::string items;
    size_t count = 0;
    bool dropped = false;
    std::map<uint8_t, std::pair<uint32_t, double>> last;
    void item(jwsim_ns_t t, uint8_t pin, uint32_t freq, double duty) {
      char buf[96];
      std::snprintf(buf, sizeof(buf), "[%llu,%u,%lu,%.4f]", static_cast<unsigned long long>(t), static_cast<unsigned>(pin),
                    static_cast<unsigned long>(freq), duty);
      if (!items.empty()) items.push_back(',');
      items += buf;
      ++count;
    }
  } pwm;
  jwsim_pwm_observe(
      [](uint8_t pin, uint32_t freq, double duty, void *arg) {
        auto &p = *static_cast<PortPwm *>(arg);
        if (duty <= 0) freq = 0;
        auto it = p.last.find(pin);
        if (it != p.last.end() && it->second.first == freq && it->second.second == duty) return;
        p.last[pin] = {freq, duty};
        if (p.count >= kPwmMaxItems) {
          p.dropped = true;
          return;
        }
        p.item(jwsim_now(), pin, freq, duty);
      },
      &pwm);
  auto send_pwm = [&]() {
    if (pwm.dropped) {
      for (const auto &[pin, v] : pwm.last) pwm.item(jwsim_now(), pin, v.first, v.second);
    }
    if (pwm.items.empty()) return;
    send_json("{\"type\":\"pwm\",\"items\":[" + pwm.items + "]}");
    pwm.items.clear();
    pwm.count = 0;
    pwm.dropped = false;
  };
  // Red del W5500 (app/lib/net-bridge.mjs): lo que el chip envía se manda
  // en cada volcado, solo si la interfaz lo pidió.
  bool net_on = false;
  std::vector<std::string> net_out;
  struct PortNet : jwsim::models::W5500::Network {
    bool *on;
    std::vector<std::string> *out;
    static std::string ip(uint32_t v) {
      return std::to_string(v >> 24) + "." + std::to_string((v >> 16) & 255) + "." + std::to_string((v >> 8) & 255) + "." +
             std::to_string(v & 255);
    }
    static std::string hex(const uint8_t *d, size_t n) {
      static const char *digits = "0123456789abcdef";
      std::string h;
      for (size_t i = 0; i < n; ++i) h += std::string{digits[d[i] >> 4], digits[d[i] & 15]};
      return h;
    }
    void emit(int s, const std::string &op, const std::string &rest) {
      if (*on) out->push_back("{\"type\":\"net\",\"t_ns\":" + std::to_string(jwsim_now()) + ",\"op\":\"" + op + "\",\"s\":" + std::to_string(s) + rest + "}");
    }
    void tcp_listen(int s, uint16_t port) override { emit(s, "listen", ",\"port\":" + std::to_string(port)); }
    void tcp_connect(int s, uint16_t lport, uint32_t a, uint16_t port) override {
      emit(s, "connect", ",\"lport\":" + std::to_string(lport) + ",\"ip\":\"" + ip(a) + "\",\"port\":" + std::to_string(port));
    }
    void tcp_send(int s, const uint8_t *d, size_t n) override { emit(s, "send", ",\"hex\":\"" + hex(d, n) + "\""); }
    void tcp_close(int s, bool fin) override { emit(s, "close", std::string(",\"fin\":") + (fin ? "1" : "0")); }
    void udp_open(int s, uint16_t port) override { emit(s, "udp_open", ",\"port\":" + std::to_string(port)); }
    void udp_send(int s, uint32_t a, uint16_t port, const uint8_t *d, size_t n) override {
      emit(s, "sendto", ",\"ip\":\"" + ip(a) + "\",\"port\":" + std::to_string(port) + ",\"hex\":\"" + hex(d, n) + "\"");
    }
    void udp_close(int s) override { emit(s, "udp_close", ""); }
  };
  PortNet port_net;
  port_net.on = &net_on;
  port_net.out = &net_out;
  if (board.ethernet()) board.eth().set_network(&port_net);
  // Sin pérdidas (captura de referencia): al llenarse el envío se manda ya.
  bool bus_lossless = false;
  auto send_bus = [&]() {
    if (!bus_count && !bus_dropped) return;
    send_json("{\"type\":\"bus\",\"t_ns\":" + std::to_string(jwsim_now()) + ",\"dropped\":" + std::to_string(bus_dropped) +
              ",\"items\":[" + bus_items + "]}");
    bus_items.clear();
    bus_count = 0;
    bus_dropped = 0;
  };
  auto bus_item = [&](const std::string &item) {
    if (bus_count >= kBusMaxItems) {
      if (!bus_lossless) {
        ++bus_dropped;
        return;
      }
      send_bus();
    }
    if (bus_count++) bus_items.push_back(',');
    bus_items += item;
  };
  // Fragmento de UART: [t, "UARTn TX", -1, hex, "", 0, bytes].
  auto uart_item = [&](int p) {
    if (uart_bus[p].empty()) return;
    const size_t n = std::min(uart_bus[p].size(), kBusMaxUartBytes);
    bus_item("[" + std::to_string(uart_t0[p]) + ",\"UART" + std::to_string(p) + " TX\",-1,\"" +
             hex(reinterpret_cast<const uint8_t *>(uart_bus[p].data()), n) + "\",\"\",0," +
             std::to_string(uart_bus[p].size()) + "]");
    uart_bus[p].clear();
  };
  // Puerto COM virtual: bytes TX de las UART derivadas, sin límite ni pérdida.
  bool tap_on[3] = {false, false, false};
  std::string tap_buf[3];
  board.set_uart_sink([&](int port, const uint8_t *data, size_t len) {
    serial[port].append(reinterpret_cast<const char *>(data), len);
    if (port >= 0 && port < 3) {
      const jwsim_ns_t t_line = jwsim_now();
      for (size_t i = 0; i < len; ++i) {
        if (serial_bol[port]) serial_lines[port].push_back(t_line);
        serial_bol[port] = data[i] == '\n';
      }
    }
    if (port >= 0 && port < 3 && tap_on[port]) tap_buf[port].append(reinterpret_cast<const char *>(data), len);
    if (!bus_on) return;
    const jwsim_ns_t now = jwsim_now();
    if (!uart_bus[port].empty() && now - uart_last[port] > kUartGapNs) uart_item(port);
    if (uart_bus[port].empty()) uart_t0[port] = now;
    uart_bus[port].append(reinterpret_cast<const char *>(data), len);
    uart_last[port] = now;
  });
  // SPI por CS: [t, "VSPI", chip, mosi, miso, [[i,dc]...], bytes].
  if (jwsim::SPIBus *spi = board.spi_bus(3)) {
    spi->observe([&](const jwsim::SPIBus &bus, const jwsim::SPITransaction &tr) {
      const size_t n = std::min(tr.mosi.size(), kBusMaxSpiBytes);
      std::string dc = "[";
      for (size_t i = 0; i < tr.dc.size() && tr.dc[i].first < n; ++i) {
        dc += (i ? ",[" : "[") + std::to_string(tr.dc[i].first) + "," + (tr.dc[i].second ? "1" : "0") + "]";
      }
      dc += "]";
      bus_item("[" + std::to_string(tr.t_start) + "," + quoted(bus.name()) + "," + quoted(tr.chip) + ",\"" +
               hex(tr.mosi.data(), n) + "\",\"" + hex(tr.miso.data(), n) + "\"," + dc + "," +
               std::to_string(tr.total) + "]");
    });
  }
  if (jwsim::I2CBus *i2c = board.i2c_bus(0)) {
    i2c->observe([&](const jwsim::I2CBus &bus, uint8_t addr, const uint8_t *w, size_t wl, const uint8_t *r, size_t rl,
                     jwsim::I2CResult res) {
      if (!bus_on) return;
      bus_item("[" + std::to_string(jwsim_now()) + "," + quoted(bus.name()) + "," + std::to_string(addr) + ",\"" + hex(w, wl) +
               "\",\"" + hex(r, rl) + "\"," + std::to_string(static_cast<int>(res)) + "]");
    });
  }

  {
    std::string hello = "{\"type\":\"hello\",\"protocol\":" + std::to_string(kProtocolVersion) +
                        ",\"board\":" + quoted(board.name()) + ",\"t_ns\":" + std::to_string(jwsim_now()) +
                        ",\"pid\":" + std::to_string(JWSIM_GETPID()) + ",\"signals\":[";
    bool first = true;
    for (const auto &name : names) {
      hello += (first ? "[" : ",[") + quoted(name) + "," + (board.signal(name)->level() ? "1" : "0") + "]";
      first = false;
    }
    hello += "]}";
    send_json(hello);
  }

  Inbox inbox;
  std::thread(reader_thread, &inbox).detach();
  std::deque<InputEvent> inputs;  // direcciones estables para los eventos

  bool running = false;
  jwsim_ns_t until = 0;  // 0 = sin límite
  double speed = 1.0;  // 0 = sin sincronizar con el reloj de pared
  jwsim_ns_t base_t = jwsim_now();
  Clock::time_point base_wall = Clock::now();
  Clock::time_point last_flush = Clock::now();
  Clock::time_point last_beat = Clock::now();
  Clock::time_point last_save = Clock::now();
  bool quit = false;
  bool power_cut = false;   // {"type":"power","on":0}: la escena cortó los 24 VDC

  // horizon: vaciado previo a un horizonte de la escena. A máxima velocidad
  // hay miles por segundo de pared; el estado y la pantalla, que la escena no
  // necesita en orden, salen entonces a lo sumo cada kFlushPeriod.
  auto flush = [&](bool force, bool horizon = false) {
    const auto now = Clock::now();
    if (!force && now - last_flush < kFlushPeriod) return;
    last_flush = now;
    const bool beat = !horizon || now - last_beat >= kFlushPeriod;
    if (beat) last_beat = now;
    const std::string t = std::to_string(jwsim_now());
    if (!changed.empty()) {
      std::string m = "{\"type\":\"signals\",\"t_ns\":" + t + ",\"changes\":[";
      bool first = true;
      for (const auto &[name, level] : changed) {
        m += (first ? "[" : ",[") + quoted(name) + "," + (level ? "1" : "0") + "]";
        first = false;
      }
      m += "]}";
      send_json(m);
      changed.clear();
    } else if (beat) {
      send_json("{\"type\":\"status\",\"t_ns\":" + t + ",\"state\":\"" + (running ? "running" : "paused") + "\"}");
    }
    // Fragmentos de UART cerrados (sin bytes nuevos desde hace un silencio).
    for (int p = 0; p < 3 && bus_on; ++p) {
      if (force || jwsim_now() - uart_last[p] > kUartGapNs) uart_item(p);
    }
    if (bus_on) {
      if (jwsim::SPIBus *spi = board.spi_bus(3)) spi->flush_capture();
    }
    send_bus();
    send_pwm();
    for (const auto &m : net_out) send_json(m);
    net_out.clear();
    if (!link_items.empty()) {
      send_json("{\"type\":\"uart_tx\",\"port\":" + std::to_string(link_port) + ",\"bytes\":[" + link_items + "]}");
      link_items.clear();
    }
    for (int p = 0; p < 3; ++p) {
      if (tap_buf[p].empty()) continue;
      send_json("{\"type\":\"uart_out\",\"port\":" + std::to_string(p) + ",\"hex\":\"" +
                hex(reinterpret_cast<const uint8_t *>(tap_buf[p].data()), tap_buf[p].size()) + "\"}");
      tap_buf[p].clear();
    }
    for (int p = 0; p < 3; ++p) {
      const size_t n = utf8_complete_prefix(serial[p]);
      if (n == 0) continue;
      std::string m = "{\"type\":\"serial\",\"port\":" + std::to_string(p) + ",\"t_ns\":" + t + ",\"text\":\"";
      json_escape(m, serial[p].data(), n);
      // "lines": instante de cada línea que empieza en este fragmento.
      m += "\",\"lines\":[";
      bool bol = serial_bol_out[p];
      bool first_line = true;
      for (size_t i = 0; i < n; ++i) {
        if (bol && !serial_lines[p].empty()) {
          m += (first_line ? "" : ",") + std::to_string(serial_lines[p].front());
          serial_lines[p].pop_front();
          first_line = false;
        }
        bol = serial[p][i] == '\n';
      }
      serial_bol_out[p] = bol;
      m += "]}";
      send_json(m);
      serial[p].erase(0, n);
    }
    if (beat) send_display(board.tft());
  };

  auto hash_json = [&](const char *type) {
    char hash[24];
    std::snprintf(hash, sizeof(hash), "0x%016llx", static_cast<unsigned long long>(jwsim_trace_hash()));
    return std::string("{\"type\":\"") + type + "\",\"t_ns\":" + std::to_string(jwsim_now()) + ",\"trace_hash\":\"" +
           hash + "\",\"trace_events\":" + std::to_string(jwsim_trace_count());
  };

  auto handle = [&](const Fields &f) {
    const auto type = f.count("type") ? f.at("type") : std::string();
    if (type == "run") {
      if (f.count("speed")) speed = std::max(0.0, std::atof(f.at("speed").c_str()));
      if (f.count("until_ns")) until = static_cast<jwsim_ns_t>(std::strtoull(f.at("until_ns").c_str(), nullptr, 10));
      running = true;
      base_t = jwsim_now();
      base_wall = Clock::now();
    } else if (type == "pause") {
      running = false;
      flush(true);
    } else if (type == "set" || type == "force" || type == "unforce") {
      InputEvent ev;
      ev.op = type == "set" ? InputOp::Set : type == "force" ? InputOp::Force : InputOp::Unforce;
      ev.signal = f.count("signal") ? f.at("signal") : std::string();
      const auto v = f.count("value") ? f.at("value") : std::string("0");
      ev.level = v == "1" || v == "true";
      ev.when = jwsim_now();
      // La escena fecha su respuesta en el instante del cambio que la causó.
      if (f.count("at_ns")) ev.when = std::max(ev.when, static_cast<jwsim_ns_t>(std::strtoull(f.at("at_ns").c_str(), nullptr, 10)));
      const std::string err = validate_input(board, ev);
      if (!err.empty()) {
        std::fprintf(stderr, "[jwsim] %s: %s\n", type.c_str(), err.c_str());
        return;
      }
      inputs.push_back(ev);
      // En pausa el evento queda pendiente y se aplica al continuar, en el
      // mismo instante virtual (el firmware no corre mientras tanto).
      schedule_input(board, &inputs.back());
      send_json("{\"type\":\"input\",\"t_ns\":" + std::to_string(ev.when) + ",\"stim\":" + quoted(format_input(ev)) + "}");
    } else if (type == "value") {
      // Valor analógico de la escena para la placa (PT100 cableada a una
      // variante de controlador): {"type":"value","name":"PT1","value":"23.5"}.
      InputEvent ev;
      const std::string text = "value " + (f.count("name") ? f.at("name") : std::string()) + "=" + (f.count("value") ? f.at("value") : std::string("nan"));
      std::string err = parse_input(text, ev);
      ev.when = jwsim_now();
      if (f.count("at_ns")) ev.when = std::max(ev.when, static_cast<jwsim_ns_t>(std::strtoull(f.at("at_ns").c_str(), nullptr, 10)));
      if (err.empty()) err = validate_input(board, ev);
      if (!err.empty()) {
        std::fprintf(stderr, "[jwsim] value: %s\n", err.c_str());
        return;
      }
      inputs.push_back(ev);
      schedule_input(board, &inputs.back());
      send_json("{\"type\":\"input\",\"t_ns\":" + std::to_string(ev.when) + ",\"stim\":" + quoted(format_input(ev)) + "}");
    } else if (type == "uart") {
      // Bytes recibidos por una UART (consola desde la interfaz), en hex.
      InputEvent ev;
      ev.op = InputOp::Uart;
      ev.port = f.count("port") ? std::atoi(f.at("port").c_str()) : 0;
      const std::string h = f.count("hex") ? f.at("hex") : std::string();
      auto nib = [](char c) { return c <= '9' ? c - '0' : (c | 0x20) - 'a' + 10; };
      for (size_t i = 0; i + 1 < h.size() && std::isxdigit(static_cast<unsigned char>(h[i])) &&
                         std::isxdigit(static_cast<unsigned char>(h[i + 1]));
           i += 2)
        ev.data.push_back(static_cast<char>(nib(h[i]) << 4 | nib(h[i + 1])));
      ev.when = jwsim_now();
      const std::string err = validate_input(board, ev);
      if (!err.empty() || ev.data.empty()) {
        std::fprintf(stderr, "[jwsim] uart: %s\n", err.empty() ? "sin datos" : err.c_str());
        return;
      }
      inputs.push_back(ev);
      schedule_input(board, &inputs.back());
      send_json("{\"type\":\"input\",\"t_ns\":" + std::to_string(ev.when) + ",\"stim\":" + quoted(format_input(ev)) + "}");
    } else if (type == "noise") {
      // Falla G9: ruido en la línea RS-485 ({"port":2,"rate":0.05,"seed":1};
      // rate 0 lo quita). Entrada como las demás: se graba y se reproduce.
      auto get = [&](const char *k, const char *d) { return f.count(k) ? f.at(k) : std::string(d); };
      InputEvent ev;
      std::string err = parse_input("noise uart" + get("port", "2") + " " + get("rate", "0") + " " + get("seed", "1"), ev);
      if (err.empty()) err = validate_input(board, ev);
      if (!err.empty()) {
        std::fprintf(stderr, "[jwsim] noise: %s\n", err.c_str());
        return;
      }
      ev.when = jwsim_now();
      inputs.push_back(ev);
      schedule_input(board, &inputs.back());
      send_json("{\"type\":\"input\",\"t_ns\":" + std::to_string(ev.when) + ",\"stim\":" + quoted(format_input(ev)) + "}");
    } else if (type == "net") {
      net_on = f.count("on") && f.at("on") == "1";
    } else if (type == "net_in") {
      // Lo que llega de la red al W5500: entrada como las demás (se graba).
      auto get = [&](const char *k) { return f.count(k) ? f.at(k) : std::string(); };
      std::string text = "net " + get("s") + " " + get("op");
      if (!get("ip").empty()) text += " " + get("ip") + ":" + get("port");
      if (!get("hex").empty()) text += " " + get("hex");
      InputEvent ev;
      std::string err = parse_input(text, ev);
      if (err.empty()) err = validate_input(board, ev);
      if (!err.empty()) {
        std::fprintf(stderr, "[jwsim] net_in: %s\n", err.c_str());
        return;
      }
      ev.when = jwsim_now();
      inputs.push_back(ev);
      schedule_input(board, &inputs.back());
      send_json("{\"type\":\"input\",\"t_ns\":" + std::to_string(ev.when) + ",\"stim\":" + quoted(format_input(ev)) + "}");
    } else if (type == "scene") {
      scene_on = f.count("on") && f.at("on") == "1";
      scene_wait = true;
      scene_until = 0;
      scene_watch.clear();
      scene_changes.clear();
      const std::string w = f.count("watch") ? f.at("watch") : std::string();
      for (size_t i = 0; i < w.size();) {
        const size_t c = std::min(w.find(',', i), w.size());
        if (c > i) {
          const std::string name = w.substr(i, c - i);
          if (!board.signal(name)) std::fprintf(stderr, "[jwsim] scene: señal desconocida %s\n", name.c_str());
          else scene_watch[name] = true;
        }
        i = c + 1;
      }
    } else if (type == "horizon") {
      scene_until = f.count("until_ns") ? static_cast<jwsim_ns_t>(std::strtoull(f.at("until_ns").c_str(), nullptr, 10)) : 0;
      scene_wait = false;
      // El ancla de pared (base_t, base_wall) no se mueve: el tiempo que la
      // escena tardó en responder se recupera en los tramos siguientes. Si se
      // reanclara en cada horizonte, esa demora se perdería cada 10 ms
      // virtuales (con 3 ms de ida y vuelta, ×1 corría al 77 %).
    } else if (type == "yield") {
      if (scene_on && !scene_wait && scene_until > jwsim_now()) scene_until = jwsim_now();
    } else if (type == "tap") {
      const int p = f.count("port") ? std::atoi(f.at("port").c_str()) : 0;
      if (p >= 0 && p < 3) {
        tap_on[p] = f.count("on") && (f.at("on") == "1" || f.at("on") == "true");
        if (!tap_on[p]) tap_buf[p].clear();
      }
    } else if (type == "rs485") {
      link_port = f.count("on") && f.at("on") == "1" ? (f.count("port") ? std::atoi(f.at("port").c_str()) : 2) : -1;
    } else if (type == "uart_rx") {
      // "t_ns:hh,t_ns:hh...": cada byte termina de llegar en su instante.
      const int p = f.count("port") ? std::atoi(f.at("port").c_str()) : 2;
      const std::string d = f.count("data") ? f.at("data") : std::string();
      for (size_t i = 0; i < d.size();) {
        const size_t colon = d.find(':', i), comma = d.find(',', i);
        if (colon == std::string::npos) break;
        const jwsim_ns_t at = std::strtoull(d.substr(i, colon - i).c_str(), nullptr, 10);
        const uint8_t b = static_cast<uint8_t>(std::strtoul(d.substr(colon + 1, (comma == std::string::npos ? d.size() : comma) - colon - 1).c_str(), nullptr, 16));
        jwsim::uart_inject_at(p, b, at);
        i = comma == std::string::npos ? d.size() : comma + 1;
      }
    } else if (type == "subscribe") {
      bus_on = f.count("buses") && (f.at("buses") == "1" || f.at("buses") == "true");
      bus_lossless = f.count("lossless") && (f.at("lossless") == "1" || f.at("lossless") == "true");
      if (jwsim::SPIBus *spi = board.spi_bus(3)) spi->set_capture(bus_on);
      if (!bus_on) {
        bus_items.clear();
        bus_count = bus_dropped = 0;
        for (auto &u : uart_bus) u.clear();
      }
    } else if (type == "hash") {
      flush(true);
      send_json(hash_json("hash") + "}");
    } else if (type == "debug") {
      // La interfaz adjuntó (1) o soltó (0) el depurador.
      jwsim_watchdog_hold(f.count("attached") && f.at("attached") == "1");
    } else if (type == "power") {
      // La escena cortó los 24 VDC del PLC: el ESP32 se apaga (ver abajo).
      if (f.count("on") && f.at("on") == "0") power_cut = true;
    } else if (type == "quit") {
      quit = true;
    }
  };

  while (!quit) {
    {
      std::unique_lock<std::mutex> lk(inbox.mu);
      if (!running || (scene_on && scene_wait)) {
        inbox.cv.wait_for(lk, kFlushPeriod, [&] { return !inbox.queue.empty() || inbox.closed; });
      }
      if (inbox.closed && inbox.queue.empty()) break;
      std::deque<Fields> batch;
      batch.swap(inbox.queue);
      lk.unlock();
      for (const auto &f : batch) handle(f);
    }
    if (quit) break;
    if (power_cut) {
      // Corte de alimentación: como un reinicio, pero el proceso nuevo lo
      // lanza la interfaz cuando vuelven los 24 VDC (--boot-at, --cold: arranque
      // en frío, sin el estado tibio de la placa). FRAM, NVS y RTC quedan.
      flush(true);
      jwsim_request_restart();
      const RestartInfo info = restart();
      send_json(hash_json("restart") + ",\"boot_ns\":" + std::to_string(jwsim_boot_ns()) + ",\"resume\":" +
                quoted(info.resume) + ",\"state\":" + quoted(info.state_dir) + ",\"state_temp\":" +
                (info.state_temp ? "true" : "false") + ",\"cold\":true}");
      return kRestartExitCode;
    }
    if (!running || (scene_on && scene_wait)) {
      flush(false);
      continue;
    }
    // Tramo de 1 ms virtual (10 ms a máxima velocidad para reducir el
    // costo por tramo; los comandos se atienden igual cada ≤ 10 ms virtuales).
    const jwsim_ns_t step = speed > 0.0 ? JWSIM_NS_PER_MS : 10 * JWSIM_NS_PER_MS;
    jwsim_run_limits lim{jwsim_now() + step};
    if (until && lim.until_ns > until) lim.until_ns = until;
    if (scene_on && lim.until_ns > scene_until) lim.until_ns = scene_until;
    jwsim_run(&lim);
    if (jwsim_restart_pending()) {
      // Lo que la interfaz envíe desde ahora llega con el ESP32 en reinicio:
      // queda sin leer y se descarta al terminar el proceso (no se graba).
      flush(true);
      const RestartInfo info = restart();
      send_json(hash_json("restart") + ",\"boot_ns\":" + std::to_string(jwsim_boot_ns()) + ",\"resume\":" +
                quoted(info.resume) + ",\"state\":" + quoted(info.state_dir) + ",\"state_temp\":" +
                (info.state_temp ? "true" : "false") + "}");
      return kRestartExitCode;
    }
    if (until && jwsim_now() >= until) {
      until = 0;
      running = false;
      flush(true);
      send_json(hash_json("reached") + "}");
      continue;
    }
    if (scene_on && (!scene_changes.empty() || scene_uart || jwsim_now() >= scene_until)) {
      // Horizonte alcanzado, salida vigilada cambiada o bytes en el bus
      // RS-485: la escena decide. Antes, la consola, las señales y los
      // bytes del bus hasta este instante.
      flush(true, true);
      const bool out = !scene_changes.empty();
      const char *why = out ? "output" : scene_uart && jwsim_now() < scene_until ? "uart" : "until";
      scene_uart = false;
      std::string m = "{\"type\":\"horizon\",\"t_ns\":" + std::to_string(out ? scene_t : jwsim_now()) +
                      ",\"reason\":\"" + why + "\",\"changes\":[";
      bool first = true;
      for (const auto &[name, level] : scene_changes) {
        m += (first ? "[" : ",[") + quoted(name) + "," + (level ? "1" : "0") + "]";
        first = false;
      }
      send_json(m + "]}");
      scene_changes.clear();
      scene_wait = true;
      continue;
    }
    if (speed > 0.0) {
      const auto target = base_wall + std::chrono::nanoseconds(static_cast<int64_t>((jwsim_now() - base_t) / speed));
      // Si el host no da abasto, no se acumula atraso infinito.
      if (Clock::now() - target > std::chrono::milliseconds(250)) {
        base_t = jwsim_now();
        base_wall = Clock::now();
      } else {
        std::this_thread::sleep_until(target);
      }
    }
    flush(false);
    // Memoria no volátil al disco cada segundo de pared (y al salir): un
    // cierre abrupto de la app pierde a lo sumo ese lapso.
    if (Clock::now() - last_save > std::chrono::seconds(1)) {
      board.save_state();
      last_save = Clock::now();
    }
  }
  flush(true);
  send_json(hash_json("stopped") + ",\"reason\":\"quit\"}");
  return 0;
}

} // namespace jwsim::runner
