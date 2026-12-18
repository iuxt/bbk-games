import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { battle, compileReference, extractLibFromGam } from "./fmj-fixtures.mjs";

function recordOffset(lib, resource, type, id) {
    for (let i = 16, j = 8192; lib[i] !== 255; i += 3, j += 3) {
        if (lib[i] === resource && lib[i + 1] === type && lib[i + 2] === id) {
            return lib[j] * 16384 + lib.readUInt16LE(j + 1);
        }
    }
    assert.fail(`missing resource ${resource}/${type}/${id}`);
}

function hashLcd(buffer) {
    let hash = 2166136261;
    for (let offset = 0; offset < buffer.length; offset += 8) {
        let bits = 0;
        for (let i = 0; i < 8; i++) {
            if (buffer[offset + i].a > 0 && buffer[offset + i].r === 0) bits |= 128 >> i;
        }
        hash = Math.imul(hash ^ bits, 16777619);
    }
    return hash >>> 0;
}

function render(ctx, spell, targetsPlayers, slot) {
    const { fmj, sandbox, fighter, Player, Monster } = ctx;
    const { graphics } = sandbox["game.core"];
    const { ActionMagicAttackAll, ActionMagicAttackOne } = fmj.combat.actions;
    const attacker = fighter(targetsPlayers ? Monster : Player);
    const targets = Array.from({length: 3}, () => fighter(targetsPlayers ? Player : Monster));
    // Arbitrary sprite sizes and positions. Only the native slot should affect the spell.
    for (const c of [attacker, ...targets]) c.fightingSprite = {combatX: 8, combatY: 8, width: 16, height: 20};
    const team = sandbox.typescript.typescript.collections.listOf_i5x0yv$(targets);
    const action = slot === 170 ? new ActionMagicAttackAll(attacker, team, spell) :
        new ActionMagicAttackOne(attacker, targets[slot], spell, team);
    action.preproccess();
    const animation = spell.magicAni;
    const canvas = graphics.Canvas_init();
    // Advance only the SRS clock, with the action in its normal effect phase.
    action.mState_0 = 2;
    const trace = [animation.spellX_0, animation.spellY_0];
    const delta = sandbox.typescript.Long.fromInt(20);
    do {
        canvas.drawColor_we4i00$(graphics.Color.Companion.WHITE);
        action.draw_9in0vv$(canvas);
        trace.push(hashLcd(canvas.buffer));
        assert.ok(trace.length < 1000);
    } while (animation.updateNativeSpell_8e33dg$(delta));
    return trace;
}

test("伏魔记 1.3 攻击法术逐帧对照 6502 特效坐标、图层与像素", t => {
    const exe = compileReference(t, "animation");
    if (!exe) return;
    const fw = readFileSync("eebbk/gam4988.data.0");
    const gam = readFileSync("eebbk/roms/伏魔记-1.3.gam");
    const lib = extractLibFromGam(gam);
    const ctx = battle(lib);
    const { DatLib } = ctx.fmj.lib;
    const input = [fw.subarray(0x888000, 0x88a000), gam.subarray(0xc000, 0x10000),
        gam.subarray(0x18000, 0x1c000), fw.subarray(0x898000, 0x89c000),
        gam.subarray(0x28000, 0x2c000)];
    const scenarios = [];
    const ids = [1, 2, 3, 4, 7, 11, 20, 26, 39];
    if (process.env.FMJ_COMPARE_ALL === "1") {
        ids.length = 0;
        for (let i = 16, j = 8192; lib[i] !== 255; i += 3, j += 3) {
            const offset = lib[j] * 16384 + lib.readUInt16LE(j + 1);
            if (lib[i] === 4 && lib[i + 1] === 1 && lib[offset] === 1) ids.push(lib[i + 2]);
        }
    }
    for (const id of ids) {
        const spell = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, 1, id);
        const offset = recordOffset(lib, 5, 2, spell.magicAni.index);
        const page = Buffer.alloc(0x3000);
        lib.copy(page, 0, offset, offset + page.length);
        for (const targetsPlayers of [false, true]) {
            for (const slot of spell.isForAll ? [170] : [0, 1, 2]) {
                input.push(Buffer.from([targetsPlayers ? 1 : 2, slot]), page);
                scenarios.push({ spell, targetsPlayers, slot, id });
            }
        }
    }
    const result = spawnSync(exe, [], {input: Buffer.concat(input), encoding: "utf8"});
    assert.equal(result.status, 0, result.stderr);
    const rows = result.stdout.trim().split("\n");
    assert.equal(rows.length, scenarios.length);
    let ticks = 0;
    for (const [i, {spell, targetsPlayers, slot, id}] of scenarios.entries()) {
        const expected = rows[i].split(" ").map(Number);
        const actual = render(ctx, spell, targetsPlayers, slot);
        const label = `spell ${id}, ${targetsPlayers ? "enemy" : "player"}, slot ${slot}`;
        assert.deepEqual(actual.slice(0, 2), expected.slice(0, 2), label + " offset");
        assert.equal(actual.length, expected.length, label + " ticks");
        for (let tick = 0; tick < expected.length-2; tick++) {
            assert.equal(actual[tick+2], expected[tick+2], label + " tick " + tick);
        }
        ticks += expected.length - 2;
    }
    t.diagnostic(`${scenarios.length} casts, ${ticks} SRS ticks`);
});
