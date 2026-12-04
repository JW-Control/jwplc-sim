// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Espejo del robot KUKA real: el JWPLC Basic lee $AXIS_ACT por KUKAVARPROXY y
// lo imprime por el USB («Ejes: {E6AXIS: A1 -92.09, A2 -88.26, …}»); el Sim
// abre ese COM y la Planta 3D mueve su KR 60 con los mismos ejes.

/**
 * Ejes A1…A6 (°) de una línea con un E6AXIS o AXIS de KRL, o null.
 * @param {string} line
 * @returns {number[] | null}
 */
export function parseEjes(line) {
  const m = /\{\s*E?6?AXIS\s*:([^}]*)/i.exec(String(line));
  if (!m) return null;
  const ejes = [];
  for (let i = 1; i <= 6; i++) {
    const v = new RegExp(`\\bA${i}\\s+(-?[\\d.]+(?:E[+-]?\\d+)?)`, "i").exec(m[1]);
    if (!v) return null;
    ejes.push(Number(v[1]));
  }
  return ejes.every(Number.isFinite) ? ejes : null;
}

/**
 * Abre el COM y llama a onEjes con cada lectura. Devuelve { close() }.
 * @param {{ path: string, baud?: number, onEjes: (e: number[]) => void, onClose: (err?: Error) => void, openPort?: Function }} o
 */
export async function abrirEspejo({ path, baud = 115200, onEjes, onClose, openPort }) {
  let port;
  if (openPort) port = await openPort(path, baud);
  else {
    const { SerialPort } = await import("serialport");
    port = new SerialPort({ path, baudRate: baud, autoOpen: false, hupcl: false });
    await new Promise((ok, ko) => port.open((err) => (err ? ko(err) : ok())));
  }
  let buf = "";
  let closed = false;
  port.on("data", (d) => {
    buf += d.toString("latin1");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const ejes = parseEjes(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (ejes) onEjes(ejes);
    }
    if (buf.length > 4096) buf = buf.slice(-1024);
  });
  const end = (err) => {
    if (closed) return;
    closed = true;
    onClose(err);
  };
  port.on("close", () => end());
  port.on("error", (err) => end(err));
  return {
    close: () =>
      new Promise((ok) => {
        closed = true;
        if (!port.isOpen) return ok();
        port.close(() => ok());
      }),
  };
}
