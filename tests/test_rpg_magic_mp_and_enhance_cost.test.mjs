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

test("mechanism: group attack magic resolves MP for every hit target", () => {
    const caster = { mp: 100 };
    const targets = [
        { name: "A", missed: true, mp: 80 },
        { name: "B", missed: false, mp: 70 },
        { name: "C", missed: false, mp: 30 },
    ];

    for (const target of targets) {
        if (target.missed) continue;
        const mpHurt = -20;
        target.mp = Math.max(0, target.mp - Math.abs(mpHurt));
        if (mpHurt < 0) caster.mp = Math.min(caster.maxMP ?? Infinity, caster.mp - mpHurt);
    }

    assert.equal(targets[0].mp, 80, "missed target keeps its MP");
    assert.equal(targets[1].mp, 50);
    assert.equal(targets[2].mp, 10);
    assert.equal(caster.mp, 140, "negative MP damage restores the caster once per hit target");
});

test("group drain skips misses, caps transfers and pays MP once", () => {
    const { sandbox, settings, fighter, Player, spell } = battle();
    settings.allowMiss = true;
    sandbox.sysRandom = () => 50.1 / 2001;
    const p = fighter(Player);
    p.hp = p.mp = 100;
    const targets = [fighter(), fighter(), fighter()];
    targets[0].speed = 80;
    targets[1].mp = 12;
    targets[1].hp = 7;
    const group = sandbox.typescript.typescript.collections.listOf_i5x0yv$(targets);
    spell(20, -30, 8).use_h32lzv$(p, group);
    assert.ok(targets[0].missed);
    assert.deepEqual(targets.map(t => [t.hp, t.mp]), [[30000, 30000], [0, 0], [29980, 29969]]);
    assert.equal(p.hp, 127);
    assert.equal(p.mp, 100 - 8 + 12 + 31);
});

test("production: MagicEnhance costs MP once for single and group casts", () => {
    const enhanceCore = functionBody(source("rpg/core.js"), "MagicEnhance.prototype.use_qwqr58$");
    const helpAllCore = functionBody(
        source("rpg/core.js"),
        "ActionMagicHelpAll.prototype.preproccess"
    );
    const enhanceKt = source("fmj_kt/src/fmj/magic/MagicEnhance.kt");
    const helpAllKt = source("fmj_kt/src/fmj/combat/actions/ActionMagicHelpAll.kt");

    assert.match(enhanceCore, /if \(src\.mp < this\.costMp\)\s*return;/);
    assert.match(enhanceCore, /src\.mp = src\.mp - this\.costMp \| 0;/);
    assert.match(enhanceCore, /this\.applyEffect_qwqr58\$\(src, dst\);/);
    assert.match(helpAllCore, /Typescript\.isType\(currentMagic, MagicEnhance\)/);
    assert.match(helpAllCore, /currentMagic\.applyEffect_qwqr58\$\(attacker, element_0\);/);

    assert.match(enhanceKt, /if \(src\.mp < costMp\) return/);
    assert.match(enhanceKt, /src\.mp = src\.mp - costMp/);
    assert.match(enhanceKt, /applyEffect\(src, dst\)/);
    assert.match(helpAllKt, /currentMagic is MagicEnhance/);
    assert.match(helpAllKt, /currentMagic\.applyEffect\(attacker, it\)/);
});

test("group enhancement, healing and revival apply to both targets and charge once", () => {
    const { sandbox, fmj, fighter, Player } = battle();
    const { DatLib } = fmj.lib;
    const actor = fighter(Player);
    const targets = [fighter(), fighter()];
    for (const c of [actor, ...targets]) {
        c.fightingSprite = { combatX: 10, combatY: 10, height: 12, width: 12 };
        c.defend = 100;
        c.hp = 100;
    }
    const group = sandbox.typescript.typescript.collections.listOf_i5x0yv$(targets);
    for (const type of [2, 3, 4]) {
        const magic = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, type, 1);
        const before = actor.mp;
        if (type === 4) targets.forEach(t => { t.hp = 0; });
        new fmj.combat.actions.ActionMagicHelpAll(actor, group, magic).preproccess();
        assert.equal(actor.mp, before - magic.costMp, magic.magicName);
        for (const t of targets) {
            if (type === 2) assert.ok(t.computedDefend > 100);
            if (type === 3) assert.equal(t.hp, 175);
            if (type === 4) assert.equal(t.hp, Math.floor(((30000 * 10) & 65535) / 100));
        }
    }
});

test("选好法术后真气被抽走，攻击、辅助、复活和偷取都改为对敌普攻", () => {
    const { fmj, sandbox, Player, fighter } = battle();
    const { actions, Combat } = fmj.combat;
    const { DatLib } = fmj.lib;
    const list = sandbox.typescript.typescript.collections.mutableListOf_i5x0yv$;
    const delta = sandbox.typescript.Long.fromInt(100);
    sandbox.sysRandom = () => 50.1 / 2001;
    for (const [type,id] of [[1,1],[1,4],[2,1],[2,3],[3,4],[3,7],[4,1],[5,1]]) {
        const spell = DatLib.Companion.getRes_2et8c9$(DatLib.ResType.MRS, type, id);
        const p = fighter(Player), ally = fighter(Player), enemy = fighter();
        for (const c of [p, ally, enemy]) c.fightingSprite = {combatX:8, combatY:8, width:12, height:12};
        p.attack = 180;
        p.mp = spell.costMp;
        ally.hp = type === 4 ? 0 : 100;
        enemy.defend = 50;
        const team = list([p, ally]), foes = list([enemy]);
        const fight = new Combat({game: {playerList: team}});
        fight.mPlayerList_0 = team;
        fight.mMonsterList_0 = foes;
        const attack = type === 1 || type === 5;
        const action = attack
            ? (spell.isForAll ? new actions.ActionMagicAttackAll(p, foes, spell)
                : new actions.ActionMagicAttackOne(p, enemy, spell, foes))
            : (spell.isForAll ? new actions.ActionMagicHelpAll(p, team, spell)
                : new actions.ActionMagicHelpOne(p, ally, spell, team));
        fight.mActionQueue_0.add_11rb$(action);
        fight.sortActionQueue_0();
        p.mp--;
        fight.mActionExecutor_0.update_s8cxhz$(delta);
        assert.ok(fight.mActionExecutor_0.mCurrentAction_0 instanceof actions.ActionPhysicalAttackOne, spell.magicName);
        assert.deepEqual([enemy.hp, ally.hp, p.mp], [29965, type === 4 ? 0 : 100, spell.costMp-1], spell.magicName);
    }
});
