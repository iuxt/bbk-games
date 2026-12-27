import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "./baye-fixtures.mjs";

await import("../sanguobaye/js/backup.js");

const B = globalThis.BBKBackup;
const SGBY = B.getProfile("baye/SGBY");
const WHXF = B.getProfile("baye/whxf");
const SCMOD = B.getProfile("baye/sc-mod");

function savePair(profile, period) {
    const { storage, saveFirstSlot } = boot(true, profile.id.split("/")[1], period);
    saveFirstSlot();
    const files = B.readSlotFiles(profile, 0, key => storage[key]);
    assert.ok(files, profile.id + " 引擎输出应通过校验");
    return files;
}

const sgby = savePair(SGBY, 1);
const whxf = savePair(WHXF, 2);
const mod = savePair(SCMOD, 4);

function makeStore(initial = {}) {
    const values = { ...initial };
    return {
        get: (key) => (key in values ? values[key] : null),
        set(key, value) {
            values[key] = String(value);
        },
        remove(key) {
            delete values[key];
        },
        raw: values,
    };
}

test("三个当前版本对应独立存档空间", () => {
    assert.equal(SGBY.slotKey(0), "baye/slot/SGBY/0");
    assert.equal(WHXF.slotKey(1), "baye/slot/whxf/1");
    assert.equal(SCMOD.slotKey(2), "baye/slot/sc-mod/2");
    assert.deepEqual(
        SGBY.slotKeys(0),
        [
            "baye//data//sango0.sav@SGBY",
            "baye//data//sango1.sav@SGBY",
        ]
    );
    assert.deepEqual(
        WHXF.slotKeys(1),
        [
            "baye//data//sango2.sav@whxf",
            "baye//data//sango3.sav@whxf",
        ]
    );
    assert.deepEqual(
        SCMOD.slotKeys(2),
        [
            "baye//data//sango4.sav@sc-mod",
            "baye//data//sango5.sav@sc-mod",
        ]
    );
    assert.deepEqual(
        B.BAYE_LIBS.map((lib) => lib.id),
        ["SGBY", "whxf", "sc-mod"]
    );
});

test("导出当前格式并标注来源版本", () => {
    const store = makeStore({
        "baye//data//sango0.sav@SGBY": sgby[0],
        "baye//data//sango1.sav@SGBY": sgby[1],
    });

    assert.deepEqual(B.buildExportPayload(SGBY, 0, store.get), {
        app: "bbk-games",
        type: "bbk-save-slot",
        ver: 2,
        game: "baye/SGBY",
        gameName: "三国霸业-原版精修",
        slot: 0,
        files: sgby,
    });
});

test("空槽不导出", () => {
    assert.equal(B.buildExportPayload(SGBY, 0, makeStore().get), null);
});

test("不同版本的存档互不可见", () => {
    const store = makeStore({
        "baye//data//sango0.sav@SGBY": sgby[0],
        "baye//data//sango1.sav@SGBY": sgby[1],
        "baye//data//sango0.sav@whxf": whxf[0],
        "baye//data//sango1.sav@whxf": whxf[1],
    });

    assert.deepEqual(
        B.buildExportPayload(SGBY, 0, store.get).files,
        sgby
    );
    assert.deepEqual(
        B.buildExportPayload(WHXF, 0, store.get).files,
        whxf
    );
});

test("解析器只接受当前完整格式", () => {
    const valid = {
        app: "bbk-games",
        type: "bbk-save-slot",
        ver: 2,
        game: "baye/SGBY",
        gameName: "三国霸业-原版精修",
        slot: 0,
        files: sgby,
    };

    assert.deepEqual(B.parseBackup(valid), {
        profileId: "baye/SGBY",
        slot: 0,
        files: sgby,
    });
    assert.equal(B.parseBackup({ ...valid, app: "other" }), null);
    assert.equal(B.parseBackup({ ...valid, type: "other" }), null);
    assert.equal(B.parseBackup({ ...valid, ver: 1 }), null);
    assert.equal(B.parseBackup({ ...valid, game: "unknown" }), null);
    assert.equal(B.parseBackup({ ...valid, slot: 3 }), null);
    assert.equal(B.parseBackup({ ...valid, files: [sgby[0]] }), null);
});

test("还原严格匹配版本", () => {
    const parsed = {
        profileId: "baye/SGBY",
        slot: 0,
        files: sgby,
    };

    assert.equal(B.canRestore(parsed, SGBY), true);
    assert.equal(B.canRestore(parsed, WHXF), false);
    assert.equal(B.canRestore(parsed, null), false);
    assert.equal(B.canRestore(null, SGBY), false);
});

test("备份可以还原到同版本的其他槽位", () => {
    const store = makeStore({
        "baye//data//sango0.sav@SGBY": sgby[0],
        "baye//data//sango1.sav@SGBY": sgby[1],
    });
    const payload = B.buildExportPayload(SGBY, 0, store.get);
    const parsed = B.parseBackup(payload);

    assert.equal(B.applyRestore(SGBY, 2, parsed.files, store.set), true);
    assert.deepEqual(B.readSlotFiles(SGBY, 2, store.get), sgby);
    assert.equal(store.get(WHXF.slotKey(2)), null);
});

test("Unicode 存档内容无损往返", () => {
    const text = "中文/emoji🎮/换行\n数据";
    const bytes = Buffer.from(mod[0], "hex");
    const split = bytes.indexOf('{"');
    assert.ok(split > 0);
    const extra = JSON.parse(bytes.subarray(split));
    extra.wanjianame = text;
    const content = mod[0].slice(0, split * 2) + Buffer.from(JSON.stringify(extra)).toString("hex");
    const store = makeStore({
        "baye//data//sango2.sav@sc-mod": content,
        "baye//data//sango3.sav@sc-mod": mod[1],
    });
    const parsed = B.parseBackup(
        B.buildExportPayload(SCMOD, 1, store.get)
    );

    assert.equal(
        B.applyRestore(SCMOD, 2, parsed.files, store.set),
        true
    );
    assert.deepEqual(B.readSlotFiles(SCMOD, 2, store.get), [content, mod[1]]);
});

test("整槽写入失败保留双键旧档，成功后仅清理该槽旧键", () => {
    const store = makeStore({
        "baye//data//sango0.sav@SGBY": sgby[0].toLowerCase(),
        "baye//data//sango1.sav@SGBY": sgby[1].toLowerCase(),
    });
    store.set(SGBY.slotKeys(1)[0], "KEEP");
    assert.equal(B.applyRestore(SGBY, 0, sgby, () => false, store.get, store.remove), false);
    assert.equal(store.raw["baye//data//sango0.sav@SGBY"], sgby[0].toLowerCase());
    assert.equal(store.raw["baye//data//sango1.sav@SGBY"], sgby[1].toLowerCase());
    assert.equal(B.applyRestore(SGBY, 0, sgby, store.set, store.get, store.remove), true);
    assert.deepEqual(SGBY.slotKeys(0).map(store.get), [null, null]);
    assert.equal(store.get(SGBY.slotKeys(1)[0]), "KEEP");
    assert.deepEqual(B.readSlotFiles(SGBY, 0, store.get), sgby);
});

test("写入异常时空槽仍为空，已有整槽存档不变", () => {
    const store = makeStore();
    const fail = () => { throw new Error("QuotaExceededError"); };
    assert.equal(B.applyRestore(SGBY, 0, sgby, fail, store.get, store.remove), false);
    assert.deepEqual(store.raw, {});
    store.set(SGBY.slotKey(0), JSON.stringify(sgby));
    assert.equal(B.applyRestore(SGBY, 0, sgby.map(s => s.toLowerCase()), fail, store.get, store.remove), false);
    assert.deepEqual(B.readSlotFiles(SGBY, 0, store.get), sgby);
});

test("同版本同槽交错还原只提交完整的一代", () => {
    const store = makeStore();
    const other = savePair(SGBY, 2);
    const writes = [];
    let restored;
    const write = (key, value) => {
        writes.push(key);
        store.set(key, value);
    };
    const ok = B.applyRestore(SGBY, 0, sgby, (key, value) => {
        write(key, value);
        if (writes.length === 1) restored = B.applyRestore(SGBY, 0, other, write);
    });
    assert.equal(ok, true);
    assert.equal(restored, true);
    assert.deepEqual(writes, [SGBY.slotKey(0), SGBY.slotKey(0)]);
    assert.deepEqual(B.readSlotFiles(SGBY, 0, store.get), other);
});

test("新档损坏时不回退旧档，双键读取期间发生迁移可重读新档", () => {
    const store = makeStore();
    const legacy = SGBY.slotKeys(0);
    legacy.forEach((key, i) => store.set(key, sgby[i]));
    store.set(SGBY.slotKey(0), "{");
    assert.equal(B.readSlotFiles(SGBY, 0, store.get), null);
    store.remove(SGBY.slotKey(0));
    const next = sgby.map(s => s.toLowerCase());
    const result = B.readSlotFiles(SGBY, 0, key => {
        if (key === legacy[1]) B.applyRestore(SGBY, 0, next, store.set, store.get, store.remove);
        return store.get(key);
    });
    assert.deepEqual(result, next);
});

test("非法槽位和文件结构不会写入", () => {
    const store = makeStore();

    assert.equal(B.applyRestore(SGBY, -1, sgby, store.set), false);
    assert.equal(B.applyRestore(SGBY, 0, ["A"], store.set), false);
    assert.equal(B.applyRestore(SGBY, 0, ["A", {}], store.set), false);
    assert.deepEqual(store.raw, {});
});

test("备份文件名包含版本和槽位", () => {
    assert.equal(
        B.fileName(SGBY, 0, "20260729"),
        "bbk-baye-SGBY-save-1-20260729.json"
    );
    assert.equal(
        B.fileName(SCMOD, 2, "20260729"),
        "bbk-baye-sc-mod-save-3-20260729.json"
    );
});

test("从当前库路径提取版本标识", () => {
    assert.equal(B.libIdFromPath("libs/SGBY.lib"), "SGBY");
    assert.equal(B.libIdFromPath("libs/whxf.lib"), "whxf");
    assert.equal(B.libIdFromPath("libs/sc-mod.lib"), "sc-mod");
    assert.equal(B.libIdFromPath(""), "");
});

test("存档缺少任一文件时不允许导出或覆盖其它槽", () => {
    for (const files of [["", sgby[1]], [sgby[0], ""], ["", ""]]) {
        const source = makeStore();
        SGBY.slotKeys(0).forEach((key, index) => {
            if (files[index]) source.set(key, files[index]);
        });
        assert.equal(B.buildExportPayload(SGBY, 0, source.get), null);
        assert.equal(B.parseBackup({
            app: "bbk-games", type: "bbk-save-slot", ver: 2, game: SGBY.id, slot: 0, files
        }), null);
        assert.equal(B.applyRestore(SGBY, 1, files, assert.fail), false);
    }
});

test("完整的十六进制编码、时期、人数、队列边界和 MOD 扩展在覆盖前都要校验", () => {
    const [a, b] = sgby;
    const [modData, modCities] = mod;
    const badCity = Buffer.from(b, "hex");
    badCity.writeUInt16LE(201, 3130 + 31);
    const invalid = [
        [SGBY, ["garbage", "garbage"]],
        [SGBY, ["00", "00"]],
        [SGBY, ["00" + a.slice(2), b]],
        [SGBY, ["9300" + a.slice(4), b]],
        [SGBY, [a.slice(0, 4) + "FFFF" + a.slice(8), b]],
        [SGBY, [a.slice(0, 8) + "C800" + a.slice(12), b]],
        [SGBY, [a.slice(0, 22) + "0D" + a.slice(24), b]],
        [SGBY, [a.slice(0, -2), b]],
        [SGBY, [a, b.slice(0, -2)]],
        [SGBY, [a, b.slice(0, -1) + "Z"]],
        [SGBY, [a, "0".repeat(b.length)]],
        [SGBY, [a, badCity.toString("hex")]],
        [SGBY, whxf],
        [WHXF, ["9301" + whxf[0].slice(4), whxf[1]]],
        [SCMOD, [modData.slice(0, -2), modCities]],
        [SCMOD, [modData.replace(/62616765/i, "62616421"), modCities]],
    ];
    for (const [profile, files] of invalid) {
        const store = makeStore();
        const original = profile === SCMOD ? mod : profile === WHXF ? whxf : sgby;
        assert.ok(B.applyRestore(profile, 0, original, store.set));
        const payload = B.buildExportPayload(profile, 0, store.get);
        assert.equal(B.parseBackup({ ...payload, files }), null);
        assert.equal(B.applyRestore(profile, 0, files, store.set, store.get, store.remove), false);
        assert.deepEqual(B.readSlotFiles(profile, 0, store.get), original);
    }
});
