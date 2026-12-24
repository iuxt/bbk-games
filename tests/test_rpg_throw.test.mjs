import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { nativeLibraries } from "../scripts/fmj-combat-versions.mjs";
import { compileReference, editions, extractLibFromGam, loadEngine, matchedGames, readRpgLib } from "./fmj-fixtures.mjs";

function loadGame(lib) {
    const sandbox = loadEngine(lib);
    sandbox.sysRandom = () => 70.1 / 2001; // status check succeeds
    const { fmj } = sandbox["game.core"];
    const { DatLib } = fmj.lib;
    const { ActionThrowItemOne, ActionThrowItemAll } = fmj.combat.actions;

    function fighter(hp, mp) {
        const c = new fmj.characters.Monster();
        c.maxHP = c.maxMP = 30000;
        c.hp = hp;
        c.mp = mp;
        c.fightingSprite = { combatX: 8, combatY: 8, height: 16 };
        return c;
    }

    function toss(type, id, hp = 30000, mp = 30000) {
        const item = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.GRS, type, id);
        const actor = fighter(100, 100);
        const targets = [fighter(hp, mp), fighter(30000, 30000), fighter(30000, 30000)];
        const action = item.effectAll()
            ? new ActionThrowItemAll(actor, sandbox.typescript.typescript.collections.listOf_i5x0yv$(targets), item)
            : new ActionThrowItemOne(actor, targets[0], item);
        action.preproccess();
        return { actor, targets, item };
    }
    return toss;
}

const toss = loadGame(readRpgLib("fmj_zsb"));

test("伏魔记投掷使用武器属性位，保留群攻和附加状态", () => {
    assert.equal(toss(7, 1).targets[0].hp, 29998, "木剑");
    assert.equal(toss(7, 4).targets[0].hp, 28944, "玄铁剑");
    assert.equal(toss(7, 13).targets[0].hp, 23350, "嗜血剑");
    for (const t of toss(7, 23).targets) {
        assert.equal(t.hp, 20660, "移魂刀");
        assert.ok(t.isConfusing);
    }
    assert.equal(toss(8, 1).targets[0].hp, 29910, "梅花镖");
    assert.ok(toss(8, 13).targets[0].isPoisoned, "青蛇卵");
});

test("罗喉针和石矶珠吸取标称数值，目标生命和真气最低为零", () => {
    const needle = toss(8, 29, 30);
    assert.equal(needle.targets[0].hp, 0);
    assert.equal(needle.targets[0].diff_6taknv$(false).hp, -180);
    assert.equal(needle.actor.hp, 280);
    assert.equal(needle.actor.diff_6taknv$(false).hp, 180);
    const pearl = toss(8, 30, 500, 10);
    assert.equal(pearl.targets[0].mp, 0);
    assert.equal(pearl.targets[0].hp, 500);
    assert.equal(pearl.actor.mp, 350);
});

test("compare RPG actions with the original 6502 throw routine", t => {
    const exe = compileReference(t, "throw");
    if (!exe) return;
    const firmware = readFileSync("eebbk/gam4988.data.0").subarray(0x888000, 0x889000);
    let games = 0, total = 0;
    const native = process.env.FMJ_COMPARE_ALL === "1" ? nativeLibraries() : new Map();
    const pairs = new Map(Array.from(matchedGames(native), ([id, name]) => [name, id]));
    for (const name of native.keys()) if (!pairs.has(name)) pairs.set(name, null);
    for (const [name, id] of pairs) {
        const gam = readFileSync("eebbk/roms/" + name + ".gam");
        const lib = extractLibFromGam(gam);
        const web = id ? readRpgLib(id) : lib;
        // 伏魔记-1.2.lib has one trailing zero after the embedded library.
        if (id === "fmj_rpg") assert.equal(web.at(-1), 0);
        assert.ok(lib.equals(id === "fmj_rpg" ? web.subarray(0, -1) : web), name);
        const items = [];
        for (let i = 0x10, j = 0x2000; lib[i] !== 255; i += 3, j += 3) {
            const type = lib[i + 1];
            if (lib[i] !== 6 || (type !== 7 && type !== 8)) continue;
            const offset = lib[j] * 0x4000 + lib.readUInt16LE(j + 1);
            items.push({ type, index: lib[i + 2], data: lib.subarray(offset + 22, offset + 30) });
        }
        if (editions.has(id)) assert.equal(items.length, 62);
        if (!items.length) continue;
        const throwItem = loadGame(web);
        games++;
        total += items.length;
        const input = Buffer.concat([gam.subarray(0x40000, 0x44000), firmware,
            ...items.flatMap(({ type, data }) => [Buffer.from([type]), data])]);
        const ref = spawnSync(exe, [], { input, encoding: "utf8" });
        assert.equal(ref.status, 0, name + " " + ref.stderr);
        const expected = ref.stdout.trim().split("\n");
        assert.equal(expected.length, items.length);
        items.forEach(({ type, index }, i) => {
            const { actor, targets, item } = throwItem(type, index);
            const loss = targets.flatMap(c => [30000 - c.hp, 30000 - c.mp]);
            assert.deepEqual([...loss, actor.hp - 100, actor.mp - 100],
                expected[i].split(" ").map(Number), name + " " + item.name);
        });
    }
    t.diagnostic(`Compared ${total} throwable items across ${games} games`);
});
