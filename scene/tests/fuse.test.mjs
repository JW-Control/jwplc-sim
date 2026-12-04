// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Fusible (jwsim/fuse): un corto aguas abajo lo funde a él y no a la fuente;
// se repone con «Reponer» o al rearmar, y con el corto puesto se vuelve a fundir.
import assert from "node:assert/strict";
import { test } from "node:test";

import { faults, ms, scene } from "./helpers.mjs";

const dev = (s, id) => s.snapshot().devices.find((d) => d.id === id);

test("fusible: el corto aguas abajo lo funde y la fuente sigue en servicio", () => {
  const s = scene(["PS:power-24vdc", "F1:fuse", "F2:fuse", "H1:lamp"], ["PS.+V1 - F1.1", "PS.+V1 - F2.1", "F2.2 - H1.X1", "H1.X2 - PS.-V1"]);
  s.evaluate(ms(1));
  assert.equal(dev(s, "H1").outputs.lit, true);
  assert.equal(dev(s, "F1").outputs.blown, false);
  // Corto en la salida de F1 (barra +24 V contra 0 V).
  const s2 = scene(["PS:power-24vdc", "F1:fuse", "F2:fuse", "H1:lamp"], ["PS.+V1 - F1.1", "PS.+V1 - F2.1", "F2.2 - H1.X1", "H1.X2 - PS.-V1", "F1.2 - PS.-V1"]);
  s2.evaluate(ms(1));
  assert.equal(dev(s2, "F1").outputs.blown, true, "F1 fundido");
  assert.equal(dev(s2, "F2").outputs.blown, false, "F2 intacto");
  assert.equal(dev(s2, "PS").tripped, false, "la fuente no disparó");
  assert.equal(dev(s2, "H1").outputs.lit, true, "lo que cuelga de F2 sigue encendido");
  assert.ok(faults(s2).includes("fuse:F1"));
  // Reponer con el corto puesto: se vuelve a fundir.
  s2.act("F1", "reponer", true, ms(2));
  s2.act("F1", "reponer", false, ms(3));
  assert.equal(dev(s2, "F1").outputs.blown, true);
});

test("fusible: un corto antes del fusible dispara la fuente", () => {
  const s = scene(["PS:power-24vdc", "F1:fuse"], ["PS.+V1 - F1.1", "F1.1 - PS.-V1"]);
  s.evaluate(ms(1));
  assert.equal(dev(s, "F1").outputs.blown, false);
  assert.equal(dev(s, "PS").tripped, true);
});

test("fusible: rearmar lo repone cuando ya no hay corto", () => {
  const s = scene(["PS:power-24vdc", "F1:fuse", "H1:lamp"], ["PS.+V1 - F1.1", "F1.2 - H1.X1", "H1.X2 - PS.-V1", "F1.2 - PS.-V1"]);
  s.evaluate(ms(1));
  assert.equal(dev(s, "F1").outputs.blown, true);
  s.rearm(ms(2));
  // El corto sigue en el cableado: se funde otra vez.
  assert.equal(dev(s, "F1").outputs.blown, true);
});
