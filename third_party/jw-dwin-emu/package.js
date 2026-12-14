// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/package.ts (9376157a9eee). No editar.
// @ts-nocheck
// Paquete de pantalla (formato "jwdwin-screen/1"): lo que necesita un simulador para
// emular una pantalla sin leer el proyecto DGUS. Lo exporta JW DWIN ("Exportar para
// JWPLC Sim") y lo carga la pieza «Pantalla DWIN» de jwplc-sim.
//
// Es un JSON con las páginas y sus controles ya interpretados, la memoria inicial
// (22_Config.bin), las fuentes 0# que usan los controles y las imágenes (fondos e iconos
// de los .icl) como JPEG o PNG en base64. No lleva los .tft ni los .icl.
export const SCREEN_PACKAGE_FORMAT = "jwdwin-screen/1";
/** Extensión sugerida del archivo. */
export const SCREEN_PACKAGE_EXT = ".jwdwin.json";
export const backgroundKey = (pageId) => `bg:${pageId}`;
export const iconKey = (file, id) => `icl:${file}:${id}`;
// --- base64 sin Node ni DOM ---
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = (() => {
    const t = new Int16Array(128).fill(-1);
    for (let i = 0; i < B64.length; i++)
        t[B64.charCodeAt(i)] = i;
    return t;
})();
export function encodeBase64(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
        out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
        out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
        out += i + 2 < bytes.length ? B64[n & 63] : "=";
    }
    return out;
}
export function decodeBase64(text) {
    const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
    const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
    let o = 0;
    for (let i = 0; i < clean.length; i += 4) {
        const v = [0, 1, 2, 3].map((k) => (i + k < clean.length ? B64_INDEX[clean.charCodeAt(i + k)] : 0));
        const n = (v[0] << 18) | (v[1] << 12) | (v[2] << 6) | v[3];
        if (o < out.length)
            out[o++] = (n >> 16) & 0xff;
        if (o < out.length)
            out[o++] = (n >> 8) & 0xff;
        if (o < out.length)
            out[o++] = n & 0xff;
    }
    return out;
}
// --- lectura ---
/** Revisa la forma del paquete; lanza un error en español si no sirve. */
export function parseScreenPackage(data) {
    const pkg = (typeof data === "string" ? JSON.parse(data) : data);
    if (!pkg || typeof pkg !== "object")
        throw new Error("El paquete de pantalla no es un objeto JSON");
    if (pkg.format !== SCREEN_PACKAGE_FORMAT) {
        throw new Error(`Formato de paquete desconocido: ${String(pkg.format)} (se espera ${SCREEN_PACKAGE_FORMAT})`);
    }
    const w = pkg.screen?.width, h = pkg.screen?.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0)
        throw new Error("El paquete no tiene el tamaño de la pantalla");
    if (!Array.isArray(pkg.pages))
        throw new Error("El paquete no tiene páginas");
    for (const p of pkg.pages) {
        if (!Number.isInteger(p?.id) || !Array.isArray(p?.controls))
            throw new Error("Página inválida en el paquete");
    }
    return {
        format: SCREEN_PACKAGE_FORMAT,
        name: String(pkg.name ?? ""),
        exportedAt: String(pkg.exportedAt ?? ""),
        screen: { width: w, height: h },
        link: pkg.link ?? null,
        startPage: Number.isInteger(pkg.startPage) ? pkg.startPage : 0,
        pages: pkg.pages,
        config22: typeof pkg.config22 === "string" ? pkg.config22 : "",
        fonts: pkg.fonts ?? {},
        images: pkg.images ?? {}
    };
}
/** Páginas del paquete como las del proyecto, para DwinEmulator. */
export function packagePages(pkg) {
    return pkg.pages.map((p) => ({
        id: p.id,
        name: p.name,
        background: p.background ?? "",
        backgroundPath: null,
        inProject: true,
        compiled: true,
        staleCompile: false,
        sourceHash: null,
        controls: p.controls.map((c) => ({ ...c, sourceType: "" }))
    }));
}
export function packageConfig22(pkg) {
    return pkg.config22 ? decodeBase64(pkg.config22) : undefined;
}
export function packageFonts(pkg) {
    const fonts = new Map();
    for (const [id, data] of Object.entries(pkg.fonts))
        fonts.set(Number(id), decodeBase64(data));
    return fonts;
}
