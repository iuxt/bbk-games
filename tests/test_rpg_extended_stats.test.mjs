import assert from "node:assert/strict";
import test from "node:test";
import { battle, readRpgLib } from "./fmj-fixtures.mjs";

function setup() {
    const ctx = battle();
    ctx.settings.extendedStats = true;
    const save = ctx.fmj.scene.SaveLoadGame;
    save.loadPlayers();
    const D = ctx.fmj.lib.DatLib;
    const goods = (type, id) => D.Companion.getRes_2et8c9$(D.ResType.GRS, type, id);
    return { ...ctx, p: save.getPlayerByIndex_za3lpa$(1), goods };
}

function roundTrip(ctx, p, version) {
    const { ObjectInputStream, ObjectOutputStream } = ctx.sandbox["game.core"].java;
    let bytes;
    const out = new ObjectOutputStream({ wholeWrite_fqrh44$(data) { bytes = data; }, close() {} });
    p.encode_vcd9jg$(out);
    out.close();
    const input = new ObjectInputStream({ readAll: () => bytes });
    input.version = version;
    const q = new ctx.Player();
    q.decode_setnfj$(input);
    assert.equal(input.cur_0, bytes.length);
    return q;
}

test("新设置与重置使用原版上限，已保存的 255 选项保留", () => {
    const { settings, fighter, Player } = battle();
    const p = fighter(Player);
    assert.equal(settings.extendedStats, false);
    p.lingli = 150;
    assert.equal(p.lingli, 99);
    settings.extendedStats = true;
    settings.initialize();
    assert.equal(settings.extendedStats, true);
    p.lingli = 150;
    assert.equal(p.lingli, 150);
    settings.resetToDefaults();
    settings.initialize();
    assert.equal(settings.extendedStats, false);
});

const fields = [3, 7, 8];
const stats = p => [p.speed, p.lingli, p.luck];
function setStats(p, ...values) {
    fields.forEach((type, i) => p.writeScriptAttribute_ydzd23$(type, values[i], false));
}

test("乾坤游步的三项加成开启 255 后突破 99，旧档恢复总值，超过 255 仍可逆", () => {
    const ctx = setup();
    const { p, goods, settings } = ctx;
    assert.equal(settings.extendedStats, true);
    assert.equal(settings.enableEnhancedLimits, false);
    const boots = goods(3, 15);
    assert.equal(boots.name, "乾坤游步");
    setStats(p, 99, 99, 99);
    p.putOn_sp4jd8$(boots, 3);
    assert.deepEqual(stats(p), [123, 111, 109]);
    p.takeOff_6sxnot$(3, 3);
    assert.deepEqual(stats(p), [99, 99, 99]);

    settings.extendedStats = false;
    p.putOn_sp4jd8$(boots, 3);
    assert.deepEqual(stats(p), [99, 99, 99]);
    settings.extendedStats = true;
    for (const version of [6, 7, 8, 9]) {
        const q = roundTrip(ctx, p, version);
        assert.deepEqual(stats(q), [123, 111, 109]);
        q.takeOff_6sxnot$(3, 3);
        assert.deepEqual(stats(q), [99, 99, 99]);
    }

    p.takeOff_6sxnot$(3, 3);
    setStats(p, 250, 250, 250);
    p.putOn_sp4jd8$(boots, 3);
    assert.deepEqual(stats(p), [255, 255, 255]);
    const q = roundTrip(ctx, p, 7);
    q.takeOff_6sxnot$(3, 3);
    assert.deepEqual(stats(q), [250, 250, 250]);
});

test("药品、剧情加减和战斗升级越过 99，255 加点不回绕", () => {
    const { p, goods, sandbox } = setup();
    setStats(p, 99, 127, 252);
    const takeMedicine = () => [8, 7, 9].forEach(id => goods(11, id).eat_xa4yhy$(p));
    takeMedicine();
    assert.deepEqual(stats(p), [102, 130, 255]);
    takeMedicine();
    assert.deepEqual(stats(p), [105, 133, 255]);
    for (const field of fields) p.writeScriptAttribute_ydzd23$(field, 1, true);
    assert.deepEqual(stats(p), [106, 134, 255]);
    for (const field of fields) p.writeScriptAttribute_ydzd23$(field, -1, true);
    assert.deepEqual(stats(p), [105, 133, 254]);
    sandbox.sysRandom = () => 0;
    setStats(p, 99, 127, 255);
    // 柳清风从 1 级升到 4 级，三项各加 1。
    p.currentExp = 0;
    assert.equal(p.gainVictoryExp_za3lpa$(150), true);
    assert.equal(p.level, 4);
    assert.deepEqual(stats(p), [100, 128, 255]);
});

test("高身法的行动优先级、闪避和吉运逃跑分值不截断为低字节", () => {
    const { p, fmj, fighter, settings } = setup();
    const m = fighter();
    const restore = new fmj.magic.MagicRestore();
    restore.type = 3;
    const { ActionMagicHelpOne, CalcDamage } = fmj.combat.actions;
    setStats(p, 200, 110, 220);
    assert.equal(new ActionMagicHelpOne(p, p, restore).priority, 300);
    p.speed = 240;
    settings.allowMiss = true;
    m.speed = m.luck = 50;
    assert.equal(CalcDamage.missed_fm3x23$(m, p, 100, false), true);
    // 玩家得分 140+140，怪物 38+38。若只保留低字节，玩家只剩 24 分。
    assert.equal(fmj.combat.CombatRules.canEscape_9pwmed$(p, m, 140), true);
});

test("高灵力不会把已抵消的法术伤害变成数万点，施法加成仍然生效", () => {
    for (const id of ["fmj_zsb", "fmj_rpg"]) {
        const { fighter, Player, fmj, settings } = battle(readRpgLib(id));
        settings.extendedStats = true;
        const p = fighter(Player), m = fighter();
        const calc = fmj.combat.actions.CalcDamage;
        p.lingli = 200;
        assert.equal(calc.magic_8lt584$(800, m, p, 50, false, false), 0);
        assert.equal(calc.magic_8lt584$(800, p, m, 0, false, false), id === "fmj_rpg" ? 2400 : 3200);
    }
});

test("属性增强下升级、吃药、剧情、胜利回复和复活均支持四位数", () => {
    const { settings, p, goods, fmj } = setup();
    settings.enableEnhancedLimits = true;
    p.maxHP = p.totalMaxHP = 2000;
    p.maxMP = p.totalMaxMP = 3000;
    goods(11, 6).eat_xa4yhy$(p);
    assert.deepEqual([p.maxHP, p.maxMP], [2004, 3004]);
    p.writeScriptAttribute_ydzd23$(10, 10, true);
    p.writeScriptAttribute_ydzd23$(11, 10, true);
    assert.deepEqual([p.maxHP, p.maxMP], [2014, 3014]);
    p.currentExp = 0;
    assert.equal(p.gainVictoryExp_za3lpa$(100), true);
    assert.ok(p.maxHP > 2014 && p.maxMP > 3014);
    p.maxHP = p.maxMP = 9999;
    p.hp = p.mp = 4;
    fmj.combat.CombatRules.recover_s1xwjw$(p, 20);
    assert.deepEqual([p.hp, p.mp], [2003, 2003]);
    p.hp = 0;
    const revive = new fmj.magic.MagicAuxiliary();
    revive.mHp_0 = 100;
    revive.use_qwqr58$(p, p);
    assert.equal(p.hp, 9999);
});

test("系统菜单中可切换原版上限，重开设置后仍保留选择，切回时恢复总值", () => {
    const { fmj, settings, p } = setup();
    const { KEY_DOWN, KEY_ENTER } = fmj.Global;
    const system = new fmj.gamemenu.ScreenMenuSystem({ game: { playerList: fmj.scene.SaveLoadGame.playerDb } });
    let menu;
    system.pushScreen_2o7n0o$ = screen => { menu = screen; };
    system.onKeyDown_za3lpa$(KEY_DOWN);
    system.onKeyDown_za3lpa$(KEY_DOWN);
    system.onKeyUp_za3lpa$(KEY_ENTER);
    assert.ok(menu instanceof fmj.gamemenu.ScreenGameSettings);
    menu.showMessage_4wgjuj$ = () => {};
    for (let i = 0; i < 4; i++) menu.onKeyDown_za3lpa$(KEY_DOWN);
    setStats(p, 127, 128, 255);
    menu.onKeyUp_za3lpa$(KEY_ENTER);
    assert.deepEqual(stats(p), [99, 99, 99]);
    settings.initialize();
    assert.equal(settings.extendedStats, false);
    menu.onKeyUp_za3lpa$(KEY_ENTER);
    assert.deepEqual(stats(p), [127, 128, 255]);
});

test("简化模式同样保留三位数，属性增强开关不影响三项上限", () => {
    const ctx = setup();
    const { p, settings, goods } = ctx;
    settings.useOriginalDamageFormula = false;
    for (const enhanced of [false, true]) {
        settings.enableEnhancedLimits = enhanced;
        setStats(p, 100, 127, 128);
        goods(11, 8).eat_xa4yhy$(p);
        p.putOn_sp4jd8$(goods(3, 15), 3);
        const q = roundTrip(ctx, p, 7);
        assert.deepEqual(stats(q), [127, 139, 138]);
        q.takeOff_6sxnot$(3, 3);
        assert.deepEqual(stats(q), [103, 127, 128]);
        p.takeOff_6sxnot$(3, 3);
    }
});
