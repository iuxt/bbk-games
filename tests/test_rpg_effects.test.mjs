import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { nativeLibraries } from "../scripts/fmj-combat-versions.mjs";
import { battle, compileReference, editions, extractLibFromGam } from "./fmj-fixtures.mjs";

function actor(ctx, enemy = false) {
    const p = ctx.fighter(enemy ? ctx.Monster : ctx.Player);
    p.fightingSprite = { combatX: 8, combatY: 8, height: 12, width: 12 };
    p.index = 1;
    p.maxHP = p.totalMaxHP = 500;
    p.maxMP = p.totalMaxMP = 300;
    p.attack = p.totalAttack = 180;
    p.defend = p.totalDefend = 160;
    p.speed = p.totalSpeed = p.lingli = p.totalLingli = p.luck = p.totalLuck = 60;
    return p;
}

function equip(ctx, [, type, ...data]) {
    const { GoodsDecorations, GoodsWeapon, GoodsEquipment } = ctx.fmj.goods;
    const item = type === 6 ? new GoodsDecorations() : type === 7 ? new GoodsWeapon() : new GoodsEquipment();
    // Use the GRS stats with a neutral event and unrestricted player mask.
    const buf = new Int8Array(134);
    buf[0] = type;
    buf[3] = 15;
    buf.set(data, 22);
    item.setData_ir89t6$(buf, 0);
    const p = actor(ctx);
    p.mp = p.maxMP;
    p.putOn_sp4jd8$(item);
    const flags = [1, 2, 4, 8, 16].reduce((v, bit) => p.hasAtbuff_za3lpa$(bit) ? v | bit : v, 0);
    return [p.maxHP, p.maxMP, p.attack, p.defend, p.speed, p.lingli, p.luck, flags,
        p.coopMagicIndex, item.mHp & 255, item.mMp & 255, p.mp];
}

function turn(ctx, [, enemy, hp, mp, addHp, addMp, rounds]) {
    const { fmj, sandbox } = ctx;
    const p = actor(ctx, !!enemy);
    p.hp = hp;
    p.mp = mp;
    if (!enemy) {
        const item = new fmj.goods.GoodsDecorations();
        item.mHp = addHp;
        item.mMp = addMp;
        p.equipmentsArray[0] = item;
    }
    if (rounds !== 255) p.beAttackedWithBuff_ila1b3$(fmj.characters.BuffMan.Companion.fromRoundAndMask_vux9f0$(rounds, 8), 0);
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$([p]);
    const { AwardAndPunishPostAction } = fmj.combat.actions;
    new AwardAndPunishPostAction(list, true);
    const before = [p.hp, p.mp];
    new AwardAndPunishPostAction(list, false);
    p.decay();
    return [...before, p.hp, p.isPoisoned ? p.debuff.buffs[3].round : 255];
}

function coop(ctx, [kind, leader, count, roll, all, ...stats]) {
    const { fmj, sandbox } = ctx;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const down = kind === 3 ? stats.shift() : -1;
    const party = [0, 1, 2].map(i => {
        const p = actor(ctx);
        p.speed = p.luck = 0;
        p.lingli = 15 + 5 * i;
        if (kind === 3) {
            if (i === down) p.hp = 0;
            p.attack = stats[2*i];
            if (stats[2*i+1]) p.debuff.buffs[5].value = 20;
            if (all && i === leader) p.setAtbuff_vux9f0$(16, 0);
        } else {
            p.mp = stats[i];
            if (i === leader) {
                // Other packages have different MRS tables. Supply identical parameters to both engines.
                const spell = ctx.spell(stats[4], 0, stats[3]);
                spell.magicAni = new fmj.lib.ResSrs();
                spell.isForAll = !!all;
                p.equippedCoopMagic = () => spell;
            }
        }
        return p;
    });
    const monsters = [0, 1, 2].map(i => {
        const m = ctx.fighter();
        m.fightingSprite = party[i].fightingSprite;
        m.defend = 50 + 8*i;
        m.lingli = 35;
        m.speed = m.luck = 0;
        return m;
    });
    sandbox.sysRandom = () => (roll + 0.1) / fmj.lib.DatLib.Companion.instance.combatVersion.rollCount;
    const action = fmj.combat.actions.ActionCoopMagic.Companion.create_wrs8vq$(
        party[leader], list(party.slice(0, count)), list(monsters), monsters[0]);
    assert.equal(action.isSingleTarget, !all);
    action.preproccess();
    const damage = monsters.map(m => 30000 - m.hp);
    return kind === 3 ? damage : [...party.map(p => p.mp), ...damage];
}

function spellStatus(ctx, [, enemy, luck, roll, flags, immunity, previous]) {
    const p = actor(ctx);
    const m = actor(ctx, true);
    const [src, dst] = enemy ? [m, p] : [p, m];
    dst.hp = 500;
    dst.luck = luck;
    dst.addBuff_vux9f0$(immunity, 0);
    if (previous !== 255) dst.debuff.addBuff_vux9f0$(8, previous);
    const spell = ctx.spell(20, 0);
    spell.mBuff_0 = flags;
    ctx.sandbox.sysRandom = () => (roll + 0.1) / 2001;
    spell.use_qwqr58$(src, dst);
    return [3, 2, 1, 0].map(i => {
        const effect = dst.debuff.buffs[i];
        return effect.value ? effect.round : 255;
    });
}

function cases(lib) {
    const rows = [];
    for (let i = 0x10, j = 0x2000; lib[i] !== 255; i += 3, j += 3) {
        const type = lib[i+1];
        if (lib[i] !== 6 || type < 1 || type > 7) continue;
        const offset = lib[j]*0x4000 + lib.readUInt16LE(j+1);
        rows.push([1, type, ...lib.subarray(offset+22, offset+30)]);
    }
    for (const enemy of [0, 1]) {
        for (const hp of [1, 2, 3, 4, 5, 101, 499, 500]) {
            for (const turns of [0, 1, 2, 5, 255]) rows.push([2, enemy, hp, 295, 0, 10, turns]);
        }
        for (const regen of [1, 30, 251]) rows.push([2, enemy, 105, 50, regen, regen, 3]);
    }
    for (const count of [2, 3]) {
        for (let leader = 0; leader < count; leader++) {
            for (const all of [0, 1]) {
                for (const roll of [0, 50, 80, 181, 399]) {
                    rows.push([3, leader, count, roll, all, -1, 180, 0, 100, 0, 200, 0]);
                    rows.push([3, leader, count, roll, all, -1, 183, 36, 109, 21, 207, 41]);
                }
                if (count === 3 && leader !== 1) rows.push([3, leader, count, 50, all, 1, 180, 0, 100, 0, 200, 0]);
                // 伏魔记 1.3 平安符 / 督化笛，含发起者真气不足时的 16 位减法。
                rows.push([4, leader, count, 50, all, 1, 2, 3, ...(all ? [16, 200] : [6, 50])]);
                rows.push([4, leader, count, 50, all, 100, 60, 30, ...(all ? [16, 200] : [6, 50])]);
            }
        }
    }
    return rows;
}

test("6502 对照装备、饰品恢复、中毒、普通合击与饰品合击", t => {
    const exe = compileReference(t, "effect");
    if (!exe) return;
    const firmware = readFileSync("eebbk/gam4988.data.0").subarray(0x888000, 0x889000);
    const libraries = process.env.FMJ_COMPARE_ALL === "1" ? nativeLibraries() : new Map();
    const games = libraries.size ? [...libraries.keys()] : [...editions.values()];
    const totals = [0, 0, 0, 0, 0];
    for (const name of games) {
        const gam = readFileSync("eebbk/roms/" + name + ".gam");
        const lib = libraries.get(name)?.lib ?? extractLibFromGam(gam);
        const ctx = battle(lib);
        ctx.settings.extendedStats = false; // 6502 对照使用该版本原生上限。
        const rows = cases(lib);
        if (name === "伏魔记-1.3") {
            for (const enemy of [0, 1]) for (const luck of [0, 10, 80]) {
                for (const roll of [0, 10, 11, 60, 61, 89, 90, 181]) {
                    for (const mask of [0, 8, 5]) {
                        rows.push([5, enemy, luck, roll, 0x2f, mask, 3]);
                        rows.push([5, enemy, luck, roll, 0x58, mask, 255]);
                    }
                }
            }
        }
        const input = Buffer.concat([firmware, gam.subarray(0x20000, 0x28000), gam.subarray(0x3c000, 0x44000),
            Buffer.from(rows.map(r => r.join(" ")).join("\n") + "\n")]);
        const ref = spawnSync(exe, [], { input, encoding: "utf8" });
        assert.equal(ref.status, 0, name + " " + ref.stderr);
        const lines = ref.stdout.trim().split("\n");
        assert.equal(lines.length, rows.length);
        const differences = [];
        for (const [i, row] of rows.entries()) {
            const run = [equip, turn, coop, coop, spellStatus][row[0]-1];
            const actual = run(ctx, row).join(" ");
            if (actual !== lines[i]) differences.push([row, actual, lines[i]]);
            totals[row[0]-1]++;
        }
        assert.equal(differences.length, 0, name + " (input, web, 6502) " + JSON.stringify(differences.slice(0, 8)));
    }
    t.diagnostic(games.length + " games, equipment/turn/physical/spell/status cases " + totals.join("/"));
});

function goods(ctx, type, id) {
    const D = ctx.fmj.lib.DatLib;
    return D.Companion.getRes_2et8c9$(D.ResType.GRS, type, id);
}

test("降低真气上限只扣除溢出部分，卸下加真气装备同样生效", () => {
    const ctx = battle();
    const p = actor(ctx);
    p.index = 2;
    const bracelet = goods(ctx, 5, 8);
    assert.equal(bracelet.name, "吸灵镯");
    p.mp = 300;
    p.putOn_sp4jd8$(bracelet, 2);
    assert.deepEqual([p.mp,p.maxMP], [290,290]);
    p.takeOff_6sxnot$(5, 2);
    assert.deepEqual([p.mp,p.maxMP], [290,300]);
    p.mp = 250;
    p.putOn_sp4jd8$(bracelet, 2);
    assert.deepEqual([p.mp,p.maxMP], [250,290]);
    p.takeOff_6sxnot$(5, 2);
    p.putOn_sp4jd8$(goods(ctx, 2, 18), 5);
    p.mp = 350;
    assert.equal(p.mp, 350);
    p.takeOff_6sxnot$(2, 5);
    assert.deepEqual([p.mp,p.maxMP], [300,300]);
});

test("换装预览按进入时的真气计算，取消或背包扣除失败时恢复，确认后才保留扣减", () => {
    const ctx = battle();
    const p = actor(ctx);
    p.index = 2;
    p.mp = 300;
    const old = goods(ctx, 5, 5), next = goods(ctx, 5, 8);
    p.putOn_sp4jd8$(old, 2);
    const { KEY_UP, KEY_DOWN, KEY_CANCEL, KEY_ENTER } = ctx.fmj.Global;
    const open = () => {
        const screen = new ctx.fmj.gamemenu.ScreenChgEquipment({}, p, next, 2);
        screen.popScreen = () => {};
        assert.deepEqual([p.mp,p.maxMP], [290,290]);
        return screen;
    };
    const screen = open();
    screen.onKeyDown_za3lpa$(KEY_UP);
    assert.deepEqual([p.mp,p.maxMP], [300,300]);
    screen.onKeyDown_za3lpa$(KEY_DOWN);
    assert.deepEqual([p.mp,p.maxMP], [290,290]);
    screen.onKeyUp_za3lpa$(KEY_CANCEL);
    assert.deepEqual([p.mp,p.maxMP], [300,300]);
    open().onKeyUp_za3lpa$(KEY_ENTER);
    assert.equal(p.equipmentsArray[2], old);
    assert.deepEqual([p.mp,p.maxMP], [300,300]);
    ctx.Player.Companion.sGoodsList.addGoods_vux9f0$(5, 8);
    open().onKeyUp_za3lpa$(KEY_ENTER);
    assert.equal(p.equipmentsArray[2], next);
    assert.deepEqual([p.mp,p.maxMP], [290,290]);
});

test("嗜血剑的副属性、毒免疫和中毒回合覆盖", () => {
    const ctx = battle();
    const p = actor(ctx);
    p.putOn_sp4jd8$(goods(ctx, 7, 13), 4);
    assert.deepEqual([p.attack, p.defend, p.maxHP, p.lingli, p.luck], [430, 130, 450, 20, 30]);
    p.takeOff_6sxnot$(7, 4);
    assert.deepEqual([p.attack, p.defend, p.maxHP, p.lingli, p.luck], [180, 160, 500, 60, 60]);
    const poison = n => p.beAttackedWithBuff_ila1b3$(ctx.fmj.characters.BuffMan.Companion.fromRoundAndMask_vux9f0$(n, 8), 0);
    p.addBuff_vux9f0$(8, 0);
    poison(4);
    assert.equal(p.isPoisoned, false);
    p.delBuff_za3lpa$(8);
    poison(4);
    poison(1);
    p.decay();
    assert.equal(p.isPoisoned, false);
});

test("双饰品按装备顺序决定合击，7 版存档保留法术号，6 版从装备恢复", () => {
    const ctx = battle();
    const save = ctx.fmj.scene.SaveLoadGame;
    const { ObjectOutputStream, ObjectInputStream } = ctx.sandbox["game.core"].java;
    save.loadPlayers();
    const p = save.getPlayerByIndex_za3lpa$(1);
    p.putOn_sp4jd8$(goods(ctx, 6, 1), 0);
    assert.equal(p.equippedCoopMagic().magicName, "雷咒");
    p.putOn_sp4jd8$(goods(ctx, 6, 14), 1);
    assert.equal(p.equippedCoopMagic().magicName, "百虫欺天");
    const game = {
        playerList: ctx.sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$([p]),
        mainScene: { scriptProcess: { encode_vcd9jg$() {} } },
        vm: { loadScript_vux9f0$: () => null },
    };
    function write() {
        let bytes;
        const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { bytes = buf; }, close() {} });
        save.write_bvlcvx$(game, out);
        out.close();
        return bytes;
    }
    function read(buf) {
        const input = new ObjectInputStream({ readAll: () => buf });
        assert.ok(save.read_r7hctu$(game, input));
        assert.equal(input.cur_0, buf.length);
        return game.playerList.get_za3lpa$(0);
    }
    function writeV7() {
        // This party has no wrapped thresholds. Remove the 32-bit RNG state
        // and the three v8 bytes per player, retaining the v7 co-op fields.
        const current = write();
        assert.equal(current[8], 10);
        const bytes = current.slice(0, -4 - 3 * save.playerDb.size);
        bytes[8] = 7;
        return bytes;
    }
    const bytes = writeV7();
    const restored = read(bytes);
    assert.equal(restored.coopMagicIndex, 11);
    restored.takeOff_6sxnot$(6, 1);
    assert.equal(restored.coopMagicIndex, 0);
    const legacy = bytes.slice(0, -2 * save.playerDb.size);
    // Empty scene, one party member, two-byte magic marker, then version.
    assert.equal(legacy[8], 7);
    legacy[8] = 6;
    const old = read(legacy);
    assert.equal(old.coopMagicIndex, 26);

    // A v6 save with 嗜血剑 worn has defense 10 + 158. The corrected total
    // is -20, displayed as zero. Removing it after another save must restore 10.
    old.takeOff_6sxnot$(7, 4);
    old.putOn_sp4jd8$(goods(ctx, 7, 13), 4);
    old.defend = old.totalDefend = 168;
    const swordSave = writeV7().slice(0, -2 * save.playerDb.size);
    swordSave[8] = 6;
    const migrated = read(swordSave);
    assert.deepEqual([migrated.defend, migrated.totalDefend], [0, -20]);
    const reloaded = read(write());
    assert.deepEqual([reloaded.defend, reloaded.totalDefend], [0, -20]);
    reloaded.takeOff_6sxnot$(7, 4);
    assert.equal(reloaded.defend, 10);
});

test("行动队列中，双饰品在行动前生效一次，行动后扣毒伤再递减", () => {
    const ctx = battle();
    const { fmj, sandbox } = ctx;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const fight = new fmj.combat.Combat({ game: { playerList: list([]) } });
    const p = actor(ctx);
    p.putOn_sp4jd8$(goods(ctx, 6, 11), 0);
    p.putOn_sp4jd8$(goods(ctx, 6, 14), 1);
    p.hp = 101;
    p.mp = 0;
    p.debuff.addBuff_vux9f0$(8, 2);
    fight.mPlayerList_0 = list([p]);
    fight.mMonsterList_0 = list([ctx.fighter()]);
    const action = new fmj.combat.actions.ActionNop(p);
    let before;
    action.preproccess = () => { before = [p.hp, p.mp]; };
    fight.mActionQueue_0.add_11rb$(action);
    const delta = sandbox.typescript.Long.fromInt(100);
    let steps = 0;
    while (fight.mActionExecutor_0.update_s8cxhz$(delta)) assert.ok(++steps < 60);
    assert.deepEqual(before, [131, 40]);
    assert.deepEqual([p.hp, p.mp, p.debuff.buffs[3].round], [99, 40, 1]);
});

test("第二人持督化笛发起群体合击，队友单独结算回复和中毒", () => {
    const ctx = battle();
    const { fmj, sandbox } = ctx;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const partner = actor(ctx);
    const leader = actor(ctx);
    leader.index = 2;
    partner.putOn_sp4jd8$(goods(ctx, 6, 14), 1);
    leader.putOn_sp4jd8$(goods(ctx, 6, 8), 1);
    partner.hp = 101;
    partner.mp = 0;
    partner.speed = 70;
    leader.speed = 30;
    leader.lingli = 20;
    leader.mp = 60;
    const team = list([partner, leader]);
    for (const p of [partner, leader]) {
        p.debuff.addBuff_vux9f0$(8, 2);
        p.fightingSprite.setCombatPos_vux9f0$ = () => {};
    }
    const targets = [actor(ctx, true), actor(ctx, true)];
    targets.forEach(m => { m.lingli = 35; });
    const fight = new fmj.combat.Combat({ game: { playerList: team } });
    fight.mPlayerList_0 = team;
    fight.mMonsterList_0 = list(targets);
    fight.mCurSelActionPlayerIndex_0 = 1;
    fight.generateMonstersActions_0 = () => {};
    sandbox.sysRandom = () => 50.1 / 2001;
    const action = fmj.combat.actions.ActionCoopMagic.Companion.create_wrs8vq$(
        leader, team, fight.mMonsterList_0, targets[0]);
    assert.equal(action.priority, 30);
    assert.equal(action.isSingleTarget, false);
    fight.onActionSelected_wwcj9m$(action);
    const delta = sandbox.typescript.Long.fromInt(100);
    let steps = 0;
    while (fight.mActionExecutor_0.update_s8cxhz$(delta)) assert.ok(++steps < 250);
    assert.deepEqual(targets.map(m => m.hp), [377, 377]);
    assert.deepEqual([partner.hp, partner.mp, partner.debuff.buffs[3].round], [99, 30, 1]);
    assert.deepEqual([leader.hp, leader.mp, leader.debuff.buffs[3].round], [375, 44, 1]);
});
