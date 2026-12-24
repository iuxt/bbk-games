import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { battle, equipmentMenu, readRpgLib } from "./fmj-fixtures.mjs";

function setup(id, ids = [1]) {
    const { fmj, sandbox } = battle(readRpgLib(id));
    const { game, scene: { SaveLoadGame: save } } = fmj;
    for (const index of ids) game.playerList.add_11rb$(save.getPlayerByIndex_za3lpa$(index));
    const press = (screen, ...keys) => {
        for (const key of keys) {
            screen.onKeyDown_za3lpa$(fmj.Global["KEY_" + key]);
            screen.onKeyUp_za3lpa$(fmj.Global["KEY_" + key]);
        }
    };
    return { fmj, game, sandbox, save, press };
}

test("金庸群侠传暗黑时代的 FF 填充姓名不会读入后续字段，未入队角色也可存取", () => {
    const { fmj, game, sandbox, save } = setup("jyqxz_ahsd");
    const names = () => [1, 2].map(i => save.getPlayerByIndex_za3lpa$(i).name);
    assert.deepEqual(names(), ["小丸子", "张含涵"]);
    const { ObjectInputStream, ObjectOutputStream } = sandbox["game.core"].java;
    let data;
    const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { data = buf; }, close() {} });
    save.write_bvlcvx$(game, out);
    fmj.script.ScriptResources.write_vcd9jg$(out);
    out.close();
    const input = new ObjectInputStream({ readAll: () => data });
    assert.ok(save.read_r7hctu$(game, input));
    fmj.script.ScriptResources.read_setnfj$(input);
    assert.equal(input.cur_0, data.length);
    assert.deepEqual(names(), ["小丸子", "张含涵"]);
    assert.equal(game.playerList.size, 1);
});

test("12 字节姓名没有 NUL 时仍按定长字段读取", () => {
    const lib = readRpgLib("fmj_zsb");
    const { fmj, sandbox } = battle(lib);
    const db = fmj.lib.DatLib;
    const src = db.Companion.instance.mBuffer_0;
    let i = 16;
    while (i < 8192 && !(lib[i] === 3 && lib[i+1] === 1 && lib[i+2] === 1)) i += 3;
    assert.ok(i < 8192);
    const j = 8192 + i - 16;
    const offset = lib[j] * 16384 + lib.readUInt16LE(j + 1);
    const p = new fmj.characters.Player();
    p.setData_ir89t6$(src, offset);
    assert.equal(p.name, "柳清风");
    src.set(sandbox.sysGbkEncode("甲乙丙丁戊己"), offset + 10);
    p.setData_ir89t6$(src, offset);
    assert.equal(p.name, "甲乙丙丁戊己");
});

test("无存活目标的剧情战不会进入选人，零血走胜利、资源缺失走失败", () => {
    for (const [id, type, chapter, offset, branch] of [
        ["yxts", 1, 4, 341, 21], ["whs", 2, 8, 550, 17], ["yzcs_yycs", 7, 7, 3481, 242]
    ]) {
        const { game, fmj, press, sandbox } = setup(id);
        const script = game.vm.loadScript_vux9f0$(type, chapter);
        const index = script.mMapAddrOffsetIndex_0.get_11rb$(offset);
        script.setCurrentIndex_za3lpa$(index);
        game.mainScene.scriptProcess = script;
        const before = game.playerList.get_za3lpa$(0).currentExp;
        script.commands_0.get_za3lpa$(index).run_fhed9o$(script);
        const combat = fmj.combat.Combat.Companion;
        const fight = combat.sInstance_0;
        assert.equal(fight.firstAliveMonster, null, id);
        runInNewContext('press(fight, "ENTER", "RIGHT")', { press, fight }, { timeout: 500 });
        fight.update_s8cxhz$(sandbox.typescript.Long.fromInt(40));
        assert.equal(combat.IsActive(), false, id);
        assert.equal(script.running, true, id);
        assert.equal(script.getCurrentIndex(), branch, id);
        assert.equal(game.playerList.get_za3lpa$(0).currentExp, before, id);
    }
});

test("目标选择中敌人失效时，左右键都能退出选人且不提交动作", () => {
    const { game, fmj, press } = setup("fmj_zsb");
    const { DatLib } = fmj.lib;
    const { Combat } = fmj.combat;
    Combat.Companion.sIsRandomFight_0 = true;
    const fight = new Combat(game);
    const enemy = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.ARS, 3, 1);
    fight.mMonsterList_0.add_11rb$(enemy);
    for (const direction of ["LEFT", "RIGHT"]) {
        fight.prepareForNewCombat_0();
        const current = () => fight.mCombatUI_0.getCurScreen();
        const main = current();
        press(fight, "ENTER");
        assert.notEqual(current(), main);
        enemy.hp = 0;
        runInNewContext("press(fight, direction)", { press, fight, direction }, { timeout: 500 });
        assert.equal(current(), main);
        assert.equal(fight.mActionQueue_0.size, 0);
    }
});

test("木剑预览嗜血剑，切换与取消保留原生命，确认才按最终上限扣血", () => {
    const { player, press, bag } = equipmentMenu("ScreenMenuGoods");
    bag.addGoods_vux9f0$(7, 13);
    const state = () => [player.hp, player.maxHP, player.equipmentsArray[4].name, bag.getGoodsNum_vux9f0$(7, 13)];
    const before = state();
    press("DOWN", "ENTER", "ENTER");
    assert.deepEqual(state(), [100, 100, "嗜血剑", 1]);
    press("UP");
    assert.deepEqual(state(), before);
    press("DOWN", "CANCEL");
    assert.deepEqual(state(), before);
    press("ENTER", "ENTER");
    assert.deepEqual(state(), [100, 100, "嗜血剑", 0]);
});

test("取消换装完整恢复剧情设置的超额生命和真气，确认时仅扣降低上限的属性", () => {
    const { player, press, bag } = equipmentMenu("ScreenMenuGoods");
    player.writeScriptAttribute_ydzd23$(4, 200, false);
    player.writeScriptAttribute_ydzd23$(5, 233, false);
    bag.addGoods_vux9f0$(7, 13);
    const state = () => [player.hp, player.maxHP, player.mp, player.maxMP];
    const before = [200, 150, 233, 100];
    assert.deepEqual(state(), before);
    press("DOWN", "ENTER", "ENTER", "UP");
    assert.deepEqual(state(), before);
    press("DOWN", "CANCEL");
    assert.deepEqual(state(), before);
    press("ENTER", "ENTER");
    assert.deepEqual(state(), [100, 100, 233, 100]);
    player.hp = 200;
    assert.equal(player.hp, 100, "换装后普通生命赋值仍需检查上限");
});

test("法术查询不会给尚未学习的角色解锁整条法术链", () => {
    for (const id of ["ltcq", "mfwy"]) {
        const { game } = setup(id);
        const p = game.playerList.get_za3lpa$(0);
        assert.equal(p.magicChain.learnNum, 0);
        assert.equal(p.getAllMagics().size, 0);
        assert.equal(p.magicChain.learnNum, 0);
        p.levelUp_za3lpa$(2);
        assert.equal(p.getAllMagics().size, 1);
    }
});

test("魔法学院火牢的说明不截断 GBK 字符，读到损坏的尾字节也能渲染", () => {
    const { game, fmj, press, sandbox } = setup("mfxy", [4]);
    const p = game.playerList.get_za3lpa$(0);
    const spells = p.getAllMagics();
    const menu = new fmj.magic.ScreenMagic(game, spells, p.mp, {});
    press(menu, ...Array(6).fill("DOWN"));
    menu.draw_9in0vv$(game.canvas_0);
    const magic = spells.get_za3lpa$(6);
    assert.equal(magic.magicName, "火牢");
    assert.match(magic.magicDescription, /毒三回合\.$/);
    const raw = new Int8Array(29);
    raw[2] = raw.length;
    raw.set([65, 0xa3, 0], 26);
    magic.setData_ir89t6$(raw, 0);
    assert.equal(magic.magicDescription, "A?");
    assert.equal(sandbox.sysGbkEncode(magic.magicDescription).length, 2);
});

// 记录真正交给点阵渲染器的文本和坐标，避免只检查光标索引。
function traceMenu({ fmj, game, sandbox }) {
    const renderer = fmj.graphics.TextRender;
    const draw = renderer.drawText_pbrmiz$;
    const selected = renderer.drawSelText_pbrmiz$;
    let labels, focus;
    renderer.drawText_pbrmiz$ = function (canvas, data, x, y) {
        assert.ok(x >= 0 && x + data.length * 8 <= fmj.Global.SCREEN_WIDTH);
        assert.ok(y >= 0 && y + 16 <= fmj.Global.SCREEN_HEIGHT);
        labels.push(sandbox.sysGbkDecode(data).trim());
        draw.call(this, canvas, data, x, y);
    };
    renderer.drawSelText_pbrmiz$ = function (canvas, data, x, y) {
        focus = sandbox.sysGbkDecode(data).trim();
        selected.call(this, canvas, data, x, y);
    };
    return menu => {
        labels = [];
        focus = null;
        menu.draw_9in0vv$(game.canvas_0);
        return { labels, focus };
    };
}

test("白中传奇开场九项菜单可以滚到末项并回到首项", () => {
    const ctx = setup("bzcq");
    const { game, press } = ctx;
    const draw = traceMenu(ctx);
    const script = game.mainScene.scriptProcess;
    script.commands_0.get_za3lpa$(3).run_fhed9o$(script);
    const menu = game.getCurScreen();
    for (const label of "一二三四五六七八九") {
        assert.equal(draw(menu).focus, label);
        press(menu, "DOWN");
    }
    press(menu, ...Array(8).fill("UP"));
    assert.equal(draw(menu).focus, "一");
});

test("角色管理器两列均在屏内，待机队员可滚动，长姓名在底栏读全", () => {
    const ctx = setup("fmj_zsb", [1, 2, 3]);
    const { game, fmj, press } = ctx;
    for (const name of ["甲", "乙", "丙", "丁", "甲乙丙丁戊己"]) {
        const p = new fmj.characters.Player();
        p.name = name;
        game.playerList.add_11rb$(p);
    }
    const menu = new fmj.gamemenu.ScreenPlayerManager(game);
    const draw = traceMenu(ctx);
    assert.equal(draw(menu).focus, "柳清风");
    press(menu, "RIGHT");
    assert.equal(draw(menu).focus, "甲");
    press(menu, "DOWN", "DOWN", "DOWN", "DOWN");
    assert.ok(draw(menu).labels.includes("当前 甲乙丙丁戊己"));
    press(menu, "UP");
    assert.equal(draw(menu).focus, "丁");
});
