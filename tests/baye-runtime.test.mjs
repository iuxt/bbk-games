import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "./baye-fixtures.mjs";

const first = "baye//data//sango0.sav";
const second = "baye//data//sango1.sav";

test("ROM 先到时等待桥接完成，跨标签切换版本不改变读写目标", () => {
    const { page, storage, saveFirstSlot } = boot(true);
    const profile = page.BBKBackup.getProfile("baye/SGBY");
    storage[first + "@whxf"] = "OLD-A";
    storage[second + "@whxf"] = "OLD-B";
    saveFirstSlot();
    const files = JSON.parse(storage[profile.slotKey(0)]);
    for (const [index, name] of [first, second].entries()) {
        assert.match(files[index], /^[0-9A-F]+$/i);
        assert.equal(page.bayeLoadFileContent(name), files[index]);
    }
    assert.equal(storage[first + "@whxf"], "OLD-A");
    assert.equal(storage[second + "@whxf"], "OLD-B");

    // 在两次引擎读取回调之间还原另一代，并模拟列档时预读另一个槽位。
    const other = files.map(s => s.toLowerCase());
    assert.notDeepEqual(other, files);
    assert.equal(page.bayeLoadFileContent(first), files[0]);
    assert.equal(page.bayeLoadFileContent("baye//data//sango2.sav"), null);
    storage[profile.slotKey(0)] = JSON.stringify(other);
    assert.equal(page.bayeLoadFileContent(second), files[1]);
    assert.equal(page.bayeLoadFileContent(second), other[1]);
    assert.equal(page.bayeLoadFileContent(first), other[0]);
    storage[profile.slotKey(0)] = JSON.stringify(files);
    assert.equal(page.bayeLoadFileContent(first), files[0]);
    assert.equal(page.bayeLoadFileContent(second), files[1]);
});

test("DOM 先就绪时等待 ROM，游戏内整槽写入失败保留双键旧档，空槽仍为空", () => {
    const { page, storage, error, saveFirstSlot } = boot(false);
    const key = page.BBKBackup.getProfile("baye/SGBY").slotKey(0);
    const key1 = first + "@SGBY";
    const key2 = second + "@SGBY";
    const incoming = [];
    page.localStorage = new Proxy(storage, {
        set(obj, name, value) {
            incoming.push([name, value]);
            throw new Error("QuotaExceededError");
        },
    });
    saveFirstSlot();
    assert.equal(incoming.length, 1);
    assert.equal(incoming[0][0], key);
    assert.match(error.textContent, /存档写入失败/);
    assert.equal(storage[key], undefined);

    const [new1, new2] = JSON.parse(incoming[0][1]);
    const old1 = new1.toLowerCase(), old2 = new2.toLowerCase();
    storage[key1] = old1;
    assert.equal(page.bayeLoadFileContent(first), null);
    storage[key2] = old2;
    page.bayeSaveFileContent(first, new1);
    assert.equal(page.bayeLoadFileContent(first), old1);
    page.bayeSaveFileContent(second, new2);
    assert.equal(incoming.length, 2);
    assert.equal(storage[key1], old1);
    assert.equal(storage[key2], old2);

    page.localStorage = storage;
    page.bayeSaveFileContent(first, new1);
    page.bayeSaveFileContent(second, new2);
    assert.equal(error.hidden, true);
    assert.deepEqual(JSON.parse(storage[key]), [new1, new2]);
    assert.equal(storage[key1], undefined);
    assert.equal(storage[key2], undefined);
    assert.equal(page.bayeLoadFileContent(second), old2);
    assert.equal(page.bayeLoadFileContent(first), new1);
    assert.equal(page.bayeLoadFileContent(second), new2);
});

test("霸哥自制版带 emoji 姓名可进入地图并存档，GBK 显示降级不影响姓名原文", () => {
    const name = "阿勇🎮";
    const { page, storage, saveFirstSlot } = boot(true, "sc-mod", 4, name);
    saveFirstSlot();
    const profile = page.BBKBackup.getProfile("baye/sc-mod");
    const [firstFile] = JSON.parse(storage[profile.slotKey(0)]);
    const bytes = Buffer.from(firstFile, "hex");
    const extra = JSON.parse(bytes.subarray(bytes.indexOf('{"')));
    assert.equal(extra.wanjianame, name);
    const decode = (text, limit) => new TextDecoder("gbk").decode(
        Uint8Array.from(page.encodeBayeText(text, limit))
    );
    assert.equal(decode(name, 16), "阿勇?");
    assert.equal(decode("甲乙", 3), "甲");
    assert.equal(decode("甲🎮乙", 4), "甲?");
});
