// Generate the cases inside CombatVersion.identify from the local native packages.
// The web engine only sees the extracted library, so key by its contents.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import "../rpg/app.js";

export function versionOf(gam) {
    if (gam[0x265b4] === 0x18) return gam[0x3c1] === 0x86 ? "V12" : "V10";
    if (gam[0x265b4] === 0xa0) return gam[0x266ae] === 100 ? "PERFECT" : "FIXED_MISS";
    if (gam[0x265b4] === 0xad) {
        if (gam[0x42910] !== 7) return "V13";
        return gam[0x223da] === 127 ? "FINAL_127" : "FINAL";
    }
    throw new Error("Unrecognized combat routine");
}

export function nativeLibraries() {
    const games = new Map();
    for (const { id } of JSON.parse(readFileSync("eebbk/roms/catalog.json"))) {
        const gam = readFileSync("eebbk/roms/" + id + ".gam");
        let lib;
        try {
            lib = BBKSimulator.extractLibFromGam(gam);
        } catch {
            continue;
        }
        games.set(id, { lib, version: versionOf(gam) });
    }
    return games;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const groups = new Map();
    for (const { lib, version } of nativeLibraries().values()) {
        if (version === "V13") continue;
        const hash = lib.reduce((h, byte) => Math.imul(h ^ byte, 16777619), -2128831035);
        if (!groups.has(version)) groups.set(version, []);
        groups.get(version).push(hash);
    }
    for (const [version, hashes] of groups) {
        const lines = [];
        for (let i = 0; i < hashes.length; i += 6) lines.push(hashes.slice(i, i + 6).join(", "));
        console.log("                " + lines.join(",\n                ") + " -> " + version);
    }
}
