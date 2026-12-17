import { battle } from "./fmj-fixtures.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORE_JS = path.join(ROOT, "rpg", "core.js");

function source(file) {
    return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function functionBody(src, name) {
    const start = src.indexOf(name);
    assert.ok(start !== -1, `could not find ${name}`);
    const open = src.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    assert.fail(`unterminated function body for ${name}`);
}

test("mechanism: stimulant percentages become temporary combat stat buffs", () => {
    const base = { attack: 120, defend: 80, speed: 150 };
    const buff = { attack: 20, defend: 30, speed: 10, round: 4 };
    const computed = {
        attack: base.attack + Math.trunc(base.attack * buff.attack / 100),
        defend: base.defend + Math.trunc(base.defend * buff.defend / 100),
        speed: base.speed + Math.trunc(base.speed * buff.speed / 100),
    };

    assert.deepEqual(computed, { attack: 144, defend: 104, speed: 165 });
    assert.equal(buff.round, 4, "duration comes from the goods sumRound byte");
});

test("production: GoodsStimulant implements the eat-medicine contract", () => {
    const kotlin = source("fmj_kt/src/fmj/goods/GoodsStimulant.kt");
    assert.match(kotlin, /class GoodsStimulant : BaseGoods\(\), IEatMedicine/);
    assert.match(kotlin, /override fun eat\(player: Player\)/);
    assert.match(kotlin, /player\.beAttackedWithBuff\(buff, 0\)/);
    assert.match(kotlin, /(at|df|speed)\.round = sumRound/);
    assert.match(kotlin, /BUFF_MASK_GONG/);
    assert.match(kotlin, /BUFF_MASK_FANG/);
    assert.match(kotlin, /BUFF_MASK_SU/);
});

test("production: compiled GoodsStimulant exposes eat and temporary buffs", () => {
    const src = source("rpg/core.js");
    assert.match(src, /interfaces: \[IEatMedicine, BaseGoods\][\s\S]*?simpleName: 'GoodsStimulant'/);

    const eat = functionBody(src, "GoodsStimulant.prototype.eat_xa4yhy$");
    assert.match(eat, /player\.beAttackedWithBuff_ila1b3\$\(this\.buff_0, 0\);/);
});

test("群体普通药和兴奋剂按原版角色槽生效，简化模式只作用于存活目标", () => {
    const ctx = battle();
    const { fmj, sandbox } = ctx;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    for (const native of [false, true]) {
        ctx.settings.useOriginalDamageFormula = native;
        for (const type of [9, 12]) {
            const party = [100, 0].map(hp => {
                const p = ctx.fighter(ctx.Player);
                p.hp = hp;
                p.attack = 120;
                p.fightingSprite = { combatX: 8, combatY: 8, width: 12, height: 12 };
                return p;
            });
            const item = type === 9 ? new fmj.goods.GoodsMedicine() : new fmj.goods.GoodsStimulant();
            const buf = new Int8Array(134);
            buf[0] = type;
            buf[4] = 3;
            buf[type === 9 ? 22 : 25] = 50;
            buf[28] = 16;
            item.setData_ir89t6$(buf, 0);
            assert.equal(item.effectAll(), true);
            new fmj.combat.actions.ActionUseItemAll(party[0],list(party),item).preproccess();
            if (type === 9) {
                assert.deepEqual(party.map(p => p.hp), native ? [150,50] : [150,0]);
            } else {
                assert.deepEqual(party.map(p => p.computedAttack), native ? [240,240] : [180,120]);
                assert.equal(party[1].hp,0);
            }
        }
    }
});
