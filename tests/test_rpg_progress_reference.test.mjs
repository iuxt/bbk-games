import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { nativeLibraries } from "../scripts/fmj-combat-versions.mjs";
import { battle, compileReference, editions, extractLibFromGam } from "./fmj-fixtures.mjs";

function player(ctx, hp, Type = ctx.Player) {
    const p = ctx.fighter(Type);
    p.index = 1;
    p.totalMaxHP = p.maxHP = Math.max(500, hp);
    p.totalMaxMP = p.maxMP = hp > 500 ? hp : 300;
    p.hp = hp;
    p.mp = 50;
    p.totalAttack = p.attack = 183;
    p.totalDefend = p.defend = 157;
    p.totalSpeed = p.speed = 63;
    p.totalLingli = p.lingli = 50;
    p.totalLuck = p.luck = 35;
    return p;
}

function stats(p) {
    return [p.maxHP, p.hp, p.maxMP, p.mp, p.attack, p.defend, p.speed, p.lingli, p.luck];
}

function effect(ctx, [kind, type, hp, rounds, ...bytes]) {
    const { fmj } = ctx;
    const p = player(ctx, hp, kind === 5 ? ctx.Monster : ctx.Player);
    if (kind === 5) p.mIQ = 150;
    p.debuff.addBuff_vux9f0$(15, 3);
    const buf = new Int8Array(134);
    buf[0] = type;
    buf[4] = rounds;
    if (kind === 1) {
        const g = fmj.goods;
        const Type = [g.GoodsMedicine, g.GoodsMedicineLife, g.GoodsMedicineChg4Ever, g.GoodsStimulant][type-9];
        const item = new Type();
        buf.set(bytes, 22);
        item.setData_ir89t6$(buf, 0);
        if (item.effectAll()) {
            const list = ctx.sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
            const caster = player(ctx, 200);
            p.fightingSprite = caster.fightingSprite = { combatX: 8, combatY: 8, width: 12, height: 12 };
            new fmj.combat.actions.ActionUseItemAll(caster, list([p, caster]), item).preproccess();
        } else item.eat_xa4yhy$(p);
    } else {
        const m = fmj.magic;
        const Type = [m.MagicAttack, m.MagicEnhance, m.MagicRestore, m.MagicAuxiliary][type-1];
        const spell = new Type();
        buf.set(bytes, 18);
        spell.setOtherData_ir89t6$(buf, 0);
        const caster = ctx.fighter(kind === 5 ? ctx.Player : ctx.Monster);
        caster.speed = 99;
        spell.use_qwqr58$(caster, p);
    }
    return [...(kind === 5 ? [p.mIQ] : []), ...stats(p), p.computedAttack-p.attack, p.computedDefend-p.defend, p.computedSpeed-p.speed,
        ...[5,6,7,3,2,1,0].map(i => {
            const b = p.debuff.buffs[i];
            return b.value ? b.round : 255;
        })];
}

function ai(ctx, [, roll, iq, mp, sealed, living, allies, count, ...params]) {
    const { fmj, sandbox } = ctx;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const fight = new fmj.combat.Combat({});
    const players = [0,1,2].map(i => player(ctx, living & (1<<i) ? 100 : 0));
    const monsters = [0,1,2].map(i => {
        const m = ctx.fighter();
        m.hp = allies & (1<<i) ? 100 : 0;
        return m;
    });
    const m = monsters[0];
    m.mIQ = iq;
    m.mp = mp;
    if (sealed) m.debuff.addBuff_vux9f0$(2, 2);
    const chain = m.magicChain = new fmj.magic.ResMagicChain();
    const spells = Array.from({length: count}, (_,i) => {
        const magic = fmj.magic;
        const [type, cost, group] = params.slice(3*i,3*i+3);
        const Type = [magic.MagicAttack,magic.MagicEnhance,magic.MagicRestore,magic.MagicAuxiliary][type-1];
        const spell = new Type();
        spell.type = type;
        spell.costMp = cost;
        spell.isForAll = !!group;
        return spell;
    });
    chain.mMagics_0 = list(spells);
    chain.learnNum = chain.magicSum_0 = count;
    fight.mPlayerList_0 = list(players);
    fight.mMonsterList_0 = list(monsters);
    const action = fight.monsterAction_78i5a$(m);
    const index = spells.indexOf(action.magic_8be2vx$);
    const team = index < 0 || spells[index].type === 1 ? players : monsters;
    return [index < 0 ? 1 : 2, action.isSingleTarget ? team.indexOf(action.mTarget) : 170, index];
}

function level(ctx, [, roll, start, xp, award, count, ...bytes]) {
    const p = player(ctx, 100);
    const chain = new ctx.fmj.characters.ResLevelupChain();
    chain.setData_ir89t6$(Int8Array.from([2,1,count,255,...bytes]), 0);
    p.levelupChain = chain;
    p.level = start;
    p.currentExp = xp;
    ctx.fmj.combat.CombatRules.recover_s1xwjw$(p, 15+roll%10);
    p.gainVictoryExp_za3lpa$(award);
    return [...stats(p), p.levelCode, p.currentExp, p.nextExp];
}

function scriptVM(ctx, p) {
    const mainScene = { getPlayer_za3lpa$: id => id === p.index ? p : null };
    const vm = new ctx.fmj.script.ScriptVM({game:{mainScene}});
    return (opcode, type, value) => {
        const args = Int8Array.from([1,0,type,0,value,value>>8,1,0,2,0]);
        let branch = 0;
        vm.instructions_0[opcode](args,0).run_fhed9o$({gotoAddress_za3lpa$(addr) { branch = addr; }});
        return branch;
    };
}

function attribute(ctx, [,add,type,value]) {
    const p = player(ctx,100);
    p.level = 3;
    p.currentExp = 100;
    p.levelupChain = new ctx.fmj.characters.ResLevelupChain();
    p.levelupChain.maxLevel = 60;
    scriptVM(ctx,p)(59+add,type,value);
    return [...stats(p), p.levelCode, p.currentExp, ...[9,10,11,12,13,14].map(t=>p.scriptAttribute_za3lpa$(t))];
}

// Mirrors a three-slot battle, using the actual spell record and action code.
// Enemy rolls stay below the automatic-defense threshold. Guard is explicit.
function cast(ctx, [, enemy, target, guard, miss, roll, step, ...bytes]) {
    const { sandbox, fmj, fighter, Player, Monster } = ctx;
    const range = fmj.lib.DatLib.Companion.instance.combatVersion.rollCount;
    let calls = 0;
    sandbox.sysRandom = () => (roll + calls++ * step + 0.1) / range;
    ctx.settings.allowMiss = !!miss;
    function actor(Type, hp, mp, speed, lingli) {
        const c = fighter(Type);
        c.maxHP = c.maxMP = 999;
        Object.assign(c, { hp, mp, speed, lingli, fightingSprite: {combatX: 8,combatY: 8,width: 12,height: 12} });
        return c;
    }
    const src = actor(enemy ? Monster : Player, 100, 300, 30, 15);
    const team = [0,1,2].map(i => {
        const c = actor(enemy ? Player : Monster, ...bytes.slice(26+4*i,30+4*i));
        c.isDefending = !!(guard & (1 << i));
        return c;
    });
    // Feed the same MRS record as the native command. Disable animation lookup
    // so malformed SRS images in some mods do not affect this arithmetic test.
    const spell = new fmj.magic.MagicAttack();
    const record = new Int8Array(112);
    record.set(bytes.slice(0,26));
    record[5] = 0;
    spell.setData_ir89t6$(record, 0);
    const { ActionMagicAttackOne, ActionMagicAttackAll } = fmj.combat.actions;
    const list = sandbox.typescript.typescript.collections.listOf_i5x0yv$(team);
    const action = target === 170 ? new ActionMagicAttackAll(src, list, spell) :
        new ActionMagicAttackOne(src, team[target], spell, list);
    action.preproccess();
    return [src,...team].flatMap(c => [c.hp,c.mp]);
}

function castCases(lib, off) {
    const spell = lib.subarray(off,off+26);
    const rows = [];
    // Slot one is deliberately near death. Compare remaining HP and MP on
    // both sides, including misses and attack spells that absorb resources.
    const slots = [900,800,20,35, 65,20,50,20, 280,55,30,48];
    for (const enemy of [0,1]) {
        for (const [index,guard,miss,roll] of [[0,0,0,50],[1,2,1,50],[2,5,1,11],[0,0,1,0]]) {
            const target = spell[3] & 128 ? 170 : index;
            rows.push([7,enemy,target,enemy ? guard : 0,miss,roll,0,...spell,...slots]);
        }
    }
    // Distinct rolls verify that even single-target casts advance through
    // occupied slots in order, skipping an empty first slot.
    const target = spell[3] & 128 ? 170 : 2;
    rows.push([7,0,target,0,0,1,17,...spell,...slots]);
    rows.push([7,0,target,0,0,1,17,...spell,0,0,...slots.slice(2)]);
    if (target !== 170 && spell.readInt16LE(18) < 0) {
        // 单体吸血还会累计未选中的阵位，单独检查各位置主动防御的影响。
        for (const index of [0,1,2]) for (const guard of [0,1,2,4,7]) {
            rows.push([7,1,index,guard,0,50,0,...spell,900,300,20,20,900,300,20,20,900,300,20,20]);
        }
    }
    return rows;
}

test("赤壁之战的诱惑计入非目标队员的主动防御，不额外判定自动防御", () => {
    const lib = readFileSync("rpg/roms/赤壁之战 乱世枭雄.lib");
    const ctx = battle(lib);
    let off;
    for (let i=16,j=8192; lib[i]!==255; i+=3,j+=3) {
        if (lib[i]===4 && lib[i+1]===1 && lib[i+2]===18) off = lib[j]*16384 + lib.readUInt16LE(j+1);
    }
    assert.ok(off);
    const row = [7,1,0,2,0,50,0,...lib.subarray(off,off+26),900,300,20,20,900,300,20,20,900,300,20,20];
    const damage = ctx.fmj.combat.actions.CalcDamage;
    let calls = 0;
    damage.roll = () => { calls++; return 50; };
    assert.deepEqual(cast(ctx,row), [183,370,870,270,900,300,900,300]);
    assert.equal(calls, 1);
});

function cases(lib, name) {
    const rows = [];
    for (let i=16,j=8192; lib[i]!==255; i+=3,j+=3) {
        const type = lib[i+1], off = lib[j]*16384 + lib.readUInt16LE(j+1);
        // Some mods point an attack index to a different type (e.g. an enhancement).
        if (lib[i] === 4 && type === 1 && lib[off] === 1) rows.push(...castCases(lib, off));
        if (lib[i] === 6 && type>=9 && type<=12) {
            for (const hp of type===10 ? [0,100,490] : [100,490]) {
                rows.push([1,type,hp,lib[off+4],...lib.subarray(off+22,off+30)]);
            }
        } else if (lib[i] === 4 && type>=2 && type<=4) {
            for (const kind of [2,5]) for (const hp of [0,100,490]) {
                rows.push([kind,type,hp,0,...lib.subarray(off+18,off+26)]);
            }
        }
    }
    rows.push([1,11,975,0,120,120,120,120,120,120,0,120],
        [1,11,490,0,255,255,255,255,255,255,0,255], [1,12,0,3,0,0,0,30,0,0,16,0],
        [1,9,0,0,60,0,40,0,0,0,24,0], [1,11,100,0,138,138,138,138,138,138,0,138],
        [1,10,0,0,0,200,0,0,0,0,0,0], [2,1,100,0,0,0,0,0,20,40,56,10]);
    for (const r of [0,1,2,29,30,31,50,51,52,98,99,100,181,399]) {
        for (const [iq, mp, seal, living, allies] of [[70,10,0,5,5],[50,50,0,3,7],[100,50,1,6,3],[100,100,0,7,1]]) {
            rows.push([3,r,iq,mp,seal,living,allies,4,1,10,0,3,5,0,1,50,1,2,15,1]);
        }
        rows.push([3,r,100,10,0,5,5,0]);
        rows.push([3,r,100,50,0,5,3,3,4,10,0,2,10,0,3,10,1]);
    }
    // Small deterministic MLR, plus genuine character records in the integration test.
    const chain = Buffer.alloc(20*6);
    for (let i=0;i<6;i++) {
        [150+11*i,150+11*i,100+9*i,100+9*i,33+i,32+i,1,10*(i+1)].forEach((n,j) => chain.writeUInt16LE(n,20*i+2*j));
        chain.set([28+i,20+i,24+i,1],20*i+16);
    }
    for (const r of [0,8,50,181]) {
        for (const [lv,xp,award] of [[1,0,10],[1,0,11],[1,0,30],[1,0,31],[1,0,100],[1,65530,10],[3,20,51],[6,40,20]]) {
            rows.push([4,r,lv,xp,award,6,...chain]);
        }
    }
    // The terminal transition has no table gain. With roll 0 it never reads
    // an undefined remainder from the native division-by-zero path.
    rows.push([4,0,6,40,80,6,...chain]);
    for (let i=16,j=8192; lib[i]!==255; i+=3,j+=3) {
        if (lib[i]!==12 || lib[i+1]!==2) continue;
        const off = lib[j]*16384 + lib.readUInt16LE(j+1);
        const count = lib[off+2];
        if (count<2 || count>120) continue;
        const table = lib.subarray(off+4,off+4+count*20);
        if (name === "伏魔记-1.3" && lib[i+2] === 1) {
            for (const reward of [100,400,5000,65535]) rows.push([4,50,1,0,reward,count,...table]);
        }
        const exp = table.readUInt16LE(14);
        rows.push([4,0,1,0,exp,count,...table]);
        rows.push([4,0,1,0,Math.min(65535,exp+1),count,...table]);
    }
    // 1.0 的第二个程序页没有这两个属性指令入口。
    if (name !== "伏魔记-1.0") {
        for (const add of [0,1]) for (let type=0;type<(add ? 12 : 17);type++) {
            for (const value of [0,10,-1,-200,1000]) rows.push([6,add,type,value]);
        }
    }
    return rows;
}

test("6502 对照药品、攻击与辅助法术、临时属性、怪物选招选人、升级和剧情属性指令", t => {
    const exe = compileReference(t, "progress");
    if (!exe) return;
    const firmware = readFileSync("eebbk/gam4988.data.0").subarray(0x888000,0x88a000);
    const libs = process.env.FMJ_COMPARE_ALL === "1" ? nativeLibraries() : new Map();
    const games = libs.size ? [...libs.keys()] : [...editions.values()];
    const totals = [0,0,0,0,0,0,0];
    for (const name of games) {
        const gam = readFileSync("eebbk/roms/"+name+".gam");
        const lib = libs.get(name)?.lib ?? extractLibFromGam(gam);
        const ctx = battle(lib);
        ctx.settings.extendedStats = false; // 6502 对照使用该版本原生上限。
        const rows = cases(lib, name);
        const input = Buffer.concat([firmware,gam.subarray(0x8000,0xc000),gam.subarray(0x20000,0x44000),
            Buffer.from(rows.map(row => row.join(" ")).join("\n")+"\n")]);
        const result = spawnSync(exe,[],{input,encoding:"utf8"});
        assert.equal(result.status,0,name+" "+result.stderr);
        const expected = result.stdout.trim().split("\n");
        assert.equal(expected.length,rows.length);
        const errors = [];
        const range = ctx.fmj.lib.DatLib.Companion.instance.combatVersion.rollCount;
        for (const [i,row] of rows.entries()) {
            ctx.sandbox.sysRandom = () => (([3,4].includes(row[0]) ? row[1] : 50) + 0.1)/range;
            const actual = [effect,effect,ai,level,effect,attribute,cast][row[0]-1](ctx,row).join(" ");
            if (actual!==expected[i]) errors.push([row.slice(0,12),actual,expected[i]]);
            totals[row[0]-1]++;
        }
        assert.equal(errors.length,0,name+" (input/web/6502) "+JSON.stringify(errors.slice(0,6)));
    }
    t.diagnostic(games.length+" games, medicine/player effects/AI/levels/monster effects/script attributes/casts "+totals.join("/"));
});

test("战斗外佛光普照只扣一份真气，真气不足时全队保持原状", () => {
    const ctx = battle();
    const { fmj, sandbox } = ctx;
    const D = fmj.lib.DatLib;
    const magic = D.Companion.getRes_2et8c9$(D.ResType.MRS,3,7);
    assert.equal(magic.magicName, "佛光普照");
    const party = [player(ctx,100),player(ctx,200),player(ctx,0)];
    const game = { playerList: sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$(party) };
    const screen = new fmj.gamemenu.ScreenUseMagic({ game },magic,party[0]);
    screen.popScreen = () => {};
    for (const mp of [39,40]) {
        party[0].mp = mp;
        screen.onKeyUp_za3lpa$(fmj.Global.KEY_ENTER);
        assert.deepEqual(party.map(p => p.hp), mp===39 ? [100,200,0] : [460,500,0]);
        assert.equal(party[0].mp,mp===39 ? 39 : 0);
    }
});

test("柳清风的真实升级表，门槛相等、跨级、学会的法术与随机成长", () => {
    const ctx = battle();
    const save = ctx.fmj.scene.SaveLoadGame;
    save.loadPlayers();
    const p = save.getPlayerByIndex_za3lpa$(1);
    ctx.sandbox.sysRandom = () => 50.1/2001;
    const before = [p.maxHP,p.maxMP,p.attack,p.defend];
    p.currentExp = 0;
    assert.equal(p.gainVictoryExp_za3lpa$(15),false);
    assert.equal(p.level,1);
    assert.equal(p.gainVictoryExp_za3lpa$(85),true);
    assert.deepEqual([p.level,p.currentExp,p.nextExp,p.magicChain.learnNum],[3,60,90,2]);
    assert.deepEqual([p.maxHP,p.maxMP,p.attack,p.defend], before.map((n,i)=>n+[21,21,10,6][i]));
    assert.deepEqual([p.hp,p.mp],[p.maxHP,p.maxMP]);
});

test("战斗中生龙活虎丹按原版加攻，到期清除，简化模式仍使用药品百分比", () => {
    const ctx = battle();
    const D = ctx.fmj.lib.DatLib;
    const item = D.Companion.getRes_2et8c9$(D.ResType.GRS,12,1);
    const p = player(ctx,100);
    item.eat_xa4yhy$(p);
    assert.equal(p.computedAttack,366);
    p.decay();
    p.decay();
    assert.equal(p.computedAttack,366);
    p.decay();
    assert.equal(p.computedAttack,183);
    ctx.settings.useOriginalDamageFormula = false;
    item.eat_xa4yhy$(p);
    assert.equal(p.computedAttack,274);
});

test("满级再次越过经验门槛后，存档保留原版标记，界面仍显示最高等级", () => {
    const ctx = battle();
    const { ObjectOutputStream, ObjectInputStream } = ctx.sandbox["game.core"].java;
    const save = ctx.fmj.scene.SaveLoadGame;
    save.loadPlayers();
    const p = save.getPlayerByIndex_za3lpa$(1);
    p.level = p.levelupChain.maxLevel;
    p.currentExp = p.nextExp;
    assert.equal(p.gainVictoryExp_za3lpa$(1), true);
    let bytes;
    const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { bytes = buf; }, close() {} });
    p.encode_vcd9jg$(out);
    out.close();
    const input = new ObjectInputStream({ readAll: () => bytes });
    input.version = 7;
    const q = new ctx.Player();
    q.decode_setnfj$(input);
    assert.deepEqual([q.level, q.levelCode, q.nextExp], [p.levelupChain.maxLevel, 0xf3, 0]);
    assert.equal(q.gainVictoryExp_za3lpa$(1), false);
});

function roundTripV8(ctx, p) {
    const save = ctx.fmj.scene.SaveLoadGame;
    const { ObjectOutputStream, ObjectInputStream } = ctx.sandbox["game.core"].java;
    const game = {
        playerList: ctx.sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$([p]),
        mainScene: { scriptProcess: { encode_vcd9jg$() {} } },
        vm: { loadScript_vux9f0$: () => null },
    };
    let bytes;
    const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { bytes = buf; }, close() {} });
    save.write_bvlcvx$(game, out);
    out.close();
    assert.equal(bytes[8], 11);
    // Omit the v11 save flag and map timer, and the v9 RNG word.
    bytes = bytes.slice(0, -3 - 4);
    bytes[8] = 8;
    const input = new ObjectInputStream({ readAll: () => bytes });
    assert.equal(save.read_r7hctu$(game, input),true);
    assert.equal(input.cur_0,bytes.length);
    return game.playerList;
}

test("单次跨越 25 级时，偏移回绕后的门槛可存取，下一次正常升级后恢复查表", () => {
    const ctx = battle();
    const save = ctx.fmj.scene.SaveLoadGame;
    save.loadPlayers();
    const p = save.getPlayerByIndex_za3lpa$(1);
    ctx.sandbox.sysRandom = () => 50.1/2001;
    p.currentExp = 0;
    p.gainVictoryExp_za3lpa$(65535);
    assert.deepEqual([p.level,p.currentExp,p.nextExp], [26,58420,1574]);
    const q = roundTripV8(ctx, p).get_za3lpa$(0);
    assert.deepEqual([q.level,q.currentExp,q.nextExp], [26,58420,1574]);
    assert.equal(q.gainVictoryExp_za3lpa$(1),true);
    assert.equal(q.nextExp,q.levelupChain.getNextLevelExp_za3lpa$(q.level));
});

test("脚本读写异常回合、免疫、合击和每回合回复，读档后战斗继续生效", () => {
    const ctx = battle();
    const save = ctx.fmj.scene.SaveLoadGame;
    save.loadPlayers();
    const p = save.getPlayerByIndex_za3lpa$(1);
    const run = scriptVM(ctx,p);
    for (const [type,value] of [[9,4],[10,2],[11,8],[12,1],[13,31],[14,21]]) {
        run(59,type,value);
        assert.equal(run(58,type,value),0);
        assert.equal(run(58,type,value+1),1);
        assert.equal(run(58,type,value-1),2);
    }
    run(60,9,-1);
    ctx.settings.extendedStats = true;
    run(59,3,150);
    const team = roundTripV8(ctx, p);
    const q = team.get_za3lpa$(0);
    assert.deepEqual([3,9,10,11,12,13,14].map(t=>q.scriptAttribute_za3lpa$(t)), [150,3,2,8,1,31,21]);
    assert.equal(q.hasBuff_za3lpa$(2),true);
    assert.equal(q.hasAtbuff_za3lpa$(8),true);
    assert.equal(q.equippedCoopMagic().magicName,"飞剑斩");
    q.hp = 10;
    q.mp = 10;
    new ctx.fmj.combat.actions.AwardAndPunishPostAction(team,true);
    assert.deepEqual([q.hp,q.mp],[41,31]);
    scriptVM(ctx,q)(60,3,0);
    assert.equal(q.speed,150);
    ctx.settings.extendedStats = false;
    scriptVM(ctx,q)(60,3,0);
    assert.equal(q.speed,99);
});

test("同一存档每次读取都换种子，保留后面的剧情变量并沿用原版随机算法", () => {
    const { fmj, sandbox } = battle();
    const { ObjectOutputStream, ObjectInputStream } = sandbox["game.core"].java;
    const rng = fmj.combat.CombatRandom;
    const save = fmj.scene.SaveLoadGame;
    const scripts = fmj.script.ScriptResources;
    const game = {
        playerList: sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$([]),
        mainScene: { scriptProcess: { encode_vcd9jg$() {} } },
        vm: { loadScript_vux9f0$: () => null },
    };
    save.loadPlayers();
    for (const state of [0, 3295386429, 0xffffffff]) {
        rng.restore(state);
        scripts.setVariable_vux9f0$(239, 0xbeef);
        let bytes;
        const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { bytes = buf; }, close() {} });
        save.write_bvlcvx$(game, out);
        scripts.write_vcd9jg$(out);
        out.close();
        assert.equal(bytes[6], 11);
        for (const [seed, expected] of [[1, [830, 507]], [3295386429, [1788, 376]]]) {
            sandbox.sysRandom = () => seed / 2 ** 32;
            scripts.setVariable_vux9f0$(239, 0);
            const input = new ObjectInputStream({ readAll: () => bytes });
            assert.ok(save.read_r7hctu$(game, input));
            scripts.read_setnfj$(input);
            assert.equal(input.cur_0, bytes.length);
            assert.equal(scripts.getVariable_za3lpa$(239), 0xbeef);
            assert.deepEqual([rng.state >>> 0, rng.calls], [seed, 0]);
            assert.deepEqual([rng.next(), rng.next()], expected);
        }
    }
});
