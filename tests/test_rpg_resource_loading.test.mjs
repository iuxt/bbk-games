import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { battle, readRpgLib } from "./fmj-fixtures.mjs";
import "../rpg/rom-store.js";

const catalog = JSON.parse(readFileSync("rpg/roms/catalog.json"));
const { playableCatalog, extractLibFromGam } = globalThis.BBKSimulator;
const games = playableCatalog(catalog);

async function load(id) {
    const storage = new Map([["gameRomId", id], ["gameRomStorageId", id], ["sav/gamesave0-" + id, "keep"]]);
    const store = globalThis.BBKRomStore.create({
        storage: { getItem: k => storage.get(k), removeItem: k => storage.delete(k) },
        extractLibFromGam,
        async fetch(url) {
            const data = readFileSync(new URL("../rpg/" + url, import.meta.url));
            return { ok: true, arrayBuffer: async () => Uint8Array.from(data).buffer };
        },
    });
    const data = await store.load(games);
    assert.equal(storage.get("gameRomStorageId"), id);
    assert.equal(storage.get("sav/gamesave0-" + id), "keep");
    return Buffer.from(data);
}

test("4988 版与旧版分开载入，各自保留存档 ID", async () => {
    assert.equal(new Set(games.map(g => g.id)).size, games.length);
    for (const id of ["elcs", "sgby", "sg_plus"]) assert.ok(!games.some(g => g.id === id));
    for (const id of ["hlsg", "yxzs", "dlwg", "mhxy", "yzcs_2", "ysdl"]) {
        const game = catalog.find(g => g.id === id);
        const old = await load(id);
        const native = await load(id + "-4988");
        assert.ok(old.equals(readRpgLib(id)));
        assert.ok(!old.equals(native));
        assert.ok(native.equals(extractLibFromGam(readFileSync("eebbk/roms/" + game.name + ".gam"))));
    }
});

test("一中传奇2 的 502、英雄战士的必杀按选中版本取值", async () => {
    for (const [suffix, loss, mp, effect] of [["-4988", 2000, 50, 67], ["", 0, 80, 9]]) {
        const ctx = battle(await load("yzcs_2" + suffix));
        const db = ctx.fmj.lib.DatLib;
        const item = db.Companion.getRes_2et8c9$(db.ResType.GRS, 8, 1);
        assert.equal(item.name, "502");
        assert.ok(item.effectAll());
        assert.equal(item.affectHp, loss);
        const lib = await load("yxzs" + suffix);
        const other = battle(lib).fmj.lib.DatLib;
        const spell = other.Companion.getRes_2et8c9$(other.ResType.MRS, 1, 4);
        assert.deepEqual([spell.magicName, spell.costMp], ["必杀", mp]);
        let i = 16;
        while (i < 8192 && !(lib[i] === 4 && lib[i + 1] === 1 && lib[i + 2] === 4)) i += 3;
        assert.ok(i < 8192);
        const j = 8192 + i - 16;
        assert.equal(lib[lib[j] * 16384 + lib.readUInt16LE(j + 1) + 5], effect);
        // 4988 的技能指向 67，但包中没有这张特效。只保留空动画。
        assert.equal(spell.magicAni.index, suffix ? 0 : effect);
    }
});

test("真三国志的缺失技能不占用菜单，也不会让后续法术提前习得", () => {
    const db = battle(readRpgLib("zsgz")).fmj.lib.DatLib;
    const chain = db.Companion.getRes_2et8c9$(db.ResType.MLR, 1, 1);
    assert.equal(chain.getMagicCount(), 3);
    assert.equal(chain.getMagic_za3lpa$(0), null);
    assert.equal(chain.getMagic_za3lpa$(1).magicName, "蓄气");
    chain.learnNum = 1;
    assert.equal(chain.getAllLearntMagics().size, 0);
    chain.learnNum = 2;
    assert.equal(chain.getAllLearntMagics().size, 1);
});

test("逐库启动并读取敌人、法术和投掷物，坏图不越界读取下一条资源", async t => {
    const focus = ["cq", "dlwg", "ltfyl", "zsgz", "yxts", "yxts_wgb", "xj4_myx", "ltcq"];
    const selected = process.env.FMJ_COMPARE_ALL === "1" ? games : games.filter(g => focus.includes(g.id));
    let count = 0;
    for (const {id} of selected) {
        const lib = await load(id);
        const { fmj, sandbox } = battle(lib);
        assert.ok(sandbox.game.updateInterval, id);
        const db = fmj.lib.DatLib;
        for (let i = 16, j = 8192; i < 8192 && lib[i] !== 255; i += 3, j += 3) {
            const [kind, type, index] = lib.subarray(i, i + 3);
            if (!(kind === 3 && type === 3 || kind === 4 || kind === 6 && (type === 7 || type === 8))) continue;
            const resource = db.Companion.getRes_2et8c9$(db.ResType[({3:"ARS",4:"MRS",6:"GRS"})[kind]], type, index);
            const offset = lib[j] * 16384 + lib.readUInt16LE(j + 1);
            if (id === "ltcq" && kind === 3 && [11,12].includes(index)) {
                assert.ok(lib.subarray(offset, offset + 6).every(v => v === 255));
                assert.ok(resource == null);
                continue;
            }
            assert.ok(resource, [id, kind, type, index].join("/"));
            if (id === "yxts" && kind === 4 && type === 1 && index === 13) {
                const images = resource.magicAni.mImage_0;
                assert.equal(images.length, 8);
                assert.ok(images.every(image => image.number === 0));
            }
            count++;
        }
    }
    t.diagnostic(selected.length + " games, " + count + " combat records");
});
