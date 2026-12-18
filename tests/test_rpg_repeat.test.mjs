import assert from "node:assert/strict";
import test from "node:test";
import { battle } from "./fmj-fixtures.mjs";

const defend = ["DOWN", "ENTER", "DOWN", "DOWN", "ENTER"];
const flee = ["DOWN", "ENTER", "DOWN", "DOWN", "DOWN", "ENTER"];
const toss = ["DOWN", "ENTER", "DOWN", "ENTER", "DOWN", "ENTER", "ENTER"];

function setup(size = 1) {
    const { fmj, sandbox, fighter, Player } = battle();
    const { Combat, actions } = fmj.combat;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const party = Array.from({length: size}, (_, i) => Object.assign(fighter(Player), {index: i+1, speed: 40-i}));
    const enemies = [fighter(), fighter()];
    for (const c of [...party, ...enemies]) {
        c.fightingSprite = {width: 12, height: 12, setCombatPos_vux9f0$() {}};
    }
    const bag = Player.Companion.sGoodsList;
    const fight = new Combat({game: {playerList: list(party), bag}});
    Combat.Companion.sIsRandomFight_0 = true;
    fight.mMonsterList_0 = list(enemies);
    fight.prepareForNewCombat_0();
    function press(...keys) {
        for (const key of keys) {
            fight.onKeyDown_za3lpa$(fmj.Global["KEY_" + key]);
            fight.onKeyUp_za3lpa$(fmj.Global["KEY_" + key]);
        }
    }
    function queued() {
        const queue = fight.mActionQueue_0;
        return Array.from({length: queue.size}, (_, i) => queue.get_za3lpa$(i))
            .filter(a => party.includes(a.mAttacker));
    }
    // Skip animations and monster turns, then let Combat advance to selection.
    function nextRound() {
        fight.mActionQueue_0.clear();
        fight.update_s8cxhz$(sandbox.typescript.Long.fromInt(100));
    }
    return {fmj, sandbox, actions, party, enemies, bag, fight, press, queued, nextRound};
}

test("R 保留前面队员的防御，并为后面的队员重新判定逃跑", () => {
    const {sandbox, actions, party, press, queued, nextRound} = setup(3);
    const rolls = [0, 0, 1];
    sandbox.sysRandom = () => (rolls.shift() + 0.1) / 2001;
    press(...defend, ...flee);
    assert.equal(queued().filter(a => a instanceof actions.ActionFlee).length, 2);
    nextRound();
    press("REPEAT");
    const [runner, guard] = queued();
    assert.equal(queued().length, 2);
    assert.ok(guard instanceof actions.ActionDefend && guard.mAttacker === party[0]);
    assert.ok(runner instanceof actions.ActionFlee && runner.mAttacker === party[1]);
    assert.equal(rolls.length, 0);
});

test("退出围攻后 R 恢复连续围攻，取消后仍能改选", () => {
    const {fight, press, actions, queued, nextRound, sandbox} = setup(2);
    press("DOWN", "ENTER", "ENTER");
    const tick = () => fight.update_s8cxhz$(sandbox.typescript.Long.fromInt(100));
    tick();
    press("CANCEL");
    nextRound();
    press("REPEAT");
    assert.ok(fight.mIsAutoAttack_0);
    tick();
    assert.equal(queued().length, 2);
    nextRound();
    tick();
    assert.ok(queued().every(a => a instanceof actions.ActionPhysicalAttackOne));
    press("CANCEL");
    nextRound();
    press(...defend, ...defend);
    nextRound();
    press("REPEAT");
    assert.equal(queued().filter(a => a instanceof actions.ActionDefend).length, 2);
});

test("R 重投梅花镖，保留原目标、转移失效目标，每轮只消耗一件", () => {
    const {bag, actions, enemies, press, queued, nextRound} = setup();
    bag.addGoods_qt1dr2$(8, 1, 3);
    press(...toss, "RIGHT", "ENTER");
    assert.equal(bag.getGoodsNum_vux9f0$(8, 1), 2);
    for (let i = 1; i >= 0; --i) {
        nextRound();
        press("REPEAT");
        const [action] = queued();
        assert.ok(action instanceof actions.ActionThrowItemOne);
        assert.ok(action.mTarget === enemies[i]);
        assert.equal(bag.getGoodsNum_vux9f0$(8, 1), i);
        if (i) enemies[i].hp = 0;
    }
    nextRound();
    press("REPEAT");
    assert.ok(queued()[0] instanceof actions.ActionPhysicalAttackOne);
});

test("第二人按 R 只补选自己的指令，不会重复扣第一人的暗器", () => {
    const {bag, actions, press, queued, nextRound} = setup(2);
    press(...defend, ...defend);
    nextRound();
    bag.addGoods_qt1dr2$(8, 1, 2);
    press(...toss, "ENTER", "REPEAT");
    assert.equal(queued().length, 2);
    assert.ok(queued()[0] instanceof actions.ActionThrowItemOne);
    assert.ok(queued()[1] instanceof actions.ActionDefend);
    assert.equal(bag.getGoodsNum_vux9f0$(8, 1), 1);
});

test("第二人发起合击后 R 保留发起者和单体目标，队友只结算一次", () => {
    const {party, enemies, actions, press, queued, nextRound} = setup(2);
    press(...defend, "RIGHT", "ENTER", "RIGHT", "ENTER");
    nextRound();
    press("REPEAT");
    const [partner, coop] = queued();
    assert.equal(queued().length, 2);
    assert.ok(partner instanceof actions.ActionNop);
    assert.ok(coop instanceof actions.ActionCoopMagic);
    assert.ok(coop.initiator === party[1]);
    assert.ok(coop.mMonster_8be2vx$ === enemies[1]);
});

test("跨战斗按 R 重新判定全队逃跑，剧情战不会沿用上场的成功结果", () => {
    const {fmj, fight, sandbox, actions, press, queued} = setup(2);
    sandbox.sysRandom = () => 1.1 / 2001;
    press(...flee);
    assert.equal(queued().length, 1);
    assert.equal(queued()[0].fleeSucceed_0, true);
    fmj.combat.Combat.Companion.sIsRandomFight_0 = false;
    fight.prepareForNewCombat_0();
    press("REPEAT");
    assert.equal(queued().length, 2);
    assert.ok(queued().every(a => a instanceof actions.ActionFlee && !a.fleeSucceed_0));
});

test("R 重投群攻武器，取消本轮改选后仍保留上轮指令", () => {
    const {bag, actions, enemies, press, queued, nextRound} = setup(2);
    bag.addGoods_qt1dr2$(7, 23, 2);
    press(...toss, ...defend);
    nextRound();
    press(...defend, "CANCEL", "REPEAT");
    const [action] = queued();
    assert.ok(action instanceof actions.ActionThrowItemAll);
    assert.equal(action.mTargets.size, enemies.length);
    assert.equal(bag.getGoodsNum_vux9f0$(7, 23), 0);
    action.cancel();
    assert.equal(bag.getGoodsNum_vux9f0$(7, 23), 1);
});

test("跨战斗按 R 用第二人的督化笛合击，仅发起者扣一次真气", () => {
    const {fmj, fight, party, actions, press, queued} = setup(2);
    const {DatLib} = fmj.lib;
    Object.assign(party[1], {totalMaxHP: 500, totalMaxMP: 300, totalSpeed: 39});
    party[1].putOn_sp4jd8$(DatLib.Companion.getRes_2et8c9$(DatLib.ResType.GRS, 6, 8), 1);
    press(...defend, "RIGHT", "ENTER");
    fight.prepareForNewCombat_0();
    press("REPEAT");
    const coop = queued().find(a => a instanceof actions.ActionCoopMagic);
    assert.ok(coop && !coop.isSingleTarget && coop.initiator === party[1]);
    const before = party.map(p => p.mp);
    coop.preproccess();
    assert.deepEqual(party.map(p => p.mp), [before[0], before[1] - 16]);
});

test("R 重复投掷加逃跑，后排先逃走会退还尚未投出的暗器", () => {
    const {bag, sandbox, press, fight, nextRound} = setup(2);
    bag.addGoods_qt1dr2$(8, 1, 2);
    sandbox.sysRandom = () => 0;
    press(...toss, "ENTER", ...flee);
    nextRound();
    sandbox.sysRandom = () => 1.1 / 2001;
    press("REPEAT");
    assert.equal(bag.getGoodsNum_vux9f0$(8, 1), 0);
    const delta = sandbox.typescript.Long.fromInt(100);
    for (let i = 0; i < 30 && !fight.mIsWin_0; i++) fight.update_s8cxhz$(delta);
    assert.equal(fight.mIsWin_0, true);
    fight.update_s8cxhz$(delta);
    assert.equal(bag.getGoodsNum_vux9f0$(8, 1), 1);
});

test("R 重复攻击法术和用药时分别保留敌方、我方目标", () => {
    const {fmj, party, enemies, bag, fight, actions, press, queued, nextRound} = setup(2);
    const {DatLib} = fmj.lib;
    const spell = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, 1, 1);
    fight.onActionSelected_wwcj9m$(new actions.ActionMagicAttackOne(
        party[0], enemies[1], spell, fight.mMonsterList_0));
    bag.addGoods_qt1dr2$(9, 1, 2);
    press("DOWN", "ENTER", "DOWN", "ENTER", "DOWN", "DOWN", "ENTER", "ENTER", "RIGHT", "ENTER");
    nextRound();
    press("REPEAT");
    const attack = queued().find(a => a instanceof actions.ActionMagicAttackOne);
    const medicine = queued().find(a => a instanceof actions.ActionUseItemOne);
    assert.ok(attack && attack.mTarget === enemies[1]);
    assert.ok(medicine && medicine.mTarget === party[1]);
    assert.equal(bag.getGoodsNum_vux9f0$(9, 1), 0);
});
