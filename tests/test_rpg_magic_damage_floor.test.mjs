import test from "node:test";
import assert from "node:assert/strict";
import { battle } from "./fmj-fixtures.mjs";

test("startup defaults to native damage and honors the saved formula setting", () => {
    const { settings, sandbox } = battle();
    const key = "sav/fmj_settings_useOriginalDamageFormula";
    for (const [value, expected] of [[undefined, true], ["false", false], ["true", true]]) {
        sandbox.sysStorageSet(key, value);
        settings.initialize();
        assert.equal(settings.useOriginalDamageFormula, expected);
    }
});

test("simplified mode still floors spirit penalties and scales HP and MP together", () => {
    const { settings, fighter, Player, spell } = battle();
    settings.useOriginalDamageFormula = false;
    for (const [caster, target, damage, drain] of [[20, 80, 500, 120], [50, 50, 500, 120], [80, 20, 800, 192]]) {
        const p = fighter(Player), m = fighter();
        p.lingli = caster;
        m.lingli = target;
        spell(500, 120).use_qwqr58$(p, m);
        assert.equal(m.hp, 30000 - damage);
        assert.equal(m.mp, 30000 - drain);
    }
});
