import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createDictionary, stepDictionaries, withWasmBytes } from './eebbk-fixtures.mjs';
import '../eebbk/glue.js';

const glue = globalThis.BBK4988Glue;
const readGame = id => fs.readFileSync('eebbk/roms/' + id + '.gam');
function start(mod, rom, seconds) {
  assert.equal(withWasmBytes(mod, rom, (ptr, n) => mod._web_start_game(ptr, n, seconds)), 1);
}
function save(mod) {
  return withWasmBytes(mod, new Uint8Array(mod._web_save_size()), (ptr, n) => {
    mod._web_save(ptr);
    return Buffer.from(mod.HEAPU8.slice(ptr, ptr + n));
  });
}
function restore(mod, data) {
  assert.equal(withWasmBytes(mod, data, mod._web_load), 1);
}

test('逐个检查内置 GAM 的固件取数调用、手动读档位置和写入范围', async t => {
  const mod = await createDictionary();
  const catalog = JSON.parse(fs.readFileSync('eebbk/roms/catalog.json'));
  const roll = Buffer.from('a2598626a2e9862720f6d2', 'hex'); // $e959 → JSR $d2f6
  const init = Buffer.from('a25c8626a2e9862720f6d2', 'hex');
  let fixed = 0, deferred = 0, untouched = 0;
  for (const { id } of catalog) {
    const rom = readGame(id);
    start(mod, rom, 17);
    stepDictionaries(id === '赛马' ? 150 : 10, mod);
    const before = save(mod);
    const after = Buffer.from(before);
    const hash = glue.romStorageId(rom);
    const seed = 0xaabbccdd;
    let count = 0;
    const pending = glue.reseedGameSnapshot(after, hash, () => (seed + count++) / 2 ** 32);
    assert.equal(pending || count > 0, rom.includes(init) && rom.includes(roll), id);
    if (!count) {
      assert.deepEqual(after, before, id);
      if (pending) deferred++;
      else untouched++;
      continue;
    }
    fixed++;
    assert.equal(pending, false, id);
    assert.equal(count, id === '猫狗大战' ? 6 : id === '赛马' ? 2 : 1, id);
    const expected = Buffer.from(before);
    for (let i = 0; i < count; ++i) {
      const marker = Buffer.alloc(4);
      marker.writeUInt32LE(seed + i);
      const addr = after.indexOf(marker);
      assert.ok(addr >= 0x1800 && addr <= 0x1ffa, id);
      // 固定地址必须也是 GAM 传给固件 Random 的立即数参数。
      const argument = Buffer.from([0xa9, addr & 255, 0x85, 0x20, 0xa9, addr >> 8, 0x85, 0x21, 0x20, 0xca, 0xda]);
      assert.ok(rom.includes(Buffer.concat([argument, roll])), id);
      expected.writeUInt32LE(seed + i, addr);
    }
    assert.deepEqual(after, expected, id);
    restore(mod, after);
    assert.deepEqual(save(mod), expected, id);
  }
  t.diagnostic(fixed + ' 固定地址，' + deferred + ' 固件取数时定位，' + untouched + ' 原样恢复');
});

test('伏魔记各版及三国霸业按 RTC 秒数启动，未知版本和不匹配的 RAM 不写入', async () => {
  const mod = await createDictionary();
  for (const [id, addr, limit] of [
    ['伏魔记-1.0', 0x1928, 400], ['伏魔记-1.2', 0x1928, 2000],
    ['伏魔记-1.3', 0x192a, 2000], ['三国霸业', 0x1805, 65000],
  ]) {
    const rom = readGame(id);
    const hash = glue.romStorageId(rom);
    for (const sec of [0, 17, 59]) {
      start(mod, rom, sec);
      stepDictionaries(10, mod);
      const bytes = save(mod);
      assert.equal(bytes.readUInt32LE(addr), sec, id);
      assert.equal(bytes.readUInt16LE(addr + 4), limit, id);
      const reject = () => assert.fail('不应生成种子');
      assert.equal(glue.reseedGameSnapshot(bytes, 'unknown', reject), false);
      for (const offset of [addr + 4, 0x800b]) {
        const invalid = Buffer.from(bytes);
        invalid[offset] ^= 1;
        assert.equal(glue.reseedGameSnapshot(invalid, hash, reject), false);
      }
    }
  }
});

test('扫雷仅在手动读档后的首次取数换种子，连续三次取数仍由固件计算', async () => {
  const mod = await createDictionary();
  const rom = readGame('扫雷');
  start(mod, rom, 17);
  stepDictionaries(600, mod);
  mod._web_keydown(0x2f);
  stepDictionaries(120, mod);
  const original = save(mod);
  assert.ok(glue.reseedGameSnapshot(original, glue.romStorageId(rom)));
  function play() {
    mod._web_keydown(0x2f);
    stepDictionaries(1, mod);
    return save(mod);
  }
  const baseline = play();
  restore(mod, original);
  mod._web_defer_game_seed(1);
  assert.deepEqual(save(mod), original);
  const result = play();
  assert.equal(result.readUInt32LE(0x17c1), 662824084);
  assert.equal(result.readUInt16LE(0x17c5), 7);
  assert.notEqual(result.readUInt32LE(0x17c1), baseline.readUInt32LE(0x17c1));
  mod._web_defer_game_seed(2);
  restore(mod, original);
  assert.deepEqual(play(), baseline, '自动恢复清除之前尚未生效的种子');
});
