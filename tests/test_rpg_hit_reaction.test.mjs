import test from "node:test";
import assert from "node:assert/strict";
import { battle } from "./fmj-fixtures.mjs";

// 伏魔记 1.3 $2afb2 → $28f9f 绘制前三帧，按原阵位取相对位移。
const monsterHit = [[-2, -2], [-4, -4], [-2, 0]];
const playerHit = [[2, 2], [4, 4], [-2, 0]];

function scene() {
    const { fmj, sandbox, fighter, Player, Monster, settings } = battle();
    const { DatLib } = fmj.lib;
    const list = sandbox.typescript.typescript.collections.listOf_i5x0yv$;
    const canvas = sandbox["game.core"].graphics.Canvas_init();
    const delta = sandbox.typescript.Long.fromInt(40);
    settings.allowMiss = false;
    function actor(Type, x, y) {
        const c = fighter(Type);
        c.attack = 180;
        c.defend = 50;
        const type = Type === Player ? DatLib.ResType.PIC : DatLib.ResType.ACP;
        const sprite = c.fightingSprite = new fmj.characters.FightingSprite(type, 1);
        sprite.setCombatPos_vux9f0$(x, y);
        const left = c.combatLeft, top = c.combatTop;
        c.moves = [];
        // Record the final blit, including ordinary draws before and after impact.
        sprite.mImage_0 = Object.create(sprite.mImage_0);
        sprite.mImage_0.draw_tj1hu5$ = (_, frame, drawX, drawY) => {
            c.moves.push([drawX - left, drawY - top]);
        };
        return c;
    }
    const player = actor(Player, 76, 70);
    const foes = [actor(Monster, 20, 34), actor(Monster, 52, 24), actor(Monster, 90, 21)];
    const fight = new fmj.combat.Combat({game: {playerList: list([player])}});
    fight.mPlayerList_0 = list([player]);
    fight.mMonsterList_0 = list(foes);
    fight.mCombatState_0 = fight.mCombatState_0.constructor.valueOf_61zpoe$("PerformAction");
    function run(action, targets) {
        const positions = targets.map(t => [t.combatX, t.combatY]);
        fight.mActionExecutor_0.mCurrentAction_0 = action;
        action.preproccess();
        for (let tick = 0; action.update_s8cxhz$(delta); tick++) {
            assert.ok(tick < 300);
            fight.draw_9in0vv$(canvas);
            assert.deepEqual(targets.map(t => [t.combatX, t.combatY]), positions);
        }
        action.postExecute();
    }
    return { actions: fmj.combat.actions, player, foes, run, list, sandbox, settings, DatLib };
}

function moving(target) {
    assert.deepEqual(target.moves.at(-1), [0, 0]);
    return target.moves.filter(([x, y]) => x || y);
}

test("普攻命中后按原机方向后退、回弹并复位，未选中敌人保持静止", () => {
    const { actions, player, foes, run } = scene();
    run(new actions.ActionPhysicalAttackOne(player, foes[1]), foes);
    assert.deepEqual(foes.map(moving), [[], monsterHit, []]);
    assert.deepEqual(foes[1].moves.slice(8, 13), [[0, 0], ...monsterHit, [0, 0]]);
});

test("玩家受击方向相反，动作结束后恢复站姿", () => {
    const { actions, player, foes, run } = scene();
    run(new actions.ActionPhysicalAttackOne(foes[0], player), [player]);
    assert.deepEqual(moving(player), playerHit);
    assert.equal(player.fightingSprite.currentFrame, 1);
});

test("群体普攻只晃动实际扣血者，包含本次击杀，跳过闪避者", () => {
    const { actions, player, foes, run, list, settings, sandbox } = scene();
    settings.allowMiss = true;
    const rolls = [100, 0, 100];
    sandbox.sysRandom = () => rolls.shift() / 2001;
    foes[0].hp = 1;
    run(new actions.ActionPhysicalAttackAll(player, list(foes)), foes);
    assert.equal(foes[0].isVisiable, false);
    assert.equal(foes[1].missed, true);
    assert.deepEqual(foes.map(moving), [monsterHit, [], monsterHit]);
});

test("攻击法术与投掷在特效结束后播放同样的受击动作", () => {
    const { actions, player, foes, run, list, DatLib } = scene();
    const spell = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, 1, 4);
    run(new actions.ActionMagicAttackAll(player, list(foes), spell), foes);
    assert.deepEqual(foes.map(moving), [monsterHit, monsterHit, monsterHit]);
    const item = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.GRS, 8, 17);
    run(new actions.ActionThrowItemOne(player, foes[0], item), foes);
    assert.deepEqual(foes.map(moving), [[...monsterHit, ...monsterHit], monsterHit, monsterHit]);
});

test("单体合击只晃动选中目标，混乱自伤也会回到原位", () => {
    const { actions, player, foes, run, list } = scene();
    player.coopMagicIndex = 1;
    const coop = actions.ActionCoopMagic.Companion.create_wrs8vq$(
        player, list([player]), list(foes), foes[2]);
    run(coop, foes);
    assert.deepEqual(foes.map(moving), [[], [], monsterHit]);
    run(new actions.ActionSelfHurt(foes[0]), []);
    assert.deepEqual(foes[0].moves.slice(-1), [[0, 0]]);
    assert.deepEqual(moving(foes[0]).slice(-3), monsterHit);
});
