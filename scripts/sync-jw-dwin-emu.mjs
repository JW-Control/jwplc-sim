// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Copia el núcleo del emulador de pantallas DWIN (src/emu de JW DWIN, TypeScript
// sin Node ni DOM) a third_party/jw-dwin-emu/ como JavaScript, para la pieza
// «Pantalla DWIN» (scene/devices/dwin.mjs) y su vista (app/renderer/dwin-screen.mjs).
// Solo entra src/emu: el lector de proyectos DGUS sigue en JW DWIN, que exporta
// el paquete de pantalla que carga la pieza.
//
//   node scripts/sync-jw-dwin-emu.mjs <carpeta de JW_DWIN_Editor>
//
// Usa el TypeScript de esa carpeta (npm install hecho) y anota el commit en
// third_party/jw-dwin-emu/SOURCE.json.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "third_party", "jw-dwin-emu");
const src = process.argv[2];
if (!src) {
  console.error("Uso: node scripts/sync-jw-dwin-emu.mjs <carpeta de JW_DWIN_Editor>");
  process.exit(2);
}
const EMU = join(resolve(src), "src", "emu");
if (!existsSync(join(EMU, "index.ts"))) {
  console.error(`No está ${join(EMU, "index.ts")}`);
  process.exit(2);
}
const require = createRequire(join(resolve(src), "package.json"));
const ts = require("typescript");

let commit = "desconocido";
let dirty = false;
try {
  commit = execFileSync("git", ["-C", resolve(src), "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  dirty = execFileSync("git", ["-C", resolve(src), "status", "--porcelain", "--", "src/emu"], { encoding: "utf8" }).trim() !== "";
} catch {
  // Sin git: queda "desconocido".
}
if (dirty) console.warn("Aviso: src/emu tiene cambios sin commit; SOURCE.json los marca como tales.");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const files = {};
for (const name of readdirSync(EMU).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts")).sort()) {
  const out = ts.transpileModule(readFileSync(join(EMU, name), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, useDefineForClassFields: true, removeComments: false },
    fileName: name,
  }).outputText;
  const js = name.replace(/\.ts$/, ".js");
  const text =
    "// SPDX-FileCopyrightText: 2026 JW Control\n// SPDX-License-Identifier: MIT\n" +
    `// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/${name} (${commit.slice(0, 12)}). No editar.\n` +
    // Los tipos se revisan en JW DWIN (TypeScript); aquí el JavaScript no los tiene.
    "// @ts-nocheck\n" +
    out;
  writeFileSync(join(OUT, js), text);
  files[js] = createHash("sha256").update(text).digest("hex");
}
writeFileSync(
  join(OUT, "SOURCE.json"),
  JSON.stringify({ repo: "JW-Control/JW_DWIN_Editor", path: "src/emu", commit, dirty, files }, null, 2) + "\n",
);
console.log(`jw-dwin-emu: ${Object.keys(files).length} archivos de ${commit.slice(0, 12)}${dirty ? " (con cambios sin commit)" : ""}`);
