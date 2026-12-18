import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { battle, compileReference, extractLibFromGam } from "./fmj-fixtures.mjs";

function loadScript(fmj, code, timerEvent = 0) {
    const header = 3 + timerEvent*2;
    const gut = new fmj.lib.ResGut();
    const record = Buffer.alloc(24 + header + code.length);
    record.writeUInt16LE(header + code.length, 24);
    record[26] = timerEvent;
    if (timerEvent) record.writeUInt16LE(header, 27 + 2*(timerEvent-1));
    record.set(code, 24+header);
    gut.setData_ir89t6$(new Int8Array(record), 0);
    return fmj.game.vm.loadGut_0(gut);
}

function replay(ctx, seed) {
    const { fmj, sandbox } = ctx;
    const { mainScene: scene, playerList } = fmj.game;
    const rng = fmj.combat.CombatRandom;
    const delta = sandbox.typescript.Long.fromInt(450);
    const { NPC, Player, WalkingSprite, Direction, Character } = fmj.characters;
    const player = new Player();
    player.setPosInMap_vux9f0$(11, 11);
    playerList.clear();
    playerList.add_11rb$(player);
    const blocked = new Set(["9,8", "7,10"]);
    const canWalk = (x, y) => x >= 0 && x < 32 && y >= 0 && y < 32 && !blocked.has(x+","+y);
    scene.currentMap_say9n7$_0 = {
        canWalk_vux9f0$: canWalk,
        getEventNum_vux9f0$: () => 0
    };
    const npcs = Array.from({length:4}, (_,i) => {
        const npc = new NPC();
        npc.type = 2;
        npc.mDelay = i+1;
        npc.setWalkingSprite_arnj7f$(new WalkingSprite(2,1));
        npc.setPosInMap_vux9f0$(8+i,8+(i&1));
        npc.direction = Direction.East;
        npc.state = [Character.State.PAUSE, Character.State.PAUSE,
                     Character.State.STOP, Character.State.ACTIVE][i];
        scene.mNPCObj_0[i+1] = npc;
        npc.setICanWalk_mkhjrq$(scene.mCanWalk_0);
        return npc;
    });
    rng.restore(seed);
    const vars = fmj.script.ScriptResources.variables;
    // A taken branch skips the assignment to variable 1.
    const rollScript = (threshold, event = false) => {
        const header = event ? 17 : 3;
        return loadScript(fmj, [63, threshold & 255, threshold >> 8, header+10, 0,
                                12, 1, 0, 0, 0, 12, 2, 0, 0, 0], event ? 7 : 0);
    };
    const timer = rollScript(500, true);
    timer.setTimer_vux9f0$(4, 7);
    scene.scriptProcess = timer;
    const trace = [];
    for (let i=0; i<32; i++) {
        let branch = -1, fired = 0;
        const mode = i===8 ? 1 : i===24 ? 2 : i===28 ? 0 : undefined;
        if (mode !== undefined) {
            const change = loadScript(fmj, [46,3,0,mode,0]);
            change.start();
            change.process();
        }
        if (i % 4 === 0) {
            const script = rollScript(i===0 && seed===0 ? 0 : i===0 && seed===1 ? 830 : 500);
            vars[1] = 1;
            scene.scriptProcess = script;
            script.start();
            scene.update_s8cxhz$(delta);
            scene.scriptProcess = timer;
            branch = vars[1];
        } else {
            if (i % 2 === 0) scene.onKeyDown_za3lpa$(fmj.Global.KEY_ENTER);
            else scene.update_s8cxhz$(delta);
            if (timer.running) {
                fired = 7;
                vars[1] = 1;
                scene.update_s8cxhz$(delta);
                branch = vars[1];
            }
        }
        trace.push([rng.calls, rng.state>>>0, branch, fired,
            ...npcs.flatMap(n => [n.direction.v,n.step,n.state.v,n.posInMap.x,n.posInMap.y])].join(" "));
    }
    return trace;
}

test("伏魔记 1.3 地图事件与剧情共用 4988 随机序列", t => {
    const exe = compileReference(t, "map");
    if (!exe) return;
    const fw = readFileSync("eebbk/gam4988.data.0");
    const gam = readFileSync("eebbk/roms/伏魔记-1.3.gam");
    const ctx = battle(extractLibFromGam(gam));
    const seeds = Array.from({length:60}, (_,i)=>i);
    const input = Buffer.concat([fw.subarray(0x888000,0x88a000),fw.subarray(0x8a0000,0x8a4000),
        gam.subarray(0x14000,0x18000),gam.subarray(0x4000,0x8000),Buffer.from(seeds.join("\n")+"\n")]);
    const { status, stdout, stderr } = spawnSync(exe, [], {input,encoding:"utf8"});
    assert.equal(status,0,stderr);
    const rows = stdout.trim().split("\n");
    assert.equal(rows.length,seeds.length*32);
    for (const seed of seeds) {
        const actual = replay(ctx, seed);
        for (const [i,row] of actual.entries()) assert.equal(row,rows[seed*32+i], "seed "+seed+" event "+i);
    }
    t.diagnostic(seeds.length*32+" map/script steps across "+seeds.length+" seeds");
});

test("RANDRADE can jump back to itself and take the next value from the same stream", () => {
    const { fmj } = battle();
    const rng = fmj.combat.CombatRandom;
    rng.restore(1);
    const script = loadScript(fmj, [63, 132, 3, 3, 0]); // While roll % 1000 < 900.
    script.start();
    script.process();
    assert.equal(script.running, false);
    assert.equal(rng.calls, 9);
});
