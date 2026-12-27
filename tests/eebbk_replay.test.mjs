import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDictionary, withWasmBytes } from './eebbk-fixtures.mjs';
import '../eebbk/glue.js';

const glue = globalThis.BBK4988Glue;
const rom = fs.readFileSync('eebbk/roms/伏魔记-1.3.gam');
const oldSize = 0x8000 + 43;

async function intro() {
  const mod = await createDictionary();
  assert.equal(withWasmBytes(mod, rom, mod._web_load_game), 1);
  for (let i = 1; i <= 815; i++) {
    if (i === 601 || i === 721) mod._web_keydown(0x2f);
    if (i % 60 === 0) mod._web_tick_rtc(1);
    mod._web_run_frame();
  }
  return mod;
}

function save(mod) {
  return withWasmBytes(mod, new Uint8Array(mod._web_save_size()), (ptr, size) => {
    mod._web_save(ptr);
    return mod.HEAPU8.slice(ptr, ptr + size);
  });
}

test('伏魔记读回快照后以相同的 RTC 和按键时序重放，200 帧画面与终态一致', async () => {
  const mod = await intro();
  const original = save(mod);
  function replay() {
    const ptr = mod._web_get_framebuffer_rgba();
    const frame = mod.HEAPU8.subarray(ptr, ptr + 159 * 96 * 4);
    return Array.from({ length: 200 }, (_, i) => {
      if (i % 60 === 0) mod._web_tick_rtc(1);
      if (i === 17) mod._web_keydown(0x2f);
      mod._web_run_frame();
      return frame.slice();
    });
  }
  const frames = replay();
  const final = save(mod);
  assert.equal(withWasmBytes(mod, original, mod._web_load), 1);
  const replayed = replay();
  assert.equal(replayed.filter((pixels, i) => !Buffer.from(pixels.buffer).equals(frames[i])).length, 0);
  assert.deepEqual(save(mod), final);
});

test('旧版原始快照和带校验的备份可恢复，截断或计时器异常的快照不能覆盖当前状态', async () => {
  const mod = await intro();
  const bytes = save(mod);
  assert.ok(bytes.length > oldSize);
  const legacy = bytes.slice(0, oldSize);
  const id = glue.romStorageId(rom);
  for (const payload of [glue.bytesToBase64(legacy), glue.snapshotRecord(legacy, id), glue.snapshotRecord(bytes, id)]) {
    const data = glue.decodeSnapshot(payload, bytes.length, id);
    assert.ok(data);
    assert.equal(withWasmBytes(mod, data, mod._web_load), 1);
    const restored = save(mod);
    assert.deepEqual(restored.subarray(0, oldSize), legacy);
    if (data.length === oldSize) assert.ok(restored.subarray(oldSize).every(byte => byte === 0));
    else assert.deepEqual(restored, bytes);
  }
  const invalid = bytes.slice();
  invalid.fill(0xff, oldSize, oldSize + 4);
  for (const bad of [invalid, bytes.slice(0, -1), bytes.slice(0, oldSize + 1)]) {
    assert.equal(glue.decodeSnapshot(glue.snapshotRecord(bad, id), bytes.length, id), null);
    assert.equal(withWasmBytes(mod, bad, mod._web_load), 0);
    assert.deepEqual(save(mod), bytes);
  }
});

test('金庸群侠传跨帧指令块产生的负周期余量可保存并恢复', async () => {
  const mod = await createDictionary();
  const game = fs.readFileSync('eebbk/roms/金庸群侠传.gam');
  assert.equal(withWasmBytes(mod, game, mod._web_load_game), 1);
  for (let i = 1; i <= 180; i++) {
    if (i % 60 === 0) mod._web_tick_rtc(1);
    mod._web_run_frame();
  }
  const bytes = save(mod);
  assert.ok(new DataView(bytes.buffer).getInt32(oldSize + 20, true) < 0);
  const data = glue.decodeSnapshot(glue.bytesToBase64(bytes), bytes.length);
  assert.ok(data);
  mod._web_run_frame();
  assert.equal(withWasmBytes(mod, data, mod._web_load), 1);
  assert.deepEqual(save(mod), bytes);
});
