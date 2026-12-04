// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Quemador: chispero (encendedor de llama) de secadoras, lavanderías,
// hornos y calderos.
//
// El chispero recibe 24 VAC o 110 VAC por L-N (según el modelo) y entrega
// alta tensión (unos 10-15 kV) por su cable de salida al electrodo. La chispa
// salta del electrodo a la masa del quemador y vuelve al chispero por su
// borne PE: sin tierra no hay chispa (o salta donde no debe). Por eso el
// equipo pide a la escena si su PE llega a la barra de tierra (earthInput).
// El cable de alta tensión y el electrodo vienen con el equipo: la salida AT
// se dibuja, no se cablea con los conductores del tablero.

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const igniter = {
  type: "jwsim/igniter",
  version: "1.0.0",
  name: "Chispero (encendedor de llama)",
  category: "Actuadores",
  description:
    "Chispero de quemador (secadora, lavandería, horno): entrada L-N de 24 VAC o 110 VAC según el modelo, borne PE y salida de alta tensión (AT) al electrodo, que se dibuja con el equipo. Energizado, da chispas continuas entre el electrodo y la masa del quemador; la chispa vuelve por el PE, así que sin el PE unido a la barra de tierra no hay chispa. Con más tensión que la de su modelo se quema; con menos, o en continua, no chispea.",
  parameters: [
    { id: "rating", label: "Entrada", type: "enum", options: ["24VAC", "110VAC"], default: "24VAC" },
    { id: "kv", label: "Salida AT", type: "enum", options: ["10", "15"], default: "15", unit: "kV" },
  ],
  terminals: [
    { id: "L", label: "L (entrada AC)" },
    { id: "N", label: "N (entrada AC, común)" },
    { id: "PE", label: "PE (tierra / retorno de la chispa)" },
  ],
  earthInput: true,
  electrical: (p) => ({ loads: [{ id: "in", a: "L", b: "N", rating: String(p.rating) }] }),
  create: (ctx) => {
    const kv = Number(ctx.params.kv) || 15;
    // Consumo típico de un chispero continuo: unos 30 VA (0,27 A en 110 VAC,
    // 1,25 A en 24 VAC). Lo ven el guardamotor y el termomagnético aguas arriba.
    const amps = Math.round((30 / (String(ctx.params.rating) === "110VAC" ? 110 : 24)) * 1000) / 1000;
    return {
      update: (_t, inp) => {
        const powered = !!inp.loads.in?.on;
        const earthed = !!inp.earthed;
        const spark = powered && earthed;
        return {
          currents: powered ? { L: amps, N: amps } : {},
          outputs: {
            energized: powered,
            corriente: powered ? amps : 0,
            spark,
            // Energizado y sin tierra: la chispa no tiene retorno.
            sinTierra: powered && !earthed,
            kv: spark ? kv : 0,
            ratingTxt: String(ctx.params.rating).replace("VAC", " VAC"),
          },
        };
      },
    };
  },
};
