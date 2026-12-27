// 复用回归测试中的真实固件与启动流程，按 60 Hz 显示器上 3 倍速的工作量压测。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { bootDictionaries, createDictionary, stepDictionaries, withWasmBytes } from "../tests/eebbk-fixtures.mjs";

const frames = Number(process.argv[2] ?? 6000);
if (!Number.isSafeInteger(frames) || frames < 60 || frames % 3) {
  throw new Error("每个场景的帧数须为 3 的倍数且至少 60 帧");
}
const menu = [0x2f, 0x38, 0x35, 0x36, 0x37, 0x2f];
const game = [0x2f, 0x38, 0x2f, 0x39, 0x35, 0x37];
const scenarios = [
  { name: "词典静置" },
  { name: "词典连按", keys: menu },
  { name: "伏魔记连按", rom: "伏魔记-1.3", keys: game },
  { name: "三国霸业连按", rom: "三国霸业", keys: game },
  { name: "伏魔记残影", rom: "伏魔记-1.3", keys: game, ghost: 4 },
];

async function bench({ name, rom, keys, ghost }) {
  const mod = await createDictionary();
  if (rom) {
    const bytes = readFileSync(`eebbk/roms/${rom}.gam`);
    assert.equal(withWasmBytes(mod, bytes, mod._web_load_game), 1);
    stepDictionaries(600, mod);
  } else {
    bootDictionaries(mod);
    stepDictionaries(120, mod);
  }
  if (ghost) mod._web_set_lcd_ghosting(ghost);

  const samples = new Float64Array(frames / 3);
  let dirty = 0, draws = 0;
  for (let batch = 0; batch < samples.length; batch++) {
    let changes = 0;
    const start = performance.now();
    if (batch % 60 === 59) mod._web_tick_rtc(1);
    for (let frame = batch * 3; frame < batch * 3 + 3; frame++) {
      if (keys && frame % 8 === 0) mod._web_keydown(keys[(frame / 8) % keys.length]);
      changes += mod._web_run_frame();
    }
    samples[batch] = performance.now() - start;
    dirty += changes;
    if (changes) draws++;
  }

  // 校验放到计时区间外，便于对照不同构建的同一输入序列。
  const hash = createHash("sha256");
  const buffer = mod._malloc(Math.max(mod._web_save_size(), mod._web_save_ram_size()));
  mod._web_save(buffer);
  hash.update(mod.HEAPU8.subarray(buffer, buffer + mod._web_save_size()));
  mod._web_save_ram(buffer);
  hash.update(mod.HEAPU8.subarray(buffer, buffer + mod._web_save_ram_size()));
  mod._free(buffer);
  const fb = mod._web_get_framebuffer_rgba();
  hash.update(mod.HEAPU8.subarray(fb, fb + mod._web_get_fb_width() * mod._web_get_fb_height() * 4));
  const total = samples.reduce((sum, ms) => sum + ms, 0);
  samples.sort();
  return {
    场景: name,
    "均值 µs/帧": (1000 * total / frames).toFixed(2),
    "三步 P95 ms": samples[Math.ceil(samples.length * 0.95) - 1].toFixed(3),
    脏帧: dirty,
    需绘制批次: draws,
    "WASM MiB": mod.HEAPU8.byteLength / 1048576,
    终态摘要: hash.digest("hex").slice(0, 12),
  };
}

console.log(`Node ${process.version} · 每场景 ${frames} 逻辑帧 · 3 步/批 · 不含浏览器绘制和存储 I/O`);
const results = [];
for (const scenario of scenarios) results.push(await bench(scenario));
console.table(results);
