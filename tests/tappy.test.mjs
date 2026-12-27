import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

test("魔塔和三国虚拟键取消触摸后第一次点击有效，滚动和合成点击不会误触发", () => {
    const handlers = {};
    const taps = [];
    const button = {};
    function jQuery(element) {
        return {
            each(fn) { fn.call(element); return this; },
            bind(events, fn) {
                for (const name of events.split(" ")) handlers[name.split(".")[0]] = fn;
                return this;
            },
            attr() {},
            trigger(event) { taps.push(event); },
        };
    }
    jQuery.event = { special: {} };
    const source = readFileSync(new URL("../js/tappy.js", import.meta.url), "utf8");
    vm.runInNewContext(source, { jQuery, setTimeout() {}, clearTimeout() {} });
    jQuery.event.special.tap.add.call(button, {});
    function send(type, x = 0) {
        handlers[type]?.({
            type, target: button, preventDefault() {},
            originalEvent: { touches: [{ pageX: x, pageY: 0 }] },
        });
    }
    send("touchstart");
    send("touchmove", 11);
    send("touchcancel");
    send("touchstart");
    send("touchend");
    assert.deepEqual(taps, ["tap"]);
    send("click");
    send("touchstart");
    send("touchmove", 11);
    send("touchend");
    assert.deepEqual(taps, ["tap"]);
    send("touchstart");
    send("touchend");
    assert.deepEqual(taps, ["tap", "tap"]);
});
