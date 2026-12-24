import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { nativeLibraries, versionOf } from "../scripts/fmj-combat-versions.mjs";
import { battle, compileReference, extractLibFromGam, matchedGames, readRpgLib } from "./fmj-fixtures.mjs";

function cases(lib) {
    const rows = [];
    const spells = [[200, 200], [63, 64], [0, 90], [75, 0], [-101, -200],
        [300, -50], [400, 512], [1, 1], [8000, 4096], [121, 4]];
    // Include actual attack spells from this library.
    for (let i = 0x10, j = 0x2000; lib[i] !== 255; i += 3, j += 3) {
        if (lib[i] !== 4 || lib[i + 1] !== 1) continue;
        const off = lib[j] * 0x4000 + lib.readUInt16LE(j + 1);
        spells.push([lib.readInt16LE(off + 18), lib.readInt16LE(off + 20)]);
    }
    for (const enemy of [0, 1]) {
        for (const guard of enemy ? [0, 1] : [0]) {
            for (const miss of [0, 1]) {
                for (const r of [0, 9, 10, 39, 40, 50, 60, 93, 181, 1999, 2000]) {
                    rows.push([0, enemy, 180, 50, 0, 0, 15, 35, 30, 20, guard, miss, r]);
                    rows.push([1, enemy, 0, 0, 200, 200, 15, 35, 30, 20, guard, miss, r]);
                }
            }
            for (const [atk, def] of [[0, 0], [3, 7], [4, 8], [15, 50], [16, 9], [5, 999], [999, 99]]) {
                for (const r of [0, 71, 1998]) rows.push([0, enemy, atk, def, 0, 0, 0, 0, 90, 10, guard, 0, r]);
            }
            for (const [hp, mp] of spells) {
                for (const [sp, sm] of [[15, 35], [0, 90], [90, 0], [3, 100]]) {
                    rows.push([1, enemy, 0, 0, hp, mp, sp, sm, 30, 20, guard, 1, 181]);
                }
            }
        }
    }
    return rows;
}

function execute(ctx, [magic, enemy, atk, def, hp, mp, sp, sm, vp, vm, guard, miss, roll]) {
    const { sandbox, settings, fighter, Player, spell } = ctx;
    const p = fighter(Player), m = fighter();
    const [src, dst] = enemy ? [m, p] : [p, m];
    // The isolated native damage routine runs after automatic defense.
    let checkGuard = enemy && !guard;
    sandbox.sysRandom = () => {
        if (checkGuard) {
            checkGuard = false;
            return 0;
        }
        return (roll + 0.1) / ctx.fmj.lib.DatLib.Companion.instance.combatVersion.rollCount;
    };
    settings.allowMiss = !!miss;
    p.speed = vp;
    m.speed = vm;
    p.lingli = sp;
    m.lingli = sm;
    p.isDefending = !!guard;
    src.attack = atk;
    dst.defend = def;
    dst.backupStatus();
    if (magic) spell(hp, mp).use_qwqr58$(src, dst);
    else src.attack_6u7vdj$(dst);
    if (dst.missed) return [!magic || hp ? 65535 : 0, magic && mp ? 65535 : 0];
    return [-dst.diff_6taknv$(false).hp, 30000 - dst.mp];
}

test("compare attacks and spells in both directions with the 6502 combat routines", t => {
    const exe = compileReference(t, "combat");
    if (!exe) return;
    const firmware = readFileSync("eebbk/gam4988.data.0").subarray(0x888000, 0x889000);
    let total = 0;
    const libraries = process.env.FMJ_COMPARE_ALL === "1" ? nativeLibraries() : new Map();
    const games = new Map(Array.from(matchedGames(libraries), ([id, name]) => [name, id]));
    for (const name of libraries.keys()) if (!games.has(name)) games.set(name, null);
    for (const [name, id] of games) {
        const gam = readFileSync("eebbk/roms/" + name + ".gam");
        const lib = libraries.get(name)?.lib ?? extractLibFromGam(gam);
        const ctx = battle(id ? readRpgLib(id) : lib);
        const version = versionOf(gam);
        assert.equal(ctx.fmj.lib.DatLib.Companion.instance.combatVersion.name, version, name);
        const rows = cases(lib).filter(r => version !== "V10" || r.at(-1) <= 400);
        const input = Buffer.concat([firmware, gam.subarray(0x24000, 0x28000), gam.subarray(0x3c000, 0x44000),
            Buffer.from(rows.map(r => r.join(" ")).join("\n") + "\n")]);
        const ref = spawnSync(exe, [], { input, encoding: "utf8" });
        assert.equal(ref.status, 0, name + " " + ref.stderr);
        const lines = ref.stdout.trim().split("\n");
        assert.equal(lines.length, rows.length);
        const differences = [];
        for (const [i, row] of rows.entries()) {
            const actual = execute(ctx, row).join(" ");
            if (actual !== lines[i]) differences.push([row, actual, lines[i]]);
        }
        assert.equal(differences.length, 0, name + " (input, web, 6502) " + JSON.stringify(differences.slice(0, 10)));
        total += rows.length;
    }
    t.diagnostic(games.size + " games, " + total + " attacks and casts");
});

test("伏魔记 1.3 自动防御、异常状态、逃跑、掉落与胜利恢复对照", t => {
    const exe = compileReference(t, "round");
    if (!exe) return;
    const gam = readFileSync("eebbk/roms/伏魔记-1.3.gam");
    const rows = [];
    for (const roll of [0, 1, 20, 60, 61, 89, 90, 91, 99, 100, 181, 1999, 2000]) {
        for (const luck of [0, 20, 60, 99]) {
            for (const defend of [0, 1]) {
                rows.push([roll, luck, 27, 10, 40, 3850, 370, defend]);
                rows.push([roll, luck, 50, luck, 50, 0, 0, defend]);
                rows.push([roll, luck, 90, 99, 25, 1, 0, defend]);
            }
        }
    }
    const input = Buffer.concat([readFileSync("eebbk/gam4988.data.0").subarray(0x888000, 0x889000),
        gam.subarray(0x24000, 0x28000), gam.subarray(0x2c000, 0x30000), gam.subarray(0x3c000, 0x44000),
        Buffer.from(rows.map(r => r.join(" ")).join("\n") + "\n")]);
    const ref = spawnSync(exe, [], { input, encoding: "utf8" });
    assert.equal(ref.status, 0, ref.stderr);
    const expected = ref.stdout.trim().split("\n");
    const { sandbox, fmj, Player, fighter } = battle();
    const rules = fmj.combat.CombatRules;
    for (const [i, row] of rows.entries()) {
        const [roll, luck, speed, mluck, mspeed, hp, mp, defend] = row;
        sandbox.sysRandom = () => (roll + 0.1) / 2001;
        const p = fighter(Player), m = fighter();
        Object.assign(p, { luck, speed, maxHP: 5000, maxMP: 900, hp, mp, isDefending: !!defend });
        Object.assign(m, { luck: mluck, speed: mspeed });
        const status = rules.inflictsStatus_vux9f0$(luck, roll);
        const auto = !defend && rules.guarded_qwqr58$(m, p);
        const escape = rules.canEscape_9pwmed$(p, m, roll);
        const drop = rules.dropsLoot_tjonv8$(luck, mluck, 0, roll);
        rules.recover_s1xwjw$(p, 15 + roll % 10);
        assert.equal([+status, +auto, +escape, +drop, p.hp, p.mp].join(" "), expected[i], row.join(" "));
    }
    t.diagnostic(rows.length + " round decisions");
});

test("monster uses the original spell index before checking MP, without a second hit check", () => {
    const { fmj, sandbox, fighter, spell } = battle();
    const caster = fighter(), cheap = spell(20, 0, 1), costly = spell(80, 0, 50);
    caster.mIQ = 30;
    caster.mp = 10;
    const chain = caster.magicChain = new fmj.magic.ResMagicChain();
    chain.mMagics_0 = sandbox.typescript.typescript.collections.listOf_i5x0yv$([cheap, costly]);
    chain.learnNum = chain.magicSum_0 = 2;
    const choose = n => fmj.combat.CombatRules.monsterMagic_x0u6i5$(caster, n);
    assert.equal(choose(68), null);
    assert.equal(choose(70), cheap);
    assert.equal(choose(71), null);
    caster.mp = 50;
    assert.equal(choose(71), costly);
});

test("defense starts before a faster attacker and ends with the round", () => {
    const { fmj, sandbox, fighter, Player } = battle();
    const p = fighter(Player), m = fighter();
    const { ActionDefend, MonsterTurn, ActionMagicHelpOne } = fmj.combat.actions;
    const { mutableListOf_i5x0yv$: list } = sandbox.typescript.typescript.collections;
    p.speed = 25;
    m.speed = 35;
    const enemy = new MonsterTurn(m);
    const ctx = { mPlayerList_0: list([p]), mActionQueue_0: list([new ActionDefend(p), enemy]) };
    const { sortActionQueue_0, updateFighterState_0 } = fmj.combat.Combat.prototype;
    sortActionQueue_0.call(ctx);
    assert.equal(ctx.mActionQueue_0.get_za3lpa$(0), enemy);
    assert.ok(p.isDefending);
    updateFighterState_0.call(ctx);
    assert.equal(p.isDefending, false);
    const restore = new fmj.magic.MagicRestore();
    restore.type = 3;
    assert.equal(new ActionMagicHelpOne(p, p, restore).priority, 37);
});

test("纵向存储的七剑法术动画与伏魔记共用图像逐像素一致", () => {
    const seven = extractLibFromGam(readFileSync("eebbk/roms/七剑.gam"));
    const get = ctx => {
        const { DatLib } = ctx.fmj.lib;
        return DatLib.Companion.getRes_2et8c9$(DatLib.ResType.SRS, 2, 2).mImage_0;
    };
    const a = get(battle(seven)), b = get(battle());
    assert.equal(a.length, 8);
    const pixels = img => Array.from(img.mBitmaps_0[0].buffer, ({ r, g, b, a }) => [r, g, b, a]);
    for (const [i, img] of a.entries()) {
        assert.deepEqual(pixels(img), pixels(b[i]));
    }
});

test("飞剑斩使用资源库的威力和消耗，未命中仍扣真气", () => {
    const { fmj, sandbox, fighter, Player, settings } = battle();
    const { DatLib } = fmj.lib;
    const slash = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, 1, 1);
    const p = fighter(Player), m = fighter();
    settings.allowMiss = true;
    p.lingli = 15;
    m.lingli = 35;
    sandbox.sysRandom = () => 50.1 / 2001;
    slash.use_qwqr58$(p, m);
    assert.equal(m.hp, 30000 - 58);
    assert.equal(p.mp, 30000 - 8);
    sandbox.sysRandom = () => 0;
    slash.use_qwqr58$(p, m);
    assert.ok(m.missed);
    assert.equal(m.hp, 30000 - 58);
    assert.equal(p.mp, 30000 - 16);
});

test("monster decides on its own turn, using current MP and the slower player's guard", () => {
    const { fmj, fighter, Player, sandbox } = battle();
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const { DatLib } = fmj.lib;
    const slash = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, 1, 1);
    for (const mp of [8, 7]) {
        const p = fighter(Player), m = fighter();
        for (const c of [p, m]) c.fightingSprite = { combatX: 8, combatY: 8, height: 16 };
        Object.assign(p, { speed: 10, defend: 50, lingli: 15 });
        Object.assign(m, { speed: 30, attack: 180, lingli: 35, mIQ: 70 });
        const chain = m.magicChain = new fmj.magic.ResMagicChain();
        chain.mMagics_0 = list([slash]);
        chain.learnNum = chain.magicSum_0 = 1;
        const fight = new fmj.combat.Combat({});
        fight.mPlayerList_0 = list([p]);
        fight.mMonsterList_0 = list([m]);
        fight.mActionQueue_0.add_11rb$(new fmj.combat.actions.ActionDefend(p));
        sandbox.sysRandom = () => 51.1 / 2001;
        fight.generateMonstersActions_0();
        fight.sortActionQueue_0();
        m.mp = mp;
        fight.mActionExecutor_0.update_s8cxhz$(0);
        assert.equal(p.hp, 30000 - (mp === 8 ? 72 : 14));
        assert.equal(m.mp, mp === 8 ? 0 : 7);
    }
});

test("十一个内置异版 LIB 和对应 GAM 一样固定判定闪避", () => {
    const variants = {
        xj_lxfj: "仙剑奇侠传二之虎啸飞剑", tm_xzb: "屠魔",
        hazx: "黑暗之心", hlsg: "混战三国", jmfy: "将门风云", mrcs: "末日传说",
        qj: "七剑", rxcq: "热血传奇", wd: "问道", yskyj: "异时空游记",
        yskyj2: "异时空游记2-纵横之旅",
    };
    for (const [id, name] of Object.entries(variants)) {
        const gam = readFileSync("eebbk/roms/" + name + ".gam");
        const ctx = battle(readRpgLib(id));
        assert.equal(versionOf(gam), "FIXED_MISS", name);
        assert.equal(ctx.fmj.lib.DatLib.Companion.instance.combatVersion.name, versionOf(gam), name);
        const attack = [0, 0, 180, 50, 0, 0, 15, 35, 30, 20, 0, 0];
        assert.deepEqual(execute(ctx, [...attack, 9]), [65535, 0], name);
        assert.deepEqual(execute(ctx, [...attack, 40]), [70, 0], name);
    }
});
