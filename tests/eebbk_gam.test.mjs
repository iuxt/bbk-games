import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createDictionary, withWasmBytes } from './eebbk-fixtures.mjs';

const readGame = id => fs.readFileSync(`eebbk/roms/${id}.gam`);

test('截断或入口异常的 GAM 不能装入词典，也不能替换运行中的游戏', async () => {
  const mod = await createDictionary();
  const rom = readGame('伏魔记-1.3');
  const offset = rom.readUInt32LE(0x42);
  const invalidEntry = Buffer.from(rom);
  invalidEntry.writeUInt16LE(0, 0x40);
  const invalid = [rom.subarray(0, 100), rom.subarray(0, offset), rom.subarray(0, offset + 0x3fff), invalidEntry];
  for (const value of [0, offset + 1, 0xffffffff]) {
    const invalidOffset = Buffer.from(rom);
    invalidOffset.writeUInt32LE(value, 0x42);
    invalid.push(invalidOffset);
  }

  const revision = mod._web_save_ram_revision();
  for (const bytes of invalid) {
    assert.equal(withWasmBytes(mod, bytes, mod._web_install_file), -1);
    assert.equal(mod._web_save_ram_revision(), revision);
  }
  assert.equal(withWasmBytes(mod, readGame('扫雷'), mod._web_load_game), 1);
  function snapshot() {
    const size = mod._web_save_size();
    return withWasmBytes(mod, new Uint8Array(size + mod._web_save_ram_size()), (ptr, length) => {
      mod._web_save(ptr);
      mod._web_save_ram(ptr + size);
      return mod.HEAPU8.slice(ptr, ptr + length);
    });
  }
  const before = snapshot();
  for (const bytes of invalid) {
    assert.equal(withWasmBytes(mod, bytes, mod._web_load_game), 0);
    assert.deepEqual(snapshot(), before);
  }
});

test('所有内置 GAM 都能通过核心加载校验', async () => {
  const mod = await createDictionary();
  const catalog = JSON.parse(fs.readFileSync('eebbk/roms/catalog.json', 'utf8'));
  for (const { id } of catalog) {
    assert.equal(withWasmBytes(mod, readGame(id), mod._web_load_game), 1, id);
  }
});
