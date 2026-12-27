import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

// 用真实桥接层、引擎及内置 ROM 走到游戏内的存档菜单。仅替换网络、DOM 和计时器。
export function boot(romFirst, libId = "SGBY", period = 1, playerName) {
    const libPath = "libs/" + libId + ".lib";
    const storage = {
        "baye/libpath": libPath,
        removeItem(key) { delete this[key]; },
    };
    const timers = [];
    const ready = [];
    let now = 0;
    let nextId = 0;
    let domReady = false;
    const error = {};
    const canvas = {
        getContext: () => ({
            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            putImageData() {},
        }),
    };
    const page = vm.createContext({
        Storage: class {},
        localStorage: storage,
        navigator: { userAgent: "Desktop" },
        location: { href: "https://bbk.test/sanguobaye/pc.html" },
        console: { log() {}, warn() {}, error: console.error },
        alert: assert.fail,
        prompt: (question, initial) => playerName ?? initial,
        document: { currentScript: null, getElementById: id => id === "lcd" ? canvas : error },
        $: fn => domReady ? fn() : ready.push(fn),
        performance: { now: () => now },
        setTimeout(fn, delay = 0) {
            timers.push({ fn, due: now + delay, id: ++nextId });
            return nextId;
        },
        clearTimeout(id) {
            const i = timers.findIndex(t => t.id === id);
            if (i !== -1) timers.splice(i, 1);
        },
        atob, btoa,
    });
    page.window = page;
    for (const filename of [
        "js/encoding-indexes.js", "js/encoding.js", "js/sprintf.js",
        "sanguobaye/js/bridge.js", "sanguobaye/js/backup.js",
        "js/lcd.js", "sanguobaye/js/baye.js",
    ]) {
        vm.runInContext(readFileSync(filename, "utf8"), page, { filename });
    }
    let starts = 0;
    const main = page._main;
    page._main = () => {
        assert.equal(typeof page.baye.resizeScreen, "function");
        starts++;
        main();
    };
    let finishRom;
    page.loadLibFromUrl = (url, done) => {
        assert.equal(url, libPath);
        finishRom = () => {
            page.dynLib = readFileSync("sanguobaye/" + url).toString("hex");
            done();
        };
    };
    function finishDom() {
        domReady = true;
        ready.forEach(fn => fn());
    }
    page.lcdInit();
    page.bayeMain();
    // 另一标签在 ROM 返回前就切换到无痕版。
    storage["baye/libpath"] = "libs/whxf.lib";
    if (romFirst) finishRom(); else finishDom();
    assert.equal(starts, 0);
    if (romFirst) finishDom(); else finishRom();
    assert.equal(starts, 1);

    function advance(steps) {
        for (let i = 0; i < steps; i++) {
            timers.sort((a, b) => a.due - b.due);
            const timer = timers.shift();
            assert.ok(timer);
            now = timer.due;
            timer.fn();
        }
    }
    function press(key, steps) {
        page.sendKey(key);
        advance(steps);
    }
    advance(1500);
    press(page.VK_ENTER, 120);
    for (let i = 1; i < period; i++) press(page.VK_DOWN, 120);
    const steps = libId === "sc-mod" || period === 2 ? 20 : 9;
    for (let i = 0; i < steps; i++) press(page.VK_ENTER, 120);
    function saveFirstSlot() {
        for (const key of [page.VK_EXIT, page.VK_DOWN, page.VK_ENTER, page.VK_ENTER]) {
            press(key, 150);
        }
    }
    return { page, storage, error, saveFirstSlot };
}
