import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { battle, compileReference, extractLibFromGam, loadEngine, readRpgLib } from "./fmj-fixtures.mjs";

function record(lib, kind, type, id, size) {
    for (let i=16, j=8192; lib[i]!==255; i+=3,j+=3) {
        if (lib[i]!==kind || lib[i+1]!==type || lib[i+2]!==id) continue;
        const start = lib[j]*16384 + lib.readUInt16LE(j+1);
        return lib.subarray(start, start+size);
    }
    assert.fail("missing record "+[kind,type,id]);
}

function replay(ctx, id, [seed, partySize, enemyCount, iq, miss, mode], type = 1) {
    const { fmj, sandbox, settings, Player, Monster } = ctx;
    const { Combat, CombatRandom: rng, actions } = fmj.combat;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const { DatLib } = fmj.lib;
    const spell = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, type, id);
    const team = Array.from({length:partySize}, (_,i) => {
        const p = new Player();
        Object.assign(p, {maxHP:999,hp:790,maxMP:300,mp:mode===3 ? 30 : 250,attack:180,defend:50,
            speed:40-10*i,lingli:15,luck:35,levelupChain:new fmj.characters.ResLevelupChain()});
        return p;
    });
    const foes = Array.from({length:enemyCount}, (_,i) => {
        const m = new Monster();
        Object.assign(m, {maxHP:360,hp:360,maxMP:100,mp:100,attack:150,defend:50,
            speed:mode===3 ? 55 : 35-10*i,lingli:35,luck:25,mIQ:iq});
        const chain = m.magicChain = new fmj.magic.ResMagicChain();
        chain.mMagics_0 = list([spell]);
        chain.learnNum = chain.magicSum_0 = 1;
        if (type===5) m.mCarryGoods1_0.set([8,1,1]);
        if (mode===2) m.mCarryGoods2_0.set([8,1,1]);
        return m;
    });
    for (const c of [...team,...foes]) c.fightingSprite = {combatX:8,combatY:8,height:12,width:12};
    const party = list(team);
    const fight = new Combat({game:{playerList:party}});
    fight.mPlayerList_0 = party;
    fight.mMonsterList_0 = list(foes);
    fight.pendingDrops_0 = list([...foes]);
    const exec = fight.mActionExecutor_0;
    const rows = [], rolls = [];
    function snapshot(result) {
        const stats = [team,foes].flatMap(side => [0,1,2].flatMap(i =>
            [side[i]?.hp ?? 0, side===foes && !side[i]?.isAlive ? 0 : side[i]?.mp ?? 0]));
        rows.push(rolls.splice(0).join(" ")+" | "+[result,rng.calls,rng.state>>>0,...stats].join(" "));
    }
    settings.allowMiss = !!miss;
    rng.restore(seed);
    const next = rng.next.bind(rng);
    rng.next = () => {const roll=next(); rolls.push(roll); return roll;};
    for (let r=0; r<60; r++) {
        for (const [i,p] of team.entries()) {
            if (!p.isAlive) continue;
            let action;
            if (mode===2 && r===0) {
                const item = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.GRS,8,17);
                action = new actions.ActionThrowItemOne(p,foes[0],item);
            } else if ((mode===1 || mode===3) && r%3===0 && p.mp>=spell.costMp) {
                action = spell.isForAll ? new actions.ActionMagicAttackAll(p,fight.mMonsterList_0,spell) :
                    new actions.ActionMagicAttackOne(p,foes.find(m=>m.isAlive),spell,fight.mMonsterList_0);
            } else if (mode===1 && r%3===1 && i===0) action = new actions.ActionDefend(p);
            else action = new actions.ActionPhysicalAttackOne(p,foes[0]);
            fight.mActionQueue_0.add_11rb$(action);
        }
        fight.generateMonstersActions_0();
        fight.sortActionQueue_0();
        // Skip animation frames only. Run the real action queue, including AI,
        // pre-action checks, damage, poison, drops and cancellation after a kill.
        for (let steps=0; exec.update_s8cxhz$(sandbox.typescript.Long.fromInt(100)); steps++) {
            assert.ok(steps<200);
            const a = exec.mCurrentAction_0;
            if (a && !exec.mIsNewAction_0) a.update_s8cxhz$ = () => false;
        }
        const result = foes.every(m=>!m.isAlive) ? 1 : team.some(p=>p.isAlive) ? 0 : 2;
        snapshot(result);
        if (result===1) {
            fight.mCombatState_0 = fight.mCombatState_0.constructor.valueOf_61zpoe$("PerformAction");
            fight.update_s8cxhz$(0);
            snapshot(4);
        }
        if (result) break;
    }
    delete rng.next;
    return rows;
}

test("RPG 每次启动用浏览器随机数初始化完整的 32 位种子", () => {
    const lib = readRpgLib("fmj_zsb");
    for (const seed of [1, 0x89abcdef]) {
        const sandbox = loadEngine(lib, () => seed / 2 ** 32);
        const rng = sandbox["game.core"].fmj.combat.CombatRandom;
        assert.deepEqual([rng.state >>> 0, rng.calls], [seed, 0]);
    }
});

test("伏魔记 1.3 从指定种子连续对照 6502 整场战斗", t => {
    const exe = compileReference(t, "battle");
    if (!exe) return;
    const rom = readFileSync("eebbk/gam4988.data.0");
    const gam = readFileSync("eebbk/roms/伏魔记-1.3.gam");
    const lib = extractLibFromGam(gam);
    const ctx = battle(lib);
    const rng = ctx.fmj.combat.CombatRandom;
    // The emulator exports an unsigned word. Resume at the end of the
    // first physical round for seed 1, including the high bit.
    rng.restore(3295386429);
    assert.deepEqual([rng.next(), rng.next(), rng.calls], [1788, 376, 2]);
    let battles=0, rounds=0, rolls=0;
    for (const [type,id] of [[1,1],[1,4],[1,11],[1,39],[5,1]]) {
        const cases = [];
        const seeds = process.env.FMJ_COMPARE_ALL === "1" ? Array.from({length:60}, (_,i)=>i) : [1,0,17,59,22,35];
        for (const seed of seeds) {
            if (type===5) {
                // 妙手空空，目标携带一件物品，首位阵亡后继续偷取。
                cases.push([seed,1,1,0,0,1],[seed,2,2,0,1,1],[seed,3,3,0,1,1]);
                continue;
            }
            if (id===39) {
                // 双方都选噬灵蛇咒。怪物先手，玩家仅有 30 点真气。
                cases.push([seed,1,1,99,0,3],[seed,3,3,60,1,3]);
                continue;
            }
            // Player and enemy counts, enemy IQ, dodge flag and command pattern.
            // 0 attacks, 1 alternates spell/defend/attack, 2 opens with 毒铁菱.
            for (const team of [[1,1,60,1,1],[2,2,60,1,1],[3,3,60,1,1],
                                [1,2,100,0,1],[3,2,90,0,1],[2,3,100,1,0]]) cases.push([seed,...team]);
            if (id===1) cases.push([seed,1,1,0,0,0],[seed,2,2,0,1,2]);
        }
        const input = Buffer.concat([rom.subarray(0x888000,0x88a000),rom.subarray(0x8a0000,0x8a4000),
            gam.subarray(0x20000,0x44000),record(lib,4,type,id,26),record(lib,6,8,17,30),
            Buffer.from(cases.map(c=>c.join(" ")).join("\n")+"\n")]);
        const result=spawnSync(exe,[],{input,encoding:"utf8"});
        assert.equal(result.status,0,result.stderr);
        const expected=result.stdout.split("end\n");
        assert.equal(expected.length,cases.length+1);
        for (const [i,c] of cases.entries()) {
            const actual = replay(ctx,id,c,type);
            const native = expected[i].trim().split("\n").map(s=>s.trim());
            assert.deepEqual(actual,native,"spell "+type+"/"+id+" case "+c);
            assert.match(actual.at(-1), /\| [24] /, "battle must reach defeat or victory recovery");
            battles++;
            rounds+=actual.length-Number(actual.at(-1).includes("| 4 "));
            rolls+=ctx.fmj.combat.CombatRandom.calls;
        }
    }
    t.diagnostic(battles+" battles, "+rounds+" rounds, "+rolls+" RNG calls");
});
