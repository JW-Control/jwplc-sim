import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { collectTestWarnings } from "../lib/test.mjs";

const CLI = resolve("cli/jwsim-cli.mjs");
const runCli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

test("scene describe --json lista catálogo y detalle de contactor", () => {
  const all = runCli("scene", "describe", "--json");
  assert.equal(all.status, 0);
  const j1 = JSON.parse(all.stdout);
  assert.ok(j1.ok && j1.catalog.total >= 65);

  const one = runCli("scene", "describe", "contactor", "--json");
  assert.equal(one.status, 0);
  const j2 = JSON.parse(one.stdout);
  assert.equal(j2.device.type, "jwsim/contactor");
});

test("scene new crea un .jwsim base y sketch opcional sin pisar uno existente", () => {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-scene-new-"));
  const out = join(dir, "arranque.jwsim");
  const r = runCli("scene", "new", out, "--sketch", "./arranque/arranque.ino", "--template", "arranque-directo", "--json");
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  const saved = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(saved.format, "jwsim");
  assert.ok(saved.scene.devices.length >= 2);
});

test("scene normalize y build --create-ino protegen un .ino existente", () => {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-scene-cli-"));
  const raw = join(dir, "borrador.json");
  writeFileSync(
    raw,
    JSON.stringify({
      name: "DemoCLI",
      scene: {
        devices: [{ type: "power-24vdc" }, { type: "lamp" }],
        wiring: ["PS1.+V1 -> H1.X1", "H1.X2 -> PS1.-V1"],
      },
    }),
  );
  const outNorm = join(dir, "norm.jwsim");
  const n = runCli("scene", "normalize", raw, "-o", outNorm, "--json");
  assert.equal(n.status, 0);
  assert.ok(existsSync(outNorm));

  const outDir = join(dir, "proj");
  const b1 = runCli("scene", "build", raw, "--out", outDir, "--create-ino", "--json");
  assert.equal(b1.status, 0);
  const j = JSON.parse(b1.stdout);
  assert.equal(j.ok, true);
  assert.ok(existsSync(j.project_file));
  assert.ok(existsSync(j.sketch_file));

  writeFileSync(j.sketch_file, "// codigo manual del usuario\nvoid setup(){}\nvoid loop(){}\n");
  const b2 = runCli("scene", "build", raw, "--out", outDir, "--create-ino", "--json");
  assert.equal(b2.status, 0);
  assert.match(readFileSync(j.sketch_file, "utf8"), /codigo manual del usuario/);
  assert.equal(JSON.parse(b2.stdout).created_ino, false);
});

test("scene validate --strict falla con código 1 cuando hay advertencias", () => {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-scene-val-"));
  const f = join(dir, "warn.jwsim");
  writeFileSync(
    f,
    JSON.stringify({
      format: "jwsim",
      version: 1,
      board: { id: "jwplcbasic" },
      program: { kind: "arduino", sketch: "./s/s.ino" },
      scene: {
        devices: [
          { id: "PS1", type: "jwsim/power-24vdc", x: 0, y: 0 },
          { id: "H1", type: "jwsim/lamp", x: 200, y: 0 },
        ],
        wiring: [{ from: "PS1.+V1", to: "H1.X1" }],
      },
    }),
  );
  const okRun = runCli("scene", "validate", f, "--json");
  assert.equal(okRun.status, 0);
  assert.equal(JSON.parse(okRun.stdout).exit_code, 0);
  const reportFile = join(dir, "val-report.json");
  const strictRun = runCli("scene", "validate", f, "--strict", "--json", "--report", reportFile);
  assert.equal(strictRun.status, 1);
  assert.equal(JSON.parse(strictRun.stdout).exit_code, 1);
  assert.equal(JSON.parse(readFileSync(reportFile, "utf8")).exit_code, 1);
});

test("scene normalize y scene build aceptan archivos JSON con BOM UTF-8 de PowerShell", () => {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-scene-bom-"));
  const bomFile = join(dir, "bom.json");
  const payload = JSON.stringify({
    name: "ConBom",
    scene: { devices: [{ type: "power-24vdc" }, { type: "lamp" }], wiring: ["PS1.+V1 -> H1.X1", "H1.X2 -> PS1.-V1"] },
  });
  writeFileSync(bomFile, "\uFEFF" + payload, "utf8");
  const out = join(dir, "out.jwsim");
  const r = runCli("scene", "normalize", bomFile, "-o", out, "--json");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).ok, true);
});

test("scene build --ino copia un firmware existente (sin BOM) a sketch_file y rechaza ruta faltante", () => {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-scene-ino-"));
  const raw = join(dir, "borrador.json");
  const srcIno = join(dir, "mi_logica.ino");
  writeFileSync(
    raw,
    JSON.stringify({
      name: "ConInoExterno",
      scene: {
        devices: [{ type: "power-24vdc" }, { type: "lamp" }],
        wiring: ["PS1.+V1 -> H1.X1", "H1.X2 -> PS1.-V1"],
      },
    }),
  );
  writeFileSync(srcIno, "\uFEFFvoid setup() {}\nvoid loop() { digitalWrite(Q0_0, HIGH); }\n", "utf8");

  const outDir = join(dir, "out");
  const okRes = runCli("scene", "build", raw, "--out", outDir, "--ino", srcIno, "--strict", "--json");
  assert.equal(okRes.status, 0, okRes.stderr + okRes.stdout);
  const built = JSON.parse(okRes.stdout);
  assert.equal(built.ok, true);
  assert.equal(built.copied_ino, true);
  assert.equal(built.created_ino, false);
  const copied = readFileSync(built.sketch_file, "utf8");
  assert.ok(!copied.startsWith("\uFEFF"));
  assert.match(copied, /digitalWrite\(Q0_0, HIGH\)/);

  const badRes = runCli("scene", "build", raw, "--out", outDir, "--ino", join(dir, "no_existe.ino"), "--json");
  assert.equal(badRes.status, 2);
});

test("collectTestWarnings detecta loop() vacío y press temprano (< 500 ms) sin falsos positivos", () => {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-test-warn-"));
  const emptySketch = join(dir, "vacio");
  mkdirSync(emptySketch, { recursive: true });
  writeFileSync(join(emptySketch, "vacio.ino"), "// plantilla\nvoid setup() {\n}\nvoid loop() {\n  // todo\n}\n", "utf8");

  const earlyWarnings = collectTestWarnings(
    { scene: { devices: [], wiring: [] }, runs: [{ actions: [{ at_ms: 250, device: "S1", action: "press", value: true }] }] },
    emptySketch,
  );
  assert.equal(earlyWarnings.length, 2);
  assert.match(earlyWarnings[0], /loop\(\) vacío/);
  assert.match(earlyWarnings[1], /S1@250 ms/);

  const realSketch = join(dir, "real");
  mkdirSync(realSketch, { recursive: true });
  writeFileSync(join(realSketch, "real.ino"), "void setup() {}\nvoid loop() { digitalWrite(Q0_0, digitalRead(I0_0)); }\n", "utf8");
  const cleanWarnings = collectTestWarnings(
    { scene: { devices: [], wiring: [] }, runs: [{ actions: [{ at_ms: 1000, device: "S1", action: "press", value: true }] }] },
    realSketch,
  );
  assert.deepEqual(cleanWarnings, []);
});

test("scene build y describe usan un componente propio enlazado (jwcomp/1)", () => {
  const home = mkdtempSync(join(tmpdir(), "jwsim-home-"));
  const env = { ...process.env, JWSIM_HOME: home };
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env });
  const comp = join(home, "lampara-propia");
  mkdirSync(comp);
  writeFileSync(
    join(comp, "component.json"),
    JSON.stringify({
      format: "jwcomp/1", type: "prueba/lampara-propia", version: "1.0.0", name: "Lámpara propia",
      category: "Señalización", stepMs: 100,
      io: [
        { kind: "digital-in", var: "on", terminals: ["X1", "X2"], rating: "24VDC" },
      ],
      blocks: [],
    }),
  );
  writeFileSync(join(comp, "art.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100"/></svg>');
  const link = run("device", "component", comp, "--link", "--json");
  assert.equal(link.status, 0, link.stderr || link.stdout);

  const desc = run("scene", "describe", "prueba/lampara-propia", "--json");
  assert.equal(desc.status, 0, desc.stderr || desc.stdout);
  assert.equal(JSON.parse(desc.stdout).device.type, "prueba/lampara-propia");

  const raw = join(home, "borrador.json");
  writeFileSync(raw, JSON.stringify({
    name: "Con componente propio",
    scene: {
      devices: [{ type: "jwsim/power-24vdc", id: "PS1" }, { type: "prueba/lampara-propia", id: "HP1" }],
      wiring: ["PS1.+V1 -> HP1.X1 [rojo]", "HP1.X2 -> PS1.-V1 [azul]"],
    },
  }));
  const b = run("scene", "build", raw, "--out", join(home, "out"), "--json");
  assert.equal(b.status, 0, b.stderr || b.stdout);
  assert.equal(JSON.parse(b.stdout).validation.ok, true);
});
