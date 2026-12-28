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

function herbField() {
    const ctx = engine("fmj_zsb");
    const { key, tick, game } = ctx;
    key(27, 13);
    tick(5);
    key(27);
    tick(100);
    for (let i = 0; i < 35 && game.mainScene.scriptProcess.running; i++) { key(13); tick(24); }
    assert.equal(game.mainScene.scriptProcess.running, false);
    return ctx;
}

test("伏魔记 1.3，系统 → 游戏设置 → 插入键，再尝试保存", () => {
    const { key, tick, game } = herbField();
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
    assert.equal(fmj.combat.CombatRandom.state, 1234567);
    const input = new sandbox["game.core"].java.ObjectInputStream({readAll: () => raw});
    assert.ok(save.read_r7hctu$(game, input));
    vars.read_setnfj$(input);
    assert.equal(vars.variables[250], 1);
    assert.equal(vars.variables[65535], -123456);
    assert.equal(save.scriptProcess.timerCounter, 300000);
    assert.equal(input.cur_0, raw.length);
});

function encode(sandbox, write) {
    const { ObjectOutputStream } = sandbox["game.core"].java;
    let bytes;
    const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { bytes = Buffer.from(buf); }, close() {} });
    write(out);
    out.close();
    return bytes;
}

// 无 NPC、无扩展事件的场景可以去掉 v11 新增的禁存标志、地图计时和扩展事件数。
function saveV10({ game, vars, sandbox, save }) {
    assert.equal(save.version, 11);
    assert.ok(save.NpcObjs.every(npc => npc.isEmpty));
    const core = encode(sandbox, out => save.write_bvlcvx$(game, out));
    const scripts = encode(sandbox, out => vars.write_vcd9jg$(out));
    const actors = core.readUInt16LE(0) + 2;
    core.writeUInt16LE(10, actors + 4 + core.readUInt16LE(actors) * 2);
    return Buffer.concat([core.subarray(0, -3), scripts.subarray(0, -2)]);
}

test("第 8、9 版存档读入时换种子，按双字节读取计时器，清零扩展变量", () => {
    const ctx = engine("fmj_zsb");
    const { game, vars, sandbox, save } = ctx;
    const { ObjectInputStream } = sandbox["game.core"].java;
    assert.equal(save.SceneName, "");
    game.mainScene.scriptProcess.setTimer_vux9f0$(20, 42);
    const raw = saveV10(ctx);
    // 空场景名、空队伍。第 10 版将两个计时字段各增加了两个字节，并在末尾追加扩展数。
    const legacy = Buffer.concat([raw.subarray(0, 24), raw.subarray(26, 28), raw.subarray(30, -2)]);
    // v8 在 2400 个事件和 240 个双字节变量之前没有随机状态字段。
    const scriptStart = legacy.length - 2400 - 240 * 2;
    const v8 = Buffer.concat([legacy.subarray(0, scriptStart - 4), legacy.subarray(scriptStart)]);
    for (const [version, data] of [[9, legacy], [8, v8]]) {
        data.writeUInt16LE(version, 6);
        sandbox.sysRandom = () => version / 2 ** 32;
        assert.ok(sandbox.BBKValidateSave(data.toString("hex")));
        vars.variables[999] = 15;
        const input = new ObjectInputStream({readAll: () => data});
        assert.ok(save.read_r7hctu$(game, input));
        vars.read_setnfj$(input);
        assert.equal(ctx.fmj.combat.CombatRandom.state, version);
        assert.deepEqual([save.scriptProcess.timer, save.scriptProcess.timerCounter, save.scriptProcess.timerEventId], [10000,10000,42]);
        assert.equal(vars.variables[999], 0);
        assert.equal(input.cur_0, data.length);
    }
});

test("百草地穿墙不能越界，旧档 -1 坐标恢复到可行走的空格，v10 缺失的状态不会串档", () => {
    const ctx = herbField();
    const { fmj, game, key, sandbox, vars } = ctx;
    const pos = () => [game.mainScene.player.posInMap.x, game.mainScene.player.posInMap.y];
    assert.deepEqual(pos(), [19, 3]);
    fmj.config.GameSettings.allowWallWalking = true;
    key(38, 38, 38, 38);
    assert.deepEqual(pos(), [19, 0]);
    key(27, 38, 13, 40, 13, 13);
    key(27, 38, 13, 13, 13);
    assert.deepEqual(pos(), [19, 0]);
    key(40);
    assert.deepEqual(pos(), [19, 1]);

    game.mainScene.deleteAllNpc();
    game.mainScene.player.setPosInMap_vux9f0$(19, -1);
    vars.variables[999] = -42;
    const legacy = saveV10(ctx).toString("hex");
    sandbox.sysStorageSet("sav/gamesave0", legacy);
    fmj.Global.disableSave = true;
    vars.setEvent_za3lpa$(8617);
    vars.variables[999] = 0;
    assert.ok(sandbox.BBKValidateSave(legacy));
    assert.equal(fmj.Global.disableSave, true);
    assert.equal(vars.globalEvents[8617], true);
    key(27, 38, 13, 13, 13);
    assert.equal(fmj.Global.disableSave, false);
    assert.equal(vars.globalEvents[8617], false);
    assert.equal(vars.variables[999], -42);
    assert.deepEqual(pos(), [19, 3]);
    fmj.config.GameSettings.allowWallWalking = false;
    key(37);
    assert.deepEqual(pos(), [18, 3]);
});

test("盗墓录 90/79 事件 43，存档能区分首次休息、再次休息和新游戏", () => {
    const { game, vars, sandbox, save } = engine("dml");
    const script = game.vm.loadScript_vux9f0$(90, 79);
    const run = i => script.commands_0.get_za3lpa$(i).run_fhed9o$(script);
    function check() {
        assert.ok(script.triggerEvent_za3lpa$(43));
        run(33); // IF 8617
        return script.getCurrentIndex();
    }
    const snapshot = () => encode(sandbox, out => vars.write_vcd9jg$(out));
    function load(bytes) {
        const input = new sandbox["game.core"].java.ObjectInputStream({ readAll: () => bytes });
        input.version = save.version;
        vars.read_setnfj$(input);
        assert.equal(input.remaining, 0);
    }
    const before = snapshot();
    assert.equal(check(), 33);
    run(37); // SETEVENT 8617
    vars.setEvent_za3lpa$(65535);
    const after = snapshot();
    assert.equal(check(), 43);
    load(before);
    assert.equal(check(), 33);
    load(after);
    assert.equal(check(), 43);
    assert.equal(vars.globalEvents[65535], true);
    vars.initGlobalEvents();
    assert.equal(check(), 33);
    const duplicate = Buffer.from(after);
    duplicate.writeUInt16LE(8617, duplicate.length - 2);
    assert.throws(() => load(duplicate), /无效的扩展事件号/);
});

test("赤壁之战 10/2 禁存指令只影响当前进度，存读档和新游戏分别恢复", () => {
    const { game, fmj, save, key, roundTrip } = engine("cbzz_lsxx");
    const script = game.vm.loadScript_vux9f0$(10, 2);
    const disable = () => script.commands_0.get_za3lpa$(0).run_fhed9o$(script);
    for (const disabled of [false, true]) {
        if (disabled) disable();
        assert.equal(fmj.Global.disableSave, disabled);
        roundTrip(out => save.write_bvlcvx$(game, out), input => {
            fmj.Global.disableSave = !disabled;
            assert.ok(save.read_r7hctu$(game, input));
        });
        assert.equal(fmj.Global.disableSave, disabled);
    }
    key(27, 13);
    assert.equal(game.getCurScreen().screenName, "ScreenMainGame");
    assert.equal(fmj.Global.disableSave, false);
});

test("空槽和覆盖写入失败均提示，保留原档和选槽页，可直接重试", () => {
    const { game, key, sandbox, tick } = herbField();
    let error;
    let failures = 0;
    sandbox.localStorage = new Proxy(sandbox.localStorage, {
        set(target, name, value) {
            if (error && name.startsWith("sav/gamesave")) {
                failures++;
                throw error;
            }
            return Reflect.set(target, name, value);
        }
    });
    const data = () => sandbox.sysStorageGet("sav/gamesave0");
    for (const overwrite of [false, true]) {
        const old = data();
        assert.equal(!!old, overwrite);
        key(27, 38, 13, 40, 13);
        const slots = game.getCurScreen();
        const confirm = () => overwrite ? key(13, 13) : key(13);
        error = new DOMException("blocked", overwrite ? "SecurityError" : "QuotaExceededError");
        for (const dismiss of ["timeout", "enter", "escape"]) {
            const before = failures;
            confirm();
            const popup = game.getCurScreen();
            assert.match(popup.message, overwrite ? /存储权限/ : /空间不足/);
            if (dismiss === "enter") {
                // 按住确认键直到超过超时时限，松键仍由提示框消费。
                sandbox.document.body.onkeydown({ keyCode: 13 });
                tick(65);
                assert.equal(game.getCurScreen(), popup);
                sandbox.document.body.onkeyup({ keyCode: 13 });
            } else if (dismiss === "escape") {
                key(27);
            } else {
                tick(65);
            }
            assert.equal(failures, before + 1);
            assert.equal(game.getCurScreen(), slots);
            assert.equal(data(), old);
        }
        error = null;
        confirm();
        assert.equal(game.getCurScreen(), game.mainScene);
        assert.ok(sandbox.BBKValidateSave(data()));
        assert.notEqual(data(), old);
        key(37);
    }
});

test("伏魔记 1.3，指定相同种子时，读档保留 NPC 暂停和行走进度", () => {
    const { game, fmj, key, tick, sandbox } = herbField();
    const rng = fmj.combat.CombatRandom;
    const npc = game.mainScene.createNpc_tjonv8$(7, 1, 8, 3);
    npc.state = fmj.characters.Character.State.PAUSE;
    npc.mDelay = 3;
    rng.restore(1103527590);
    function trace() {
        return Array.from({length: 90}, () => {
            tick();
            const actor = game.mainScene.getNPC_za3lpa$(7);
            return [actor.posInMap.x, actor.posInMap.y, actor.state.v, rng.state];
        });
    }
    tick(14);
    key(27, 38, 13, 40, 13, 13);
    let seed = rng.state >>> 0;
    sandbox.sysRandom = () => seed / 2 ** 32;
    const paused = trace();
    assert.ok(paused.some(([x]) => x === 6));
    key(27, 38, 13, 13, 13);
    assert.deepEqual(trace(), paused);
    key(27, 38, 13, 13, 13);
    tick(14);
    assert.equal(game.mainScene.getNPC_za3lpa$(7).state, fmj.characters.Character.State.WALKING);
    key(27, 38, 13, 40, 13, 40, 13);
    seed = rng.state >>> 0;
    const walking = trace();
    key(27, 38, 13, 13, 40, 13);
    assert.deepEqual(trace(), walking);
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
