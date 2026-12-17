import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script } from "node:vm";
import { createHash } from "node:crypto";
import { nativeLibraries } from "../scripts/fmj-combat-versions.mjs";

export const { extractLibFromGam } = globalThis.BBKSimulator;
const engine = new Script(readFileSync("rpg/core.js", "utf8"));
export const editions = new Map([
    ["fmj_zsb", "伏魔记-1.3"],
    ["fmj_wmb", "伏魔记完美版1.0"],
    ["fmj_rpg", "伏魔记-1.2"],
]);

// The extended run pairs games by library content, including renamed titles.
export function matchedGames(libraries) {
    const games = new Map(editions);
    if (process.env.FMJ_COMPARE_ALL !== "1") return games;
    const hash = bytes => createHash("sha256").update(bytes).digest("hex");
    const native = new Map();
    for (const [id, { lib }] of libraries ?? nativeLibraries()) {
        native.set(hash(lib), id);
    }
    for (const { id } of JSON.parse(readFileSync("rpg/roms/catalog.json"))) {
        const name = native.get(hash(readFileSync("rpg/roms/" + id + ".lib")));
        if (name && !games.has(id)) games.set(id, name);
    }
    return games;
}

export function loadEngine(lib) {
    const sandbox = {
        BBKRomHex: lib.toString("hex"),
        localStorage: { getItem: () => null, setItem() {} },
        document: { addEventListener() {}, body: {} },
        setInterval: () => 1,
        setTimeout: () => 1,
    };
    sandbox.window = sandbox;
    engine.runInNewContext(sandbox);
    const { fmj } = sandbox["game.core"];
    // Existing isolated tests override sysRandom to supply specific rolls.
    // Otherwise use the game's actual 32-bit stream, including for full battles.
    const host = sandbox.sysRandom;
    const damage = fmj.combat.actions.CalcDamage;
    const roll = damage.roll.bind(damage);
    damage.roll = () => sandbox.sysRandom === host ? roll() :
        Math.floor(sandbox.sysRandom() * fmj.lib.DatLib.Companion.instance.combatVersion.rollCount);
    return sandbox;
}

export function compileReference(t, routine) {
    const dir = mkdtempSync(join(tmpdir(), "fmj-native-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const exe = join(dir, "reference");
    const cc = spawnSync("cc", [`tests/fmj_${routine}_reference.c`, "-o", exe], { encoding: "utf8" });
    if (cc.error?.code === "ENOENT") return t.skip("Native comparison needs a C compiler");
    assert.equal(cc.status, 0, cc.stderr);
    return exe;
}

export function battle(lib = readFileSync("rpg/roms/fmj_zsb.lib")) {
    const sandbox = loadEngine(lib);
    const { fmj } = sandbox["game.core"];
    const { Player, Monster } = fmj.characters;

    function fighter(Type = Monster) {
        const c = new Type();
        c.maxHP = c.maxMP = 30000;
        c.hp = c.mp = 30000;
        return c;
    }

    function spell(hp, mp, cost = 0) {
        const magic = new fmj.magic.MagicAttack();
        magic.mHp_0 = hp;
        magic.mMp_0 = mp;
        magic.costMp = cost;
        return magic;
    }

    return { sandbox, fmj, fighter, spell, settings: fmj.config.GameSettings, Player, Monster };
}
