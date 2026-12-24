import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { battle, readRpgLib } from "./fmj-fixtures.mjs";

function engine(id) {
    const { fmj, sandbox } = battle(readRpgLib(id));
    const { game, scene: { SaveLoadGame: save }, script: { ScriptResources: vars } } = fmj;
    const { ObjectInputStream, ObjectOutputStream } = sandbox["game.core"].java;
    const delta = sandbox.typescript.Long.fromInt(40);
    const key = (...codes) => {
        for (const keyCode of codes) {
            sandbox.document.body.onkeydown({ keyCode });
            sandbox.document.body.onkeyup({ keyCode });
        }
    };
    const tick = (n = 1) => {
        for (let i = 0; i < n; i++) {
            game.update_s8cxhz$(delta);
            game.draw();
        }
    };
    function roundTrip(write, read) {
        let data;
        const output = new ObjectOutputStream({ wholeWrite_fqrh44$(b) { data = b; }, close() {} });
        write(output);
        output.close();
        const input = new ObjectInputStream({ readAll: () => data, close() {} });
        input.version = save.version;
        read(input);
        input.close();
    }
    function newGame() {
        key(27, 13);
        for (let step = 0; step < 650; step++) {
            tick();
            if (game.mainScene.player) return game.mainScene.player.name;
            if (step % 8 === 1) {
                const op = game.mainScene.scriptProcess.curOp_0;
                key(op?.constructor.name.includes("showgut") ? 27 : 13);
            }
        }
        assert.fail(id + " 650 帧内未完成建角");
    }
    return { fmj, game, sandbox, vars, save, key, tick, newGame, roundTrip };
}

test("从开场推进到实际建角，只有新版魔塔会收到潮海衣", () => {
    for (const id of ["xj_3","hztcs","lscf","rxcq","tm_xzb","kanon_xxc","mzy","yfcs","zjh","xbmt"]) {
        const { newGame, game, tick } = engine(id);
        newGame();
        assert.ok(game.mainScene.player, id);
        assert.equal(game.bag.getGoodsNum_vux9f0$(2, 3), id === "xbmt" ? 1 : 0, id);
        tick(3);
    }
});

test("缺少开场资源的目录项保留 ID，旧选取和本地导入不会更新空菜单", () => {
    const entries = JSON.parse(readFileSync("rpg/roms/catalog.json"));
    assert.match(entries.find(g => g.id === "dtslz").unsupported, /开场/);
    assert.ok(!BBKSimulator.playableCatalog(entries).some(g => g.id === "dtslz"));
    const { key, tick, game } = engine("dtslz");
    key(27, 38, 13);
    tick(4);
    assert.equal(game.getCurScreen().screenName, "ScreenMenu");
});

test("伏魔记 1.3，系统 → 游戏设置 → 插入键，再尝试保存", () => {
    const { key, tick, game } = engine("fmj_zsb");
    key(27, 13);
    tick(5);
    key(27);
    tick(100);
    for (let i = 0; i < 35 && game.mainScene.scriptProcess.running; i++) { key(13); tick(24); }
    const before = game.mainScene.scriptProcess;
    key(27, 38, 13, 40, 40, 13);
    key(40, 40, 40, 40, 40, 40, 13);
    tick(70);
    key(27, 27);
    tick(6);
    const after = game.mainScene.scriptProcess;
    key(27, 38, 13, 40, 13);
    assert.equal(after, before);
    assert.equal(after.prev, null);
    assert.equal(game.getCurScreen().constructor.name, "ScreenSaveLoadGame");
});
test("旧版英雄战士，新手村事件 44 进入 1/7", () => {
    const { game, tick, key } = engine("yxzs");
    key(27, 13);
    const p = game.vm.loadScript_vux9f0$(1, 20);
    game.mainScene.scriptProcess = p;
    p.triggerEvent_za3lpa$(44);
    for (let i = 0; i < 10 && p.running; i++) tick();
    const next = game.mainScene.scriptProcess;
    assert.equal(next.name_0, "1-7");
    assert.ok(next.eventIndex_0[0] >= 0);
    assert.ok(next.eventIndex_0[40] >= 0);
});
test("侠客行，大雁塔一层，事件 150 的计时器读写", () => {
    const { game, roundTrip } = engine("xkx");
    const p = game.vm.loadScript_vux9f0$(5, 1);
    p.commands_0.get_za3lpa$(3).run_fhed9o$(p);
    const before = p.timerCounter;
    roundTrip(out => p.encode_vcd9jg$(out), input => p.decode_setnfj$(input));
    assert.equal(before, 300000);
    assert.equal(p.timerCounter, before);
});
test("英雄坛说，事件 42 在读档前后的武器数量", () => {
    const { game, vars, roundTrip, sandbox } = engine("yxts");
    function trigger() {
        const p = game.vm.loadScript_vux9f0$(1, 3);
        p.triggerEvent_za3lpa$(42);
        p.process();
        return p;
    }
    const p = trigger();
    p.update_s8cxhz$(sandbox.typescript.Long.fromInt(1100));
    p.process();
    const before = vars.variables[250];
    const count = () => game.bag.getGoodsNum_vux9f0$(7, 27);
    trigger();
    const original = count();
    roundTrip(out => vars.write_vcd9jg$(out), input => vars.read_setnfj$(input));
    const after = vars.variables[250];
    trigger();
    assert.deepEqual([before, after, original, count()], [1, 1, 1, 1]);
});
test("牛妞历险记，HT 宾馆，选第二项", () => {
    const { game, vars, fmj } = engine("nnlxj");
    const p = game.vm.loadScript_vux9f0$(2, 37);
    p.setCurrentIndex_za3lpa$(7);
    p.start();
    p.process();
    const menu = game.getCurScreen();
    menu.onKeyDown_za3lpa$(fmj.Global.KEY_DOWN);
    menu.onKeyUp_za3lpa$(fmj.Global.KEY_ENTER);
    assert.equal(vars.getVariable_za3lpa$(999), 2);
});

test("导入会完整试读，不改当前队伍、剧情和随机数，单个坏槽不妨碍存读档", () => {
    const { game, save, sandbox, fmj, vars, newGame } = engine("fmj_zsb");
    newGame();
    const { ObjectOutputStream } = sandbox["game.core"].java;
    let raw;
    const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { raw = Buffer.from(buf); }, close() {} });
    game.mainScene.scriptProcess.setTimer_vux9f0$(600, 150);
    vars.variables[250] = 1;
    vars.variables[65535] = -123456;
    save.write_bvlcvx$(game, out);
    vars.write_vcd9jg$(out);
    out.close();
    vars.variables[250] = 3;
    fmj.combat.CombatRandom.restore(1234567);
    const player = game.mainScene.player;
    const script = game.mainScene.scriptProcess;
    const valid = raw.toString("hex");
    assert.ok(sandbox.BBKValidateSave(valid));
    for (const data of ["00", valid.slice(0, -4), valid + "0000", "f" + valid]) {
        assert.equal(sandbox.BBKValidateSave(data), false);
    }
    assert.equal(vars.variables[250], 3);
    assert.equal(fmj.combat.CombatRandom.state, 1234567);
    assert.equal(game.mainScene.player, player);
    assert.equal(game.mainScene.scriptProcess, script);
    sandbox.sysStorageSet("sav/gamesave0", "00");
    sandbox.sysStorageSet("sav/gamesave1", valid);
    const Screen = fmj.views.ScreenSaveLoadGame;
    for (const mode of [Screen.Operate.LOAD, Screen.Operate.SAVE]) {
        const screen = new Screen(game, mode);
        assert.equal(screen.mText_0[0], "存档损坏");
        assert.notEqual(screen.mText_0[1], "存档损坏");
    }
    const input = new sandbox["game.core"].java.ObjectInputStream({readAll: () => raw});
    assert.ok(save.read_r7hctu$(game, input));
    vars.read_setnfj$(input);
    assert.equal(vars.variables[250], 1);
    assert.equal(vars.variables[65535], -123456);
    assert.equal(save.scriptProcess.timerCounter, 300000);
    assert.equal(input.cur_0, raw.length);
});

test("第 9 版仍按双字节读取计时器，旧存档未保存的扩展变量清零", () => {
    const { game, vars, sandbox, save } = engine("fmj_zsb");
    const { ObjectOutputStream, ObjectInputStream } = sandbox["game.core"].java;
    let raw;
    const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { raw = Buffer.from(buf); }, close() {} });
    assert.equal(save.SceneName, "");
    game.mainScene.scriptProcess.setTimer_vux9f0$(20, 42);
    save.write_bvlcvx$(game, out);
    vars.write_vcd9jg$(out);
    out.close();
    // 空场景名、空队伍。第 10 版将两个计时字段各增加了两个字节，并在末尾追加扩展数。
    const legacy = Buffer.concat([raw.subarray(0, 24), raw.subarray(26, 28), raw.subarray(30, -2)]);
    legacy.writeUInt16LE(9, 6);
    assert.ok(sandbox.BBKValidateSave(legacy.toString("hex")));
    vars.variables[999] = 15;
    const input = new ObjectInputStream({readAll: () => legacy});
    assert.ok(save.read_r7hctu$(game, input));
    vars.read_setnfj$(input);
    assert.deepEqual([save.scriptProcess.timer, save.scriptProcess.timerCounter, save.scriptProcess.timerEventId], [10000,10000,42]);
    assert.equal(vars.variables[999], 0);
    assert.equal(input.cur_0, legacy.length);
});

test("错误章节不会清除原地图和事件，也不会用空进程覆盖父脚本", () => {
    const {game, save, newGame} = engine("xj_3");
    newGame();
    const scene = game.mainScene;
    const script = scene.scriptProcess;
    const map = scene.currentMap;
    const previous = [save.ScriptType, save.ScriptIndex];
    assert.equal(scene.callChapter_vux9f0$(1, 9), false);
    scene.startChapter_vux9f0$(1, 9);
    assert.equal(scene.scriptProcess, script);
    assert.equal(scene.currentMap, map);
    assert.deepEqual([save.ScriptType, save.ScriptIndex], previous);
});

test("子章节没有显式 RETURN，执行到末尾后返回空闲场景", () => {
    const {game, tick, key} = engine("fmj_zsb");
    key(27, 13);
    const scene = game.mainScene;
    const parent = scene.scriptProcess;
    parent.stop();
    const child = game.vm.loadScript_vux9f0$(0, 6);
    child.commands_0.clear();
    child.prev = parent;
    scene.scriptProcess = child;
    child.start();
    tick();
    assert.equal(scene.scriptProcess, parent);
    assert.equal(parent.running, false);
});

test("我混世的开场文字含孤立 GBK 前导字节，正常绘制和滚动", () => {
    const {key, tick, game} = engine("whs");
    key(27, 13);
    tick(16);
    assert.equal(game.getCurScreen().screenName, "ScreenMainGame");
});
