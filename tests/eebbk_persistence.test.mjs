import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
await import('../eebbk/glue.js');
const G = globalThis.BBK4988Glue;
const source = fs.readFileSync('eebbk/glue.js', 'utf8');
function fn(name) {
  const start = source.indexOf('  function ' + name + '(');
  let i = source.indexOf('{', start), depth = 1;
  for (i++; depth; i++) { if (source[i] === '{') depth++; else if (source[i] === '}') depth--; }
  return source.slice(start, i);
}

function requestFor(result) {
  const req = { result };
  queueMicrotask(() => req.onsuccess?.());
  return req;
}

const newGuard = () => ({ writer: 'test', committed: '', mirror: '', conflict: false });

test('Base64 原生和兼容路径都只编码视图内的字节，分段边界不产生多余填充', () => {
  for (const native of [false, true]) {
    class Bytes extends Uint8Array {}
    let calls = 0;
    Bytes.prototype.toBase64 = native ? function () {
      calls++;
      return Buffer.from(this).toString('base64');
    } : undefined;
    Bytes.fromBase64 = native ? str => {
      calls++;
      return new Bytes(Buffer.from(str, 'base64'));
    } : undefined;
    const context = { Uint8Array: Bytes, global: { btoa, atob } };
    vm.runInNewContext([fn('bytesToBase64'), fn('base64ToBytes')].join('\n'), context);
    const data = Bytes.from({ length: 0x14000 + 4 }, (_, i) => i % 256);
    for (const size of [12287, 12288, 12289, 0x14000]) {
      const bytes = data.subarray(2, 2 + size);
      const encoded = context.bytesToBase64(bytes);
      assert.equal(encoded, Buffer.from(bytes).toString('base64'));
      assert.deepEqual(context.base64ToBytes(encoded), bytes);
    }
    assert.equal(calls, native ? 8 : 0);
  }
});

test('Flash 未变时跳过分配，变更时 IndexedDB 复用与 WASM 隔离的快照', async () => {
  const heap = new Uint8Array(8);
  let revision = 3, allocated = 0, stored;
  const db = {
    transaction() {
      const tx = { objectStore: () => ({ get: () => requestFor(null), put(record) {
        stored = record.data;
        queueMicrotask(() => tx.oncomplete());
      } }) };
      return tx;
    },
  };
  const context = {
    Uint8Array, exited: false, gameLoaded: true, nativeSaveRomId: 'game', nativeSaveSession: 1,
    nativeSavePersistedRevision: 3, global: { indexedDB: {} }, NATIVE_SAVE_STORE: 'flash',
    openNativeSaveDb: async () => db,
    Module: {
      HEAPU8: heap, _web_save_ram_revision: () => revision, _web_save_ram_size: () => 4,
      _malloc(size) { allocated += size; return 2; },
      _web_save_ram(ptr) { heap.set([1, 2, 3, 4], ptr); },
      _free() { heap.fill(0); },
    },
  };
  vm.runInNewContext([fn('captureNativeSave'), fn('nativeSaveVersion'), fn('matchesNativeSave'), fn('writeNativeSaveRecord')].join('\n'), context);
  assert.equal(context.captureNativeSave(), null);
  assert.equal(allocated, 0);
  revision++;
  const { bytes } = context.captureNativeSave();
  assert.equal(allocated, 4);
  assert.deepEqual([...bytes], [1, 2, 3, 4]);
  assert.ok(await context.writeNativeSaveRecord('game', bytes, 1, 1, newGuard(), 'test:1'));
  assert.equal(stored, bytes.buffer);
  assert.ok(await context.writeNativeSaveRecord('game', bytes.subarray(1, 3), 2, 2, newGuard(), 'test:2'));
  assert.deepEqual([...new Uint8Array(stored)], [2, 3]);
});

function harness(failKey) {
  const storage = new Map();
  const messages = [];
  const context = {
    ...G, BBK: G, currentRom: { id: 'game' }, currentRomFingerprint: 'game-version', Date, console: { warn() {} },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      removeItem: key => storage.delete(key),
      setItem(key, value) {
        if (key === failKey) throw new Error('quota');
        storage.set(key, value);
      },
    },
    captureState: () => ({ b64: 'AQID' }), captureScreenPreview: () => 'data:image/png;base64,AQID', confirm: () => true,
    renderSaveSlots() {}, setSaveMsg: (type, text) => messages.push({ type, text }),
  };
  vm.createContext(context);
  vm.runInContext(['writeLS', 'removeLS', 'buildSlotRecord', 'writeSlot', 'saveToSlot'].map(fn).join('\n'), context);
  return { storage, messages, run: code => vm.runInContext(code, context) };
}

test('持续写入失败且仍允许删除时，保留旧格式和新格式的整个槽位', () => {
  const key = G.slotKey('game', 0);
  const saved = harness();
  saved.run('saveToSlot(0)');
  for (const original of [
    new Map([[key, 'BAUG'], [key + '.ts', '123'], [key + '.screenshot', 'data:image/png;base64,BAUG']]),
    saved.storage,
  ]) {
    const h = harness(key);
    for (const [k, v] of original) h.storage.set(k, v);
    h.run('saveToSlot(0)');
    assert.equal(h.messages.at(-1).type, 'error');
    assert.match(h.messages.at(-1).text, /存档写入失败/);
    assert.deepEqual(h.storage, original);
  }
});

test('新槽将快照、校验、版本、时间和截图写入同一键，成功后清理旧格式辅助键', () => {
  const h = harness();
  const key = G.slotKey('game', 0);
  h.storage.set(key, 'BAUG');
  h.storage.set(key + '.ts', '123');
  h.storage.set(key + '.screenshot', 'data:image/png;base64,BAUG');
  h.run('saveToSlot(0)');
  assert.equal(h.storage.size, 1);
  const record = JSON.parse(h.storage.get(key));
  assert.equal(record.data, 'AQID');
  assert.equal(record.checksum, G.romStorageId(Uint8Array.of(1, 2, 3)));
  assert.equal(record.romFingerprint, 'game-version');
  assert.equal(record.screenshot, 'data:image/png;base64,AQID');
  assert.ok(record.savedAt > 123);
  assert.equal(h.messages.at(-1).type, 'status');
});

test('optional localStorage writes expose failure to their caller', () => {
  const h = harness('test');
  assert.equal(h.run("writeLS('test', 'value')"), false);
});

test('分段固件只释放旧核心的临时缓冲，截断时两种核心都不启动', async () => {
  const start = source.indexOf('  async function loadFirmware(');
  const end = source.indexOf('  /* ---------- Hot-switch', start);
  for (const [inPlace, truncated] of [[true, false], [true, true], [false, false], [false, true]]) {
    let freed = false, initialized = false;
    const mod = {
      HEAPU8: new Uint8Array(28 * 1024 * 1024),
      _web_get_firmware_buffer: inPlace ? () => 8 : undefined,
      _malloc() { assert.ok(!inPlace); return 8; },
      _free(ptr) { assert.equal(ptr, 8); freed = true; },
      _web_init(ptr, size) {
        assert.equal(size, 26 * 1024 * 1024);
        assert.equal(mod.HEAPU8[ptr], 1); assert.equal(mod.HEAPU8[ptr + 14 * 1024 * 1024], 2);
        initialized = true; return 0;
      },
    };
    const context = vm.createContext({
      fetch: async url => ({ ok: true, arrayBuffer: async () => {
        const i = url.includes('data.0') ? 0 : 1;
        return new Uint8Array((i ? 12 : 14) * 1024 * 1024 - (truncated && i ? 1 : 0)).fill(i + 1).buffer;
      } }), mod,
    });
    vm.runInContext(source.slice(start, end), context);
    const pending = vm.runInContext('loadFirmware(mod)', context);
    if (truncated) await assert.rejects(pending, /固件数据不完整/);
    else await pending;
    assert.equal(initialized, !truncated);
    assert.equal(freed, !inPlace);
  }
});

test('排队的 Flash 写入保留采集时间，同毫秒保存和刷新也恢复最新版本', async () => {
  for (const sameTime of [false, true]) {
    let clock = 100, revision = 0, committed;
    const queue = [], storage = new Map();
    const db = {
      transaction() {
        const tx = { objectStore: () => ({ get: () => requestFor(committed), put: record => queue.push(() => {
          committed = record;
          tx.oncomplete();
        }) }) };
        return tx;
      },
    };
    function page() {
      const context = vm.createContext({
        BBK: G, Uint8Array, Date: { now: () => clock }, console, NATIVE_SAVE_STORE: 'flash',
        localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
        openNativeSaveDb: async () => db, readNativeSaveRecord: async () => committed,
        captureNativeSave: () => ({ bytes: Uint8Array.of(revision), revision, session: 1, romId: 'game' }),
        nativeSaveRomId: 'game', nativeSaveSession: 1, nativeSavePersistedRevision: 0,
        nativeSaveResetPending: false, global: { indexedDB: {} }, nativeSaveMirrorSequence: 0,
        nativeSaveGuard: newGuard(),
        nativeSaveAttempt: null,
        nativeSaveWriteChain: Promise.resolve(),
        Module: { HEAPU8: new Uint8Array(1), _web_save_ram_size: () => 1, _web_load_save_ram: () => true,
          _malloc: () => 0, _free() {} },
      });
      vm.runInContext(['persistNativeSave', 'nativeSaveVersion', 'matchesNativeSave', 'writeNativeSaveFallback', 'writeNativeSaveRecord',
        'removeNativeSaveFallback', 'readLS', 'readNativeSaveFallback', 'readNativeSave', 'restoreNativeSave']
        .map(fn).join('\n'), context);
      return context;
    }
    const writer = page();
    const flush = () => new Promise(resolve => setImmediate(resolve));
    for (revision = 1; revision <= 3; revision++) {
      if (!sameTime) clock += 10;
      writer.persistNativeSave();
      await flush();
    }
    for (let i = 0; i < 2; i++) {
      clock += 10;
      queue.shift()();
      await flush();
    }
    assert.equal(committed.updatedAt, sameTime ? 100 : 120);
    assert.equal(committed.sequence, 2);
    // 模拟第 3 版事务尚未提交时重开页面。
    const reader = page();
    reader.restoreNativeSave(await reader.readNativeSave('game', 1));
    assert.equal(reader.Module.HEAPU8[0], 3);
    queue.shift()();
    await writer.nativeSaveWriteChain;
    assert.equal(storage.size, 0);
    assert.equal(new Uint8Array(committed.data)[0], 3);
  }
});

test('两处存储均失败时限制相同 Flash 的自动重试，新进度、主动保存和新会话仍立即写入', async () => {
  let now = 1000, revision = 1, writable = false, copies = 0;
  const written = [];
  const context = vm.createContext({
    Uint8Array, Date: { now: () => now }, exited: false, gameLoaded: true,
    nativeSaveRomId: '__home__', nativeSaveSession: 1, nativeSaveResetPending: false,
    nativeSavePersistedRevision: 0, nativeSaveAttempt: null, nativeSaveMirrorSequence: 0,
    nativeSaveWriteChain: Promise.resolve(), nativeSaveGuard: newGuard(),
    Module: {
      HEAPU8: new Uint8Array(1), _web_save_ram_revision: () => revision, _web_save_ram_size: () => 1,
      _malloc: () => 0, _free() {}, _web_save_ram() { copies++; },
    },
    writeNativeSaveFallback: () => false,
    writeNativeSaveRecord: async id => { written.push(id); return writable; },
  });
  vm.runInContext(['captureNativeSave', 'persistNativeSave', 'scheduleNativeSaveIfDirty'].map(fn).join('\n'), context);
  async function frame() {
    context.scheduleNativeSaveIfDirty();
    return context.nativeSaveWriteChain;
  }
  await context.persistNativeSave(); // 例如导入电子书后的主动保存
  for (let i = 0; i < 60; i++) {
    now += 16;
    await frame();
  }
  assert.equal(copies, 1);
  assert.equal(context.nativeSavePersistedRevision, 0);

  revision++;
  await frame();
  assert.equal(copies, 2);
  await context.persistNativeSave(); // 离开页面时仍须尝试保存
  assert.equal(copies, 3);
  context.nativeSaveSession++;
  context.nativeSaveRomId = '扫雷';
  await frame();
  assert.equal(written.at(-1), '扫雷');
  assert.equal(copies, 4);
  await frame();
  assert.equal(copies, 4);
  now += 5000;
  writable = true;
  await frame();
  assert.equal(context.nativeSavePersistedRevision, revision);
  assert.equal(copies, 5);
  now += 5000;
  await frame();
  assert.equal(copies, 5);
});
