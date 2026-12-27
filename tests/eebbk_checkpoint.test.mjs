import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

await import('../eebbk/glue.js');
const G = globalThis.BBK4988Glue;
const source = fs.readFileSync(new URL('../eebbk/glue.js', import.meta.url), 'utf8');

function harness() {
  const storage = new Map();
  const timers = new Map();
  const work = [];
  let timerId = 0;
  const state = new Uint8Array([1, 2, 3, 4]);
  const context = vm.createContext({
    BBK: { ...G, snapshotRecord(...args) { work.push('encode'); return G.snapshotRecord(...args); } },
    currentRom: { id: 'test-game' }, currentRomFingerprint: 'test-fingerprint', recoveryCheckpointReady: true,
    nativeSaveGuard: { conflict: false },
    recoveryHasRendered: false, recoveryNeedsInitialCheckpoint: false,
    readLS(key) { work.push('read'); return storage.get(key) || ''; },
    writeLS(key, value) { work.push('write'); storage.set(key, value); return true; },
    removeLS: key => storage.delete(key),
    setTimeout(fn, delay) { assert.equal(delay, 250); timers.set(++timerId, fn); return timerId; },
    clearTimeout: id => timers.delete(id),
    captureStateBytes() { work.push('capture'); return { bytes: state.slice(), size: state.length }; },
    captureState: () => null,
    Module: { _web_keydown() { work.push('key'); state[0]++; } },
  });
  vm.runInContext(source.slice(source.indexOf('  /* ---------- Hot-switch'), source.indexOf('  function launchHome()')), context);
  function checkpoint(key) {
    const record = JSON.parse(storage.get(key));
    assert.equal(record.romFingerprint, 'test-fingerprint');
    const bytes = G.base64ToBytes(record.data);
    assert.equal(record.checksum, G.romStorageId(bytes));
    return [...bytes];
  }
  return { context, storage, timers, work, state, checkpoint, run: code => vm.runInContext(code, context) };
}

test('发现跨页写入冲突后，旧页面也停止覆盖自动快照和待写检查点', () => {
  const h = harness();
  h.context.captureStateBytes = () => ({ bytes: h.state });
  h.run('checkpointBeforeInput(); nativeSaveGuard.conflict = true; autosaveCurrent()');
  h.run('recoveryCheckpointReady = true; checkpointBeforeInput(); flushRecoveryCheckpoints()');
  assert.equal(h.storage.size, 0);
  assert.equal(h.timers.size, 0);
});

test('input captures pre-key bytes without encoding/storage, and batches the latest two distinct checkpoints', () => {
  const h = harness();
  h.run('sendEmulatorKey(53)');
  assert.deepEqual(h.work, ['capture', 'key']);
  assert.equal(h.timers.size, 1);
  h.run('sendEmulatorKey(53)');
  assert.deepEqual(h.work, ['capture', 'key', 'key'], 'no new capture until LCD changes');
  h.run('recoveryCheckpointReady = true; sendEmulatorKey(53)');
  h.run('recoveryCheckpointReady = true; sendEmulatorKey(53)');
  assert.equal(h.timers.size, 1, 'rapid presses must not create a write queue or extend the deadline');
  h.run('flushRecoveryCheckpoints()');
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.checkpoint(G.recoveryCheckpointKey('test-game')), [4, 2, 3, 4]);
  assert.deepEqual(h.checkpoint(G.recoveryCheckpointBackupKey('test-game')), [3, 2, 3, 4]);
  assert.equal(h.work.filter(x => x === 'write').length, 3);
});

test('duplicate snapshots retain a distinct backup, and deferred timer persists detached bytes', () => {
  const h = harness();
  h.storage.set(G.recoveryCheckpointKey('test-game'), G.bytesToBase64(new Uint8Array([0, 2, 3, 4])));
  h.run('checkpointBeforeInput(); recoveryCheckpointReady = true; checkpointBeforeInput()');
  h.state.fill(9);
  [...h.timers.values()][0]();
  assert.deepEqual(h.checkpoint(G.recoveryCheckpointKey('test-game')), [1, 2, 3, 4]);
  assert.deepEqual([...G.base64ToBytes(h.storage.get(G.recoveryCheckpointBackupKey('test-game')))], [0, 2, 3, 4]);
  assert.equal(h.work.filter(x => x === 'encode').length, 1);
});

test('autosave flushes pending recovery, switch keeps the original ROM key, and reset cancels delayed writes', () => {
  const h = harness();
  h.run('checkpointBeforeInput(); autosaveCurrent()');
  assert.ok(h.storage.has(G.recoveryCheckpointKey('test-game')));
  h.run('recoveryCheckpointReady = true; sendEmulatorKey(53)');
  h.run("currentRom.id = 'other-game'; resetRecoveryTracking('other-game')");
  assert.equal(h.storage.has(G.recoveryCheckpointKey('other-game')), false);
  h.run('recoveryCheckpointReady = true; checkpointBeforeInput()');
  h.run("clearResumeSnapshots('other-game'); flushRecoveryCheckpoints()");
  assert.equal(h.storage.has(G.recoveryCheckpointKey('other-game')), false);
  assert.equal(h.timers.size, 0);
});

test('检查点写入失败不清空待保存数据，重试后仍保留最近两次不同的输入前状态', () => {
  const h = harness();
  const write = h.context.writeLS;
  h.run('sendEmulatorKey(53); recoveryCheckpointReady = true; sendEmulatorKey(53)');
  for (const key of [G.recoveryCheckpointBackupKey('test-game'), G.recoveryCheckpointKey('test-game')]) {
    h.context.writeLS = (k, value) => k === key ? false : write(k, value);
    assert.equal(h.run('flushRecoveryCheckpoints()'), false);
    assert.equal(h.run('pendingRecoveryCheckpoints.length'), 2);
  }
  h.context.writeLS = write;
  assert.equal(h.run('flushRecoveryCheckpoints()'), true);
  assert.equal(h.run('pendingRecoveryCheckpoints.length'), 0);
  assert.deepEqual(h.checkpoint(G.recoveryCheckpointKey('test-game')), [2, 2, 3, 4]);
  assert.deepEqual(h.checkpoint(G.recoveryCheckpointBackupKey('test-game')), [1, 2, 3, 4]);
});
