import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootDictionaries, createDictionary, stepDictionaries, withWasmBytes } from "./eebbk-fixtures.mjs";
import "../eebbk/glue.js";

function press(mod, key, frames = 160) {
  mod._web_keydown(key);
  stepDictionaries(frames, mod);
}

function launch(mod, rom) {
  assert.equal(withWasmBytes(mod, rom, mod._web_load_game), 1);
}

function snapshot(mod) {
  return withWasmBytes(mod, new Uint8Array(mod._web_save_size()), (ptr, size) => {
    mod._web_save(ptr);
    return mod.HEAPU8.slice(ptr, ptr + size);
  });
}

function hasInk(mod) {
  const start = mod._web_get_framebuffer_rgba();
  const end = start + 4 * mod._web_get_fb_width() * mod._web_get_fb_height();
  for (let p = start; p < end; p += 4) if (mod.HEAPU8[p] === 0) return true;
  return false;
}

for (const { entry, text, interval, result } of [
  { entry: [0x02, 0x2f], text: "apple", interval: 12, result: "ap=ple" }, // 双解
  { entry: [0x02, 0x2f], text: "hug", interval: 0, result: "hug" },
  { entry: [0x02, 0x2f], text: "computer", interval: 12, result: "*com=put=er" },
  { entry: [0x02, 0x2f], text: "about", interval: 12, result: "*a=bout1" }, // 词头含音节分隔和同形词序号
  { entry: [0x0b], text: "shi", interval: 0, result: "时" }, // 现代汉语
]) {
  test(`词典连续输入 ${text} 时保留全部字母，查询并朗读正确词条`, async () => {
    const spoken = [];
    const mod = await createDictionary({
      onDictionarySpeech(bytes) { spoken.push(new TextDecoder("gb18030").decode(bytes)); },
    });
    bootDictionaries(mod);
    for (const key of entry) press(mod, key);
    for (const key of text) press(mod, globalThis.BBK4988Glue.pcKeyToEmuKey({ key }), interval);
    stepDictionaries(500, mod);
    if (text === "shi") press(mod, 0x09); // 选第二个候选汉字
    press(mod, 0x2f);
    press(mod, 0x31);
    assert.deepEqual(spoken, [result]);
  });
}

test("现代汉语在查词途中按发音，等到固件处理该键时只读一次新词条", async () => {
  const spoken = [];
  const mod = await createDictionary({
    onDictionarySpeech(bytes) { spoken.push(new TextDecoder("gb18030").decode(bytes)); },
  });
  bootDictionaries(mod);
  for (const key of [0x0b, 0x19, 0x1d, 0x17, 0x09]) press(mod, key); // 4 → shi → 时
  press(mod, 0x2f, 12);
  press(mod, 0x31);
  assert.deepEqual(spoken, ["时"]);
  press(mod, 0x31);
  assert.deepEqual(spoken, ["时", "时"]);
  press(mod, 0x2e);
  press(mod, 0x2f, 12);
  press(mod, 0x31, 1);
  press(mod, 0x2e);
  assert.deepEqual(spoken, ["时", "时"], "跳出应取消查词期间排队的发音");
});

for (const [name, entry, first, next] of [
  ["朗文英汉", [0x08], "A,a", "A"],
  ["双解快捷键", [0x02, 0x2f], "A,a", "A"],
  ["西文词典", [0x0f], "AA制", "ABC"],
]) {
  test(`${name} 退到词典首条边界后发音和复读仍取显示词头`, async () => {
    const spoken = [];
    const mod = await createDictionary({
      onDictionarySpeech(bytes) { spoken.push(new TextDecoder("gb18030").decode(bytes)); },
    });
    bootDictionaries(mod);
    for (const key of [...entry, 0x18]) press(mod, key);
    press(mod, 0x2f, 0); // 查询与发音连续入队
    press(mod, 0x31);
    assert.deepEqual(spoken.splice(0), [first]);
    press(mod, 0x37);
    press(mod, 0x31);
    assert.deepEqual(spoken.splice(0), [first]);
    press(mod, 0x30);
    assert.deepEqual(spoken.splice(0), [first, first, first]);
    press(mod, 0x39);
    press(mod, 0x31);
    assert.deepEqual(spoken.splice(0), [next]);
    press(mod, 0x2e); // 退回上一个词条
    press(mod, 0x2e); // 退回索引
    press(mod, 0x31);
    assert.deepEqual(spoken, [], "返回索引后不应朗读残留的词头");
  });
}

test("词典查词时积压的按键不阻塞关机和唤醒", async () => {
  const mod = await createDictionary();
  bootDictionaries(mod);
  press(mod, 0x02);
  press(mod, 0x2f);
  for (let i = 0; i < 32; i++) mod._web_keydown(0x18);
  stepDictionaries(18, mod);
  press(mod, 0x00, 90);
  assert.equal(mod._web_device_asleep(), 1);
  press(mod, 0x00);
  assert.equal(mod._web_device_asleep(), 0);
});

test("幸运花直接冷启动及切换后能显示画面，保留已初始化的时钟", async () => {
  const rom = fs.readFileSync("eebbk/roms/幸运花.gam");
  const mod = await createDictionary();
  launch(mod, rom);
  stepDictionaries(300, mod);
  assert.ok(hasInk(mod), "冷启动没有画面");

  const home = await createDictionary();
  bootDictionaries(home);
  assert.equal(home._web_set_clock(2024, 256, 12345), 1);
  const clock = snapshot(home).slice(0x234, 0x239);
  launch(home, fs.readFileSync("eebbk/roms/扫雷.gam"));
  stepDictionaries(120, home);
  launch(home, rom);
  assert.deepEqual(snapshot(home).slice(0x234, 0x239), clock);
  let redraws = 0;
  for (let i = 0; i < 300; i++) redraws += home._web_run_frame();
  assert.ok(redraws > 1 && hasInk(home), "切换后仍显示上一款游戏的画面");
});

test("伏魔记 1.3 连续重置八次不消耗旧栈，仍可恢复原快照", async () => {
  const mod = await createDictionary();
  const rom = fs.readFileSync("eebbk/roms/伏魔记-1.3.gam");
  const stacks = new Set();
  let first;
  for (let run = 0; run <= 8; run++) {
    launch(mod, rom);
    stacks.add(snapshot(mod)[0x8005]); // s6502_t.sp
    for (let frame = 1; frame <= 1500; frame++) {
      if (frame === 601 || frame === 721) mod._web_keydown(0x2f);
      if (frame % 60 === 0) mod._web_tick_rtc(1);
      mod._web_run_frame();
    }
    assert.ok(hasInk(mod));
    if (!run) first = snapshot(mod);
  }
  assert.equal(stacks.size, 1, "每次启动使用相同的初始栈指针");
  assert.equal(withWasmBytes(mod, first, mod._web_load), 1);
  assert.deepEqual(snapshot(mod), first);
  stepDictionaries(120, mod);
  assert.ok(hasInk(mod));
});
