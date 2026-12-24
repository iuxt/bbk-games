import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "./baye-fixtures.mjs";

const first = "baye//data//sango0.sav";
const second = "baye//data//sango1.sav";

test("ROM 先到时等待桥接完成，跨标签切换版本不改变读写目标", () => {
    const { page, storage, saveFirstSlot } = boot(true);
    storage[first + "@whxf"] = "OLD-A";
    storage[second + "@whxf"] = "OLD-B";
    saveFirstSlot();
    for (const name of [first, second]) {
        assert.match(storage[name + "@SGBY"], /^[0-9A-F]+$/i);
        assert.equal(page.bayeLoadFileContent(name), storage[name + "@SGBY"]);
    }
    assert.equal(storage[first + "@whxf"], "OLD-A");
    assert.equal(storage[second + "@whxf"], "OLD-B");
});

test("DOM 先就绪时等待 ROM，游戏内第二个文件写入失败保留原槽，空槽仍为空", () => {
    const { page, storage, error, saveFirstSlot } = boot(false);
    const key1 = first + "@SGBY";
    const key2 = second + "@SGBY";
    const incoming = {};
    let failures = 0;
    page.localStorage = new Proxy(storage, {
        set(obj, key, value) {
            incoming[key] = value;
            if (key === key2) {
                failures++;
                throw new Error("QuotaExceededError");
            }
            obj[key] = value;
            return true;
        },
    });
    saveFirstSlot();
    assert.equal(failures, 1);
    assert.match(error.textContent, /存档写入失败/);
    assert.equal(storage[key1], undefined);
    assert.equal(storage[key2], undefined);

    const new1 = incoming[key1], new2 = incoming[key2];
    const old1 = new1.toLowerCase(), old2 = new2.toLowerCase();
    storage[key1] = old1;
    assert.equal(page.bayeLoadFileContent(first), null);
    storage[key2] = old2;
    page.bayeSaveFileContent(first, new1);
    assert.equal(page.bayeLoadFileContent(first), old1);
    page.bayeSaveFileContent(second, new2);
    assert.equal(failures, 2);
    assert.equal(storage[key1], old1);
    assert.equal(storage[key2], old2);

    page.localStorage = storage;
    page.bayeSaveFileContent(first, new1);
    page.bayeSaveFileContent(second, new2);
    assert.equal(error.hidden, true);
    assert.equal(storage[key1], new1);
    assert.equal(storage[key2], new2);
});
