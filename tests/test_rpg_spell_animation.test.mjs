import test from "node:test";
import { nativeLibraries } from "../scripts/fmj-combat-versions.mjs";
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
    return -1;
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

function render(ctx, spell, targetsPlayers, slot, count = 3) {
    const { fmj, sandbox, fighter, Player, Monster } = ctx;
    const actions = fmj.combat.actions;
    const help = spell.type >= 2 && spell.type <= 4;
    const One = help ? actions.ActionMagicHelpOne : actions.ActionMagicAttackOne;
    const All = help ? actions.ActionMagicHelpAll : actions.ActionMagicAttackAll;
    const attacker = fighter(targetsPlayers === help ? Player : Monster);
    const targets = Array.from({length: count}, () => fighter(targetsPlayers ? Player : Monster));
    // Arbitrary sprite sizes and positions. Only the native slot should affect the spell.
    for (const c of [attacker, ...targets]) c.fightingSprite = {combatX: 8, combatY: 8, width: 16, height: 20};
    const team = sandbox.typescript.typescript.collections.listOf_i5x0yv$(targets);
    const action = slot === 170 ? new All(attacker, team, spell) :
        new One(attacker, targets[slot], spell, team);
    action.preproccess();
    return traceAction(ctx, action, spell.magicAni);
}

function traceAction({fmj, sandbox}, action, animation) {
    const { graphics } = sandbox["game.core"];
    const actions = fmj.combat.actions;
    const canvas = graphics.Canvas_init();
    // Advance only the SRS clock, with the action in its normal effect phase.
    if (action instanceof actions.ActionMagicHelpAll) action.state_0 = 2;
    else action.mState_0 = 2;
    const trace = [animation.spellX_0, animation.spellY_0];
    const delta = sandbox.typescript.Long.fromInt(20);
    do {
        canvas.drawColor_we4i00$(graphics.Color.Companion.WHITE);
        action.draw_9in0vv$(canvas);
        trace.push(hashLcd(canvas.buffer));
        assert.ok(trace.length < 1000);
    } while (animation.update_s8cxhz$(delta));
    return trace;
}

// 全库诊断时把无法运行的原生场景单独列出，避免一张坏图中断其余游戏的检查。
function referenceRows(exe, input, start, end, audit) {
    const data = [...input.slice(0, 6), ...input.slice(6 + 2 * start, 6 + 2 * end)];
    const result = spawnSync(exe, [], {input: Buffer.concat(data), encoding: "utf8",
        maxBuffer: 10_000_000, timeout: 30_000});
    if (result.status === 0) return result.stdout.trim().split("\n");
    if (!audit) assert.fail(result.error?.message || result.stderr || "6502 stopped");
    if (end - start === 1) return [null];
    const mid = (start + end) >>> 1;
    return [...referenceRows(exe, input, start, mid, audit), ...referenceRows(exe, input, mid, end, audit)];
}

function compareSpells(t, name, selected, otherActions = false, audit = null) {
    const exe = audit?.exe ?? compileReference(t, "animation");
    if (!exe) return;
    const fw = readFileSync("eebbk/gam4988.data.0");
    const gam = readFileSync(`eebbk/roms/${name}.gam`);
    const lib = extractLibFromGam(gam);
    const ctx = battle(lib);
    const { DatLib } = ctx.fmj.lib;
    const input = [fw.subarray(0x888000, 0x88a000), gam.subarray(0xc000, 0x10000),
        gam.subarray(0x18000, 0x1c000), fw.subarray(0x898000, 0x89c000),
        gam.subarray(0x28000, 0x2c000), gam.subarray(0x24000, 0x28000)];
    const scenarios = [];
    const ids = name === "仙剑三" ? [[1,1], [1,5], [1,6], [3,5]] :
        [[1,1], [1,4], [1,5], [1,26], [3,1], [3,7]];
    if (name === "伏魔记-1.3") ids.push([1,2], [1,3], [1,7], [1,11], [1,20], [1,39],
        [2,1], [2,3], [4,1], [5,1]);
    if (audit || (name === "伏魔记-1.3" && process.env.FMJ_COMPARE_ALL === "1")) {
        ids.length = 0;
        for (let i = 16, j = 8192; lib[i] !== 255; i += 3, j += 3) {
            const offset = lib[j] * 16384 + lib.readUInt16LE(j + 1);
            if (lib[i] !== 4) continue;
            if (lib[i + 1] === lib[offset]) ids.push([lib[i + 1], lib[i + 2]]);
            else if (audit) audit.wrongType++;
        }
    }
    for (const [type, id] of selected ?? ids) {
        const spell = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, type, id);
        // 缺失特效会生成 index=0 的空对象，不能把它与库里的 0 号特效比较。
        const magic = recordOffset(lib, 4, type, id);
        assert.ok(magic >= 0);
        const effect = lib[magic + 5];
        const offset = recordOffset(lib, 5, 2, effect);
        if (audit && offset < 0) {
            audit.missing++;
            t.diagnostic(`${name} ${type}/${id} missing SRS ${effect}`);
            continue;
        }
        assert.ok(offset >= 0, "missing SRS " + effect);
        const page = Buffer.alloc(0x4000);
        lib.copy(page, 0, offset, offset + page.length);
        for (const targetsPlayers of type === 5 ? [false] : [false, true]) {
            const castByPlayer = targetsPlayers === (type >= 2 && type <= 4);
            for (const slot of spell.isForAll ? [170] : [0, 1, 2]) {
                input.push(Buffer.from([targetsPlayers ? 1 : 2, slot, Number(castByPlayer)]), page);
                scenarios.push({ spell, targetsPlayers, slot, id });
            }
        }
    }
    if (otherActions) {
        const {fighter, Player, sandbox, fmj} = ctx;
        const list = sandbox.typescript.typescript.collections.listOf_i5x0yv$;
        const {ActionCoopMagic, ActionThrowItemOne, ActionThrowItemAll} = fmj.combat.actions;
        function add(action, slot, actor, label) {
            action.preproccess();
            const animation = action.mAni_0;
            const offset = recordOffset(lib, 5, 2, animation.index);
            assert.ok(offset >= 0);
            const page = Buffer.alloc(0x4000);
            lib.copy(page, 0, offset, offset + page.length);
            input.push(Buffer.from([2, slot, actor ? actor + 1 : 0]), page);
            scenarios.push({action, animation, slot, label});
        }
        for (const slot of [0, 1, 2, 170]) {
            const party = [1,2,3].map(index => {
                const p = fighter(Player);
                p.index = index;
                if (slot === 170) p.setAtbuff_vux9f0$(16, 0);
                return p;
            });
            const enemies = [fighter(), fighter(), fighter()];
            for (const c of [...party, ...enemies]) c.fightingSprite = {combatX: 8, combatY: 8, width: 16, height: 20};
            for (const leader of party) {
                add(ActionCoopMagic.Companion.create_wrs8vq$(leader, list(party), list(enemies),
                    enemies[slot] ?? enemies[0]), slot, leader.index, "普通合击 " + leader.index);
            }
            for (const id of slot === 170 ? [7] : [1, 9]) {
                const item = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.GRS, 8, id);
                add(item.effectAll() ? new ActionThrowItemAll(party[0], list(enemies), item) :
                    new ActionThrowItemOne(party[0], enemies[slot], item, list(enemies)), slot, 0, "暗器 " + id);
            }
        }
    }
    if (audit && !scenarios.length) {
        audit.empty++;
        return;
    }
    const rows = referenceRows(exe, input, 0, scenarios.length, audit);
    assert.equal(rows.length, scenarios.length);
    let ticks = 0;
    for (const [i, {spell, targetsPlayers, slot, id, action, animation, label: title}] of scenarios.entries()) {
        if (audit && !rows[i]) {
            audit.stopped++;
            t.diagnostic(`${name} ${spell.type}/${id} ${targetsPlayers}/${slot} native stopped`);
            continue;
        }
        const expected = rows[i].split(" ").map(Number);
        const actual = action ? traceAction(ctx, action, animation) : render(ctx, spell, targetsPlayers, slot);
        const label = action ? title + " slot " + slot : `spell ${spell.type}/${id} ${spell.magicName}, target ${targetsPlayers ? "player" : "enemy"}, slot ${slot}`;
        if (audit) {
            const diff = actual.findIndex((v, j) => v !== expected[j]);
            if (diff !== -1 || actual.length !== expected.length) {
                audit.different++;
                t.diagnostic(name + " " + label + (actual.length !== expected.length ? " length" : " mismatch at " + diff));
                continue;
            }
            audit.matched++;
            audit.ticks += expected.length - 2;
            continue;
        }
        assert.deepEqual(actual.slice(0, 2), expected.slice(0, 2), label + " offset");
        assert.equal(actual.length, expected.length, label + " ticks");
        for (let tick = 0; tick < expected.length-2; tick++) {
            assert.equal(actual[tick+2], expected[tick+2], label + " tick " + tick);
        }
        if (spell?.magicName === "佛光普照" && targetsPlayers) {
            for (const count of [1, 2]) {
                assert.deepEqual(render(ctx, spell, true, slot, count), expected, label + " party size " + count);
            }
        }
        ticks += expected.length - 2;
    }
    if (!audit) t.diagnostic(`${scenarios.length} casts, ${ticks} SRS ticks`);
}

// 可选的全库审计，输出缺图、差异和原生执行失败清单。常规用例仍逐像素严格断言。
if (process.env.FMJ_SCAN_ANIMATIONS === "1") {
    test("全库法术动画扫描", t => {
        const exe = compileReference(t, "animation");
        if (!exe) return;
        const counts = {empty:0, wrongType:0, missing:0, stopped:0, different:0, matched:0, ticks:0};
        const audit = {exe, ...counts};
        const libraries = nativeLibraries();
        for (const name of libraries.keys()) compareSpells(t, name, undefined, false, audit);
        const {exe: _, ...results} = audit;
        t.diagnostic(JSON.stringify({games:libraries.size, ...results}));
        assert.ok(audit.matched >= 24306 && audit.different <= 110 && audit.stopped <= 3);
        assert.ok(audit.missing <= 105 && audit.wrongType <= 11);
    });
}

for (const name of ["伏魔记-1.3", "伏魔记-1.2", "伏魔记-1.0", "伏魔记完美版1.0", "仙剑三", "伏魔记怀旧终曲v1.0(原版精修)"]) {
    test(name + " 法术逐帧对照 6502 施法指令、坐标与像素", t => compareSpells(t, name));
}

for (const name of ["伏魔记-1.3", "伏魔记-1.2", "伏魔记完美版1.0"]) {
    test(name + " 普通合击按发起角色选特效，单体和群体暗器按阵位播放", t => compareSpells(t, name, [], true));
}

for (const [name, spells] of [
    ["武林新传", [[1,5]]], // 雷电术，帧表末尾填零
    ["仙剑奇侠传四回梦游仙", [[1,45],[1,71]]], // 结束帧超出帧表
    ["新仙剑奇侠传", [[1,6],[1,18]]], // 屏幕外坐标、右端点回绕
    ["魔法学院", [[1,21]]], // 炸裂龙卷超过 12 KiB
    ["七剑", [[1,1],[1,3],[1,4],[1,5],[1,6]]], // 纵向点阵
    ["英雄坛", [[1,26],[1,31]]],
]) {
    test(name + " 特殊帧表和屏幕边界逐帧对照", t => compareSpells(t, name, spells));
}

test("单体辅助改选目标后按原队列取阵位，伤害公式不影响落点", () => {
    const { fmj, fighter, Player, sandbox, settings } = battle();
    const { DatLib } = fmj.lib;
    const spell = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, 3, 1);
    const players = Array.from({length: 3}, () => fighter(Player));
    for (const p of players) p.fightingSprite = {combatX: 8, combatY: 8, width: 16, height: 20};
    players[0].hp = 0;
    const team = sandbox.typescript.typescript.collections.listOf_i5x0yv$(players);
    for (const original of [false, true]) {
        settings.useOriginalDamageFormula = original;
        const action = new fmj.combat.actions.ActionMagicHelpOne(players[1], players[0], spell, team);
        action.setTarget_qpjxya$(players[2]);
        action.preproccess();
        assert.deepEqual([spell.magicAni.spellX_0, spell.magicAni.spellY_0], [68, -10]);
    }
});

test("合击法术按目标阵位平移，屏幕特效保留原坐标", () => {
    const { fmj, fighter, Player, sandbox } = battle();
    const list = sandbox.typescript.typescript.collections.listOf_i5x0yv$;
    const party = [fighter(Player), fighter(Player)];
    const enemies = [fighter(), fighter(), fighter()];
    for (const c of [...party, ...enemies]) c.fightingSprite = {combatX: 8, combatY: 8, width: 16, height: 20};
    for (const [id, x, y] of [[1, 22, -39], [4, -20, -38], [5, 0, 0], [26, 0, 0]]) {
        party[0].coopMagicIndex = id;
        const action = fmj.combat.actions.ActionCoopMagic.Companion.create_wrs8vq$(
            party[0], list(party), list(enemies), enemies[2]);
        action.preproccess();
        assert.deepEqual([action.mAni_0.spellX_0, action.mAni_0.spellY_0], [x, y], "spell " + id);
    }
});
