import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

await import('../eebbk/glue.js');
await import('../eebbk/device-skin.js');
const { pcKeyToEmuKey } = globalThis.BBK4988Glue;
const source = fs.readFileSync(new URL('../eebbk/glue.js', import.meta.url), 'utf8');
const skinCss = fs.readFileSync(new URL('../eebbk/style.css', import.meta.url), 'utf8');

test('physical shortcuts match the seven device function keys', () => {
  const keys = {
    F9: 41, F10: 42, F11: 43, Insert: 43, F12: 44,
    Delete: 45, Backspace: 45, Escape: 46, Enter: 47,
    ArrowUp: 53, ArrowLeft: 55, ArrowDown: 56, ArrowRight: 57,
    PageUp: 58, PageDown: 59, ' ': 54, r: 19, R: 19,
  };
  for (const [key, code] of Object.entries(keys)) {
    assert.equal(pcKeyToEmuKey({ key }), code, key);
  }
  // Unknown multi-character key names must never become their first letter.
  for (const key of ['Tab', 'Home', 'End', 'Control', 'Meta', 'Dead', 'Unidentified', '']) {
    assert.equal(pcKeyToEmuKey({ key }), 0, key);
  }
});

function inputHarness() {
  const events = () => ({ handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn; } });
  const pressed = new Set();
  const button = {
    dataset: { key: '41' },
    classList: { toggle(name, value) { if (value) pressed.add(name); else pressed.delete(name); } },
    blur() {},
  };
  const touchpad = Object.assign(events(), {
    querySelectorAll: () => [button], contains: node => node === button,
  });
  const realisticDevice = Object.assign(events(), {
    querySelectorAll: () => [button], contains: node => node === button,
  });
  const document = Object.assign(events(), { getElementById: () => touchpad });
  const sent = [];
  const context = {
    global: events(), document, realisticDevice, started: true, exited: false, deviceAsleep: false,
    BBK: globalThis.BBK4988Glue, currentRom: { id: '' },
    KEY_0: 0x31, KEY_9: 0x30, KEY_SPK: 0x07, KEY_EXIT: 0x2e, KEY_ENTER: 0x2f, KEY_HOME_MENU: 0x01,
    KEY_SHIFT: 0x28, KEY_SHIFT_4988: 0x2d, KEY_SEARCH: 0x2a, KEY_INSERT: 0x2b, KEY_MODIFY: 0x2c,
    KEY_DEL: 0x2d, KEY_UP: 0x35, KEY_LEFT: 0x37, KEY_DOWN: 0x38, KEY_RIGHT: 0x39,
    toggleDevicePower() { context.deviceAsleep = !context.deviceAsleep; },
    resetDevice() {},
    gamePicker: { hidden: true }, saveManager: { hidden: true }, guide: { open: false },
    sendEmulatorKey: key => sent.push(key), pcKeyToEmuKey,
  };
  vm.runInNewContext(source.slice(source.indexOf('  function dialogIsOpen()'),
    source.indexOf('  function pauseEmulator()')), context);
  vm.runInNewContext(source.slice(
    source.indexOf('  /* ---------- Touchpad + physical keyboard ---------- */'),
    source.indexOf('  /* ---------- Bootstrap ----------'),
  ), context);
  const keydown = (extra = {}) => {
    const event = {
      key: 'F9', code: 'F9', target: { closest: () => null },
      preventDefault() { this.defaultPrevented = true; }, ...extra,
    };
    document.handlers.keydown(event);
    return event;
  };
  return { context, sent, pressed, button, touchpad, realisticDevice, document, keydown };
}

test('keyboard respects dialogs, native controls and shortcuts, and clears pressed state', () => {
  const h = inputHarness();
  assert.equal(h.keydown().defaultPrevented, true);
  assert.deepEqual(h.sent, [41]);
  assert.ok(h.pressed.has('is-pressed'));
  h.document.handlers.keyup({ code: 'F9' });
  assert.equal(h.pressed.size, 0);
  for (const extra of [
    { ctrlKey: true }, { metaKey: true }, { altKey: true },
    { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true },
    { target: { isContentEditable: true } },
    { target: { closest: () => ({ tagName: 'INPUT' }) } },
  ]) h.keydown(extra);
  for (const modal of [h.context.gamePicker, h.context.saveManager]) {
    modal.hidden = false;
    h.keydown();
    modal.hidden = true;
  }
  h.context.guide.open = true;
  h.keydown();
  h.context.guide.open = false;
  h.context.exited = true;
  h.keydown();
  h.context.exited = false;
  assert.deepEqual(h.sent, [41]);
  h.keydown();
  h.context.global.handlers.blur();
  assert.equal(h.pressed.size, 0);
});

test('game input releases leftover button focus and prevents Enter / Space activation', () => {
  for (const key of ['Enter', ' ', 'ArrowDown']) {
    const h = inputHarness();
    let blurred = false;
    const control = { blur() { blurred = true; } };
    const target = { closest: selector => selector.startsWith('button') ? control : null };
    const event = h.keydown({ key, code: key, target });
    assert.equal(event.defaultPrevented, true, key + ' must not activate the page button');
    assert.equal(blurred, true, 'game input removes the focus ring');
    assert.deepEqual(h.sent, [pcKeyToEmuKey({ key })]);
    h.keydown({ key: 'Enter', code: 'Enter' });
    assert.equal(h.sent.at(-1), 47);
  }
});

test('Tab keeps native button activation until pointer or game input takes over', () => {
  const h = inputHarness();
  const control = { blur() {} };
  const target = { closest: selector => selector.startsWith('button') ? control : null };
  assert.equal(h.keydown({ key: 'Tab' }).defaultPrevented, undefined);
  for (const key of ['Enter', ' ']) {
    assert.equal(h.keydown({ key, target }).defaultPrevented, undefined);
  }
  assert.deepEqual(h.sent, []);
  h.keydown({ key: 'ArrowDown', target });
  assert.equal(h.keydown({ key: 'Enter', target }).defaultPrevented, true);
  h.keydown({ key: 'Tab', shiftKey: true });
  h.document.handlers.pointerdown();
  assert.equal(h.keydown({ key: ' ', target }).defaultPrevented, true);
  assert.deepEqual(h.sent, [56, 47, 54]);
});

test('closing either dialog returns Enter to the game even after Tab navigation', () => {
  for (const closeName of ['closePicker', 'closeSaveManager']) {
    const h = inputHarness();
    const control = { focus() {}, blur() {} };
    const target = { closest: selector => selector.startsWith('button') ? control : null };
    h.context.picker = { opener: control };
    h.context.gamePickerOpen = h.context.saveManagerOpen = { setAttribute() {} };
    h.document.body = { classList: { remove() {} } };
    h.context.resumeEmulator = () => {};
    h.context.importSlotTarget = 0;
    const start = source.indexOf('  function ' + closeName + '()');
    const end = source.indexOf('\n  }', start) + 4;
    vm.runInNewContext(source.slice(start, end), h.context);
    h.keydown({ key: 'Tab' });
    h.context[closeName]();
    assert.equal(h.keydown({ key: 'Enter', target }).defaultPrevented, true);
    assert.deepEqual(h.sent, [47]);
  }
});

test('两个弹窗的 Tab 焦点循环，重绘丢失焦点后仍能用 Esc 关闭', () => {
  for (const name of ['gamePicker', 'saveManager']) {
    const h = inputHarness();
    const dialog = h.context[name];
    let focused;
    const control = () => ({ tabIndex: 0, getClientRects: () => [{}], focus() { focused = this; } });
    const first = control(), last = control();
    dialog.hidden = false;
    dialog.querySelectorAll = () => [first, last, { ...control(), getClientRects: () => [] }];
    h.context.closePicker = () => { h.context.gamePicker.hidden = true; };
    h.context.closeSaveManager = () => { h.context.saveManager.hidden = true; };
    for (const [target, shiftKey, expected] of [
      [dialog, true, last], [last, false, first], [first, true, last], [dialog, false, first],
    ]) {
      assert.equal(h.keydown({ key: 'Tab', shiftKey, target }).defaultPrevented, true);
      assert.equal(focused, expected);
    }
    assert.equal(h.keydown({ key: 'Tab', target: first }).defaultPrevented, undefined);
    h.keydown({ key: 'Escape', isComposing: true });
    assert.equal(dialog.hidden, false);
    assert.equal(h.keydown({ key: 'Escape' }).defaultPrevented, true);
    assert.equal(dialog.hidden, true);
    assert.deepEqual(h.sent, []);
  }
});

test('目录下载期间输入搜索词，加载后按已提交的内容过滤', async () => {
  const search = { addEventListener(name, fn) { this[name] = fn; } };
  const picker = { games: [], query: '' };
  const context = vm.createContext({
    picker, gamePickerSearch: search, gamePicker: { hidden: false }, currentRom: { id: '' },
    composing: false, gameCount: {}, BBK: globalThis.BBK4988Glue, renderGames() {},
    fetch: async () => ({ ok: true, json: async () => [{ id: '扫雷', name: '扫雷' }] }),
  });
  vm.runInContext(source.slice(source.indexOf('  function gameMatches('), source.indexOf('  function renderGames(')) +
    source.slice(source.indexOf('  function loadCatalog('), source.indexOf('  /* ---------- Lazy wasm')) +
    source.slice(source.indexOf('  if (gamePickerSearch) {'), source.indexOf("  gamePicker.addEventListener('click'")), context);
  const loading = context.loadCatalog();
  search.compositionstart();
  search.value = 'saolei';
  search.input();
  assert.equal(picker.query, '');
  search.value = '扫雷';
  search.compositionend();
  await loading;
  assert.equal(search.value, '扫雷');
  assert.deepEqual(picker.filtered.map(game => game.id), ['扫雷']);
  assert.match(context.gameCount.textContent, /^1 \/ 2/);
});

test('选择器仅能启动搜索结果里可见的选项', () => {
  const BBK = globalThis.BBK4988Glue;
  const picker = {
    games: BBK.buildPickerGames([{ id: '扫雷', name: '扫雷' }]),
    selectedId: BBK.HOME_ROM_ID, query: '',
  };
  const element = () => ({ dataset: {}, setAttribute() {}, appendChild() {} });
  const gamePickerUse = {};
  let launches = 0;
  const context = vm.createContext({
    BBK, picker, gamePickerUse, gameCount: {}, launchHome() { launches++; },
    gameList: { ...element(), querySelectorAll: () => [] },
    document: { createElement: element, createDocumentFragment: element },
  });
  vm.runInContext(source.slice(source.indexOf('  /* ---------- Catalog rendering'),
    source.indexOf('  function loadCatalog(')) + source.slice(source.indexOf('  function useSelectedGame('),
    source.indexOf('  /* ---------- Dialog open/close')), context);
  context.applyFilter();
  assert.equal(gamePickerUse.disabled, false);
  for (const query of ['无结果', '扫雷']) {
    picker.query = query;
    context.applyFilter();
    assert.equal(gamePickerUse.disabled, true);
    context.useSelectedGame();
    assert.equal(launches, 0);
  }
  picker.selectedId = '扫雷';
  context.updateSelection();
  assert.equal(gamePickerUse.disabled, false);
});

test('search and delete shortcuts ignore browser auto-repeat', () => {
  const h = inputHarness();
  h.keydown({ key: 'F10', code: 'F10' });
  h.keydown({ key: 'F10', code: 'F10', repeat: true });
  h.keydown({ key: 'Delete', code: 'Delete' });
  h.keydown({ key: 'Delete', code: 'Delete', repeat: true });
  assert.deepEqual(h.sent, [42, 45]);
});

test('holding a dictionary pronunciation key does not restart the current speech', () => {
  const h = inputHarness();
  h.context.currentRom.id = h.context.BBK.HOME_ROM_ID;
  for (const key of ['0', '9', 'F8', 'ArrowDown']) {
    h.keydown({ key });
    h.keydown({ key, repeat: true });
  }
  assert.deepEqual(h.sent, [49, 48, 7, 56, 56]);
});

function installSpeechHarness(h, voices = []) {
  const utterances = [];
  let cancellations = 0;
  let now = 0;
  let timerId = 0;
  const timers = new Map();
  Object.assign(h.context.global, {
    setTimeout(callback, delay) {
      const id = ++timerId;
      timers.set(id, { callback, at: now + Math.max(0, delay) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      speak: utterance => utterances.push(utterance),
      getVoices: () => voices,
      cancel() { cancellations += 1; },
    },
  });
  Object.assign(h.context, {
    currentRomFingerprint: '',
    checkpointBeforeInput() {},
    Module: { _web_keydown: key => h.sent.push(key) },
    TextDecoder,
  });
  h.context.currentRom.id = h.context.BBK.HOME_ROM_ID;
  vm.runInNewContext(source.slice(source.indexOf('  let speechPrimed'),
    source.indexOf('  function launchHome(')), h.context);
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      const [id, { at, callback }] = next;
      now = at;
      timers.delete(id);
      callback();
    }
    now = end;
  }
  return { utterances, cancellations: () => cancellations, advance };
}

test('dictionary pronunciation uses the same native key from F8 and both touch surfaces', () => {
  const h = inputHarness();
  const { utterances } = installSpeechHarness(h);
  h.keydown({ key: 'F8' });
  assert.equal(utterances[0].volume, 0);
  for (const surface of [h.touchpad, h.realisticDevice]) {
    h.button.dataset.key = '49';
    const event = { target: { closest: () => h.button }, button: 0, detail: 1 };
    const keysBefore = h.sent.length;
    surface.handlers.pointerdown(event);
    assert.equal(h.sent.length, keysBefore);
    surface.handlers.click(event);
  }
  assert.deepEqual(h.sent, [49, 49, 49]);
  h.context.speakDictionaryWord(Buffer.from('*ap=pli=ca=tion2'), 0.9, 1);
  assert.equal(utterances.length, 2);
  assert.equal(utterances[1].text, 'application');
  assert.equal(utterances[1].lang, 'en-GB');
  assert.equal(utterances[1].rate, 0.9);
  h.keydown({ key: 'Home' });
  h.keydown({ key: 'Shift' });
  h.keydown({ key: 'Delete' });
  h.keydown({ key: 'Control', ctrlKey: true });
  h.document.handlers.keyup({ key: 'Control' });
  assert.deepEqual(h.sent.slice(3), [1, 45, 45, 55, 40]);
  h.keydown({ key: 'Control', ctrlKey: true });
  h.keydown({ key: 'l', ctrlKey: true });
  h.document.handlers.keyup({ key: 'Control' });
  assert.deepEqual(h.sent.slice(3), [1, 45, 45, 55, 40], 'Ctrl 组合键留给浏览器');
});

test('双解中带井号标记的真实词头能送到浏览器朗读', async () => {
  const { createDictionary, stepDictionaries } = await import('./eebbk-fixtures.mjs');
  for (const word of ['tea', 'wonderful']) {
    const h = inputHarness();
    const { utterances } = installSpeechHarness(h);
    const mod = await createDictionary({ onDictionarySpeech: h.context.speakDictionaryWord });
    h.context.Module = mod;
    function press(key, frames = 120) {
      h.keydown({ key, code: key });
      stepDictionaries(frames, mod);
    }
    stepDictionaries(240, mod);
    press('n', 1700);
    press('F3');
    press('Enter');
    for (const letter of word) press(letter);
    press('Enter');
    press('0');
    assert.deepEqual(utterances.filter(item => item.volume > 0).map(item => item.text), [word]);
  }
});

test('朗文一万中的数字开头词头保留数字并送到浏览器朗读', async () => {
  const { createDictionary, bootDictionaries, stepDictionaries } = await import('./eebbk-fixtures.mjs');
  const h = inputHarness();
  const { utterances } = installSpeechHarness(h);
  const mod = await createDictionary({ onDictionarySpeech: h.context.speakDictionaryWord });
  h.context.Module = mod;
  bootDictionaries(mod);
  for (const key of ['3', 'a', 'Enter', 'ArrowLeft', '0']) {
    h.keydown({ key, code: key });
    stepDictionaries(160, mod);
  }
  assert.deepEqual(utterances.filter(item => item.volume > 0).map(item => item.text), ['911 candidate']);
});

test('dialogue speech cleans firmware line breaks and continues after a stalled word', () => {
  const h = inputHarness();
  const { utterances, cancellations, advance } = installSpeechHarness(h);

  h.keydown({ key: 'F8' });
  h.context.speakDictionaryWord(Buffer.from("I wonder if you'\x00\x01re free on the even-\x00ing of May 5th?"), 1, 1, 1);
  h.context.speakDictionaryWord(Buffer.from("Certainly. Just a\x00 moment. ... That'\x00s it."), 1, 1, 1);
  h.context.speakDictionaryWord(Buffer.from('Thank you.'), 1, 1, 1);
  const spoken = () => utterances.filter(item => item.volume > 0).map(item => item.text);
  assert.deepEqual(spoken(), ["I wonder if you're free on the evening of May 5th?"]);

  const first = utterances[1];
  first.onstart();
  first.onboundary({ name: 'word', charIndex: 12 });
  advance(1799);
  assert.equal(cancellations(), 0);
  first.onboundary({ name: 'word', charIndex: 12 });
  advance(1);
  assert.equal(cancellations(), 1);
  assert.equal(spoken().length, 1, 'The next turn waits for the browser to release the canceled speech');
  advance(60);
  assert.deepEqual(spoken(), [
    "I wonder if you're free on the evening of May 5th?",
    "Certainly. Just a moment. That's it.",
  ]);
  first.onend();
  assert.equal(spoken().length, 2, 'A late event from the canceled utterance cannot advance the queue');

  utterances[2].onend();
  advance(0);
  assert.equal(spoken().at(-1), 'Thank you.');
  h.context.speakDictionaryWord(Buffer.from('This turn was still queued.'), 1, 1, 1);
  h.keydown({ key: 'Escape' });
  utterances[3].onend();
  advance(10000);
  assert.equal(cancellations(), 2);
  assert.equal(spoken().length, 3, 'Exit clears both the active turn and the pending turns');
});

test('a stalled article chunk does not block the rest of the article', () => {
  const h = inputHarness();
  const { utterances, cancellations, advance } = installSpeechHarness(h);
  h.keydown({ key: 'F8' });
  h.context.speakDictionaryWord(Buffer.from('First line.\r\nSecond line.\r\nLast line.'), 1, 1, 2);
  assert.deepEqual(utterances.map(item => item.text), ['a', 'First line.']);
  utterances[1].onstart();
  advance(3999);
  assert.equal(cancellations(), 0);
  advance(61);
  assert.equal(cancellations(), 1);
  assert.equal(utterances[2].text, 'Second line.');
  utterances[2].onend();
  assert.equal(utterances.length, 3, 'Do not reenter the browser synthesizer from its end callback');
  advance(0);
  assert.equal(utterances[3].text, 'Last line.');
});

test('word repetition is paced and American pronunciations skip system effect voices', () => {
  const h = inputHarness();
  const effect = { name: 'Albert', lang: 'en-US', localService: true };
  const regular = { name: 'Samantha', lang: 'en-US', localService: true };
  const { utterances, advance } = installSpeechHarness(h, [effect, regular]);
  h.keydown({ key: '9' });
  for (let i = 0; i < 3; i++) h.context.speakDictionaryWord(Buffer.from('around'), 1, 1, 0, false, true);
  assert.deepEqual(utterances.map(item => item.text), ['a', 'around']);
  assert.equal(utterances[1].voice, regular);
  for (let i = 1; i < 3; i++) {
    utterances[i].onend();
    advance(0);
    assert.equal(utterances[i + 1].text, 'around');
  }
});

test('终曲 shortcut compatibility follows ROM content and reaches both input surfaces', () => {
  const BBK = globalThis.BBK4988Glue;
  const rom = fs.readFileSync(new URL('../eebbk/roms/伏魔记怀旧终曲v1.0(原版精修).gam', import.meta.url));
  const fingerprint = BBK.romStorageId(rom);
  const h = inputHarness();
  let checkpoints = 0;
  Object.assign(h.context, {
    BBK, currentRomFingerprint: fingerprint,
    checkpointBeforeInput() { checkpoints++; },
    Module: { _web_keydown: key => h.sent.push(key) },
  });
  vm.runInNewContext(source.slice(source.indexOf('  function sendEmulatorKey('),
    source.indexOf('  function launchHome(')), h.context);
  h.keydown({ key: 'F10', code: 'F10' });
  h.button.dataset.key = '45';
  h.touchpad.handlers.click({ target: { closest: () => h.button }, detail: 0 });
  assert.deepEqual(h.sent, [0x2d, 0x38, 0x2d, 0x37]);
  assert.equal(checkpoints, 2, '组合键只保存一次按键前检查点');
  h.keydown({ key: 'Shift', code: 'ShiftLeft' });
  h.button.dataset.key = '40';
  h.touchpad.handlers.click({ target: { closest: () => h.button }, detail: 0 });
  assert.deepEqual(h.sent.slice(-2), [0x2d, 0x2d], '屏幕与实体 Shift 均发送修饰键本身');
  h.sent.length = 0;
  const event = { target: { closest: () => h.button }, button: 0, detail: 1, preventDefault() {} };
  const photoKey = label => String(globalThis.BBK4988Skin.keys.find(key => key.label === label).code);
  h.button.dataset.key = photoKey('Shift');
  h.realisticDevice.handlers.pointerdown(event);
  h.realisticDevice.handlers.click(event);
  assert.deepEqual(h.sent, [0x2d], '拟真 Shift 本身不能触发随机遇敌菜单');
  h.button.dataset.key = photoKey('中英符');
  h.realisticDevice.handlers.click({ ...event, detail: 0 });
  assert.deepEqual(h.sent, [0x2d, 0x28], '拟真中英符保留原机键码');
  h.keydown({ key: 'Delete', code: 'Delete' });
  assert.deepEqual(h.sent.slice(2), [0x2d, 0x37], 'PC 删除键仍可打开遇敌菜单');
  assert.deepEqual(BBK.gameKeySequence(0x38, fingerprint), [0x38]);
  rom[rom.length - 1] ^= 1;
  for (const other of ['', BBK.HOME_ROM_ID, BBK.romStorageId(rom)]) {
    assert.deepEqual(BBK.gameKeySequence(0x2a, other), [0x2a]);
    assert.deepEqual(BBK.gameKeySequence(0x2d, other), [0x2d]);
  }
});

test('a keycap label click sends one device key, including keyboard activation', () => {
  const h = inputHarness();
  const event = { target: { closest: () => h.button }, detail: 1 };
  h.touchpad.handlers.click(event);
  h.touchpad.handlers.click({ ...event, detail: 0 });
  assert.deepEqual(h.sent, [41, 41]);
  h.context.gamePicker.hidden = false;
  h.touchpad.handlers.click(event);
  assert.deepEqual(h.sent, [41, 41]);
});

test('简化词典触屏键盘提供全部数字和字母，切换游戏后隐藏且不会重复挂载', () => {
  const h = inputHarness();
  const element = () => ({
    dataset: {}, children: [], blur() {},
    get childElementCount() { return this.children.length; },
    appendChild(child) { this.children.push(child); },
  });
  const typing = element();
  h.document.createElement = element;
  Object.assign(h.context, {
    dictionaryTyping: typing, dictionaryKeys: {}, dictionarySpeakKey: {}, dictRow: {}, gameRow: {},
    dictionaryMap: {}, gameMap: {}, touchShift: element(),
  });
  vm.runInNewContext(source.slice(source.indexOf('  function letterKey('), source.indexOf('  function pcKeyToEmuKey(')) +
    source.slice(source.indexOf('  function mountDictionaryTyping('), source.indexOf('  function restoreCurrentRomFromStorage(')), h.context);
  for (const id of [h.context.BBK.HOME_ROM_ID, '扫雷', h.context.BBK.HOME_ROM_ID]) {
    h.context.currentRom.id = id;
    h.context.syncTouchpadMode();
    assert.equal(h.context.dictionaryKeys.hidden, id === '扫雷');
  }
  const keys = typing.children.flatMap(row => row.children);
  const labels = keys.map(key => key.textContent);
  assert.equal(labels.slice().sort().join(''), '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  h.touchpad.contains = node => keys.includes(node);
  for (const key of keys) {
    const event = { target: { closest: () => key }, button: 0, detail: 1, preventDefault() {} };
    h.touchpad.handlers.pointerdown(event);
    h.touchpad.handlers.click(event);
  }
  assert.deepEqual(h.sent, labels.map(key => pcKeyToEmuKey({ key }, true)));
});

test('pointer press sends immediately, release click is deduplicated, and keyboard click still works', () => {
  for (const surfaceName of ['touchpad', 'realisticDevice']) {
    const h = inputHarness();
    const surface = h[surfaceName];
    const event = { target: { closest: () => h.button }, button: 0, detail: 1, preventDefault() {} };
    surface.handlers.pointerdown(event);
    assert.deepEqual(h.sent, [41], 'input must arrive before releasing the finger');
    surface.handlers.click(event);
    assert.deepEqual(h.sent, [41], 'release must not send a second key');
    surface.handlers.click({ ...event, detail: 0 });
    assert.deepEqual(h.sent, [41, 41], 'keyboard/assistive activation stays supported');
    // A cancelled gesture has no click; it must not swallow the next press.
    surface.handlers.pointerdown(event);
    surface.handlers.pointerdown(event);
    surface.handlers.click(event);
    assert.deepEqual(h.sent, [41, 41, 41, 41]);
  }
});

test('pointer keys respect disabled controls, dialogs and device state; power waits for click', () => {
  const h = inputHarness();
  const event = { target: { closest: () => h.button }, button: 0, detail: 1, preventDefault() {} };
  h.touchpad.handlers.pointerdown({ ...event, button: 2 });
  h.button.disabled = true;
  h.touchpad.handlers.pointerdown(event);
  h.button.disabled = false;
  for (const [obj, prop, value] of [
    [h.context.gamePicker, 'hidden', false], [h.context.saveManager, 'hidden', false],
    [h.context, 'deviceAsleep', true], [h.context, 'exited', true], [h.context, 'started', false],
  ]) {
    const original = obj[prop];
    obj[prop] = value;
    h.touchpad.handlers.pointerdown(event);
    obj[prop] = original;
    h.touchpad.handlers.click(event);
  }
  assert.deepEqual(h.sent, []);
  h.button.dataset.deviceAction = 'power';
  h.touchpad.handlers.pointerdown(event);
  assert.equal(h.context.deviceAsleep, false);
  h.touchpad.handlers.click(event);
  assert.equal(h.context.deviceAsleep, true);
});

test('photo keyboard follows the physical 4988 key layout and stays inside the device without overlaps', () => {
  const skin = globalThis.BBK4988Skin;
  const { crop } = skin.photo;
  assert.ok(Math.abs(skin.photo.screen.width / skin.photo.screen.height - 159 / 96) < 1e-9,
    'the gameplay viewport must preserve the native 159:96 aspect ratio');
  assert.ok(skin.photo.screen.width < skin.photo.lcd.width * 0.8,
    'the gameplay viewport must not cover the LCD status margins');
  assert.ok(skin.photo.lcd.width > skin.photo.screen.width,
    'the LCD shell must leave room for ornaments on both sides');
  const expectedCodes = [
    0, 1, 2, 3,
    8, 9, 10, 11, 12, 13, 14, 15,
    16, 17, 18, 19, 20, 21, 22, 23,
    24, 25, 26, 27, 28, 29, 30, 31,
    32, 33, 34, 35, 36, 37, 38, 39, 40,
    45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59,
  ];
  assert.deepEqual(skin.keys.map(key => key.code).sort((a, b) => a - b), expectedCodes);
  for (const key of skin.keys) {
    if (/^[A-Z0-9]$/.test(key.label)) assert.equal(pcKeyToEmuKey({ key: key.label }), key.code);
    const box = skin.position(key.rect);
    assert.ok(box.left >= crop.x && box.top >= crop.y);
    assert.ok(box.left + box.width <= crop.x + crop.width);
    assert.ok(box.top + box.height <= crop.y + crop.height);
    for (const other of skin.keys.filter(other => other.code > key.code)) {
      const b = skin.position(other.rect);
      const overlap = Math.min(box.left + box.width, b.left + b.width) > Math.max(box.left, b.left)
        && Math.min(box.top + box.height, b.top + b.height) > Math.max(box.top, b.top);
      assert.equal(overlap, false, `${key.label} overlaps ${other.label}`);
    }
  }
  // Specific landmarks from the generated 4988 photo, rather than the old 4980 layout.
  const byCode = code => skin.keys.find(key => key.code === code).rect;
  assert.ok(byCode(1)[1] > byCode(33)[1], 'directory is below the letter keyboard');
  assert.ok(byCode(54)[0] > byCode(39)[0], 'space is to the right of M');
  assert.ok(byCode(32)[0] > byCode(54)[0], 'input method is to the right of space');
  assert.ok(byCode(40)[0] > byCode(32)[0], 'Chinese/English is the rightmost oval key');
  assert.ok(byCode(58)[0] > byCode(53)[0], 'page up is to the right of up');
  assert.ok(byCode(59)[0] > byCode(56)[0], 'page down is to the right of down');
  assert.ok(byCode(47)[2] > byCode(46)[2], 'Enter is wider than Exit');
});

test('front-view skin trims the photo margins and keeps the entire LCD visible', () => {
  const skin = globalThis.BBK4988Skin;
  const { crop, lcd, width, height } = skin.photo;
  assert.equal(skin.photo.src, 'assets/4988_background.png');
  assert.ok(crop.x > 0 && crop.x + crop.width < width);
  assert.ok(crop.y > 0 && crop.y + crop.height < height);
  assert.ok(lcd.x >= crop.x && lcd.x + lcd.width <= crop.x + crop.width);
  assert.ok(lcd.y >= crop.y && lcd.y + lcd.height <= crop.y + crop.height);
  assert.doesNotMatch(skinCss, /--photo-leveling-rotation/);
});

test('settings move the same screen between interfaces, persist selection and mount the photo once', () => {
  const storage = new Map();
  const wrapper = { canvas: {} };
  const container = () => ({ appendChild(child) { child.parent = this; } });
  const gameScreenHost = container();
  const layer = container();
  let mounts = 0;
  let blurs = 0;
  const context = vm.createContext({
    BBK: globalThis.BBK4988Glue, currentRom: { id: '' },
    navigatingPageControls: false,
    interfaceToggle: { checked: false, addEventListener(name, fn) { this.change = fn; }, blur() { blurs++; } },
    document: { documentElement: { classList: { toggle() {} } } },
    deviceSkin: null, wrapper, gameScreenHost, realisticDevice: {}, touchpad: {},
    global: { BBK4988Skin: { mount() { mounts++; return { layer, show() {} }; } } },
    readLS: key => storage.get(key), writeLS: (key, value) => storage.set(key, value), clearPressedKeys() {},
  });
  vm.runInContext(source.slice(
    source.indexOf('  /* ---------- Display settings ---------- */'),
    source.indexOf('  /* ---------- Touchpad + physical keyboard ---------- */'),
  ), context);
  vm.runInContext("setInterfaceMode('');", context);
  assert.equal(context.interfaceToggle.checked, false);
  assert.equal(context.realisticDevice.hidden, true);
  assert.equal(wrapper.parent, gameScreenHost);
  for (let i = 0; i < 2; i++) {
    context.interfaceToggle.checked = true;
    context.interfaceToggle.change();
    assert.equal(wrapper.parent, layer);
    assert.equal(context.touchpad.hidden, true);
    assert.equal(context.realisticDevice.hidden, false);
    assert.equal(storage.get('bbk4988.interfaceMode'), 'realistic');
    context.interfaceToggle.checked = false;
    context.interfaceToggle.change();
    assert.equal(wrapper.parent, gameScreenHost);
    assert.equal(context.touchpad.hidden, false);
  }
  assert.equal(mounts, 1);
  assert.equal(blurs, 4, '指针切换界面后释放开关焦点，避免拦截下一次按键');
  context.navigatingPageControls = true;
  context.currentRom.id = context.BBK.HOME_ROM_ID;
  context.syncInterfaceMode();
  assert.equal(context.interfaceToggle.checked, true, '首次进入词典使用完整键盘');
  context.interfaceToggle.checked = false;
  context.interfaceToggle.change();
  assert.equal(blurs, 4, 'Tab 选中的开关保留键盘焦点');
  assert.equal(storage.get('bbk4988.dictionaryInterfaceMode'), 'game');
  context.syncInterfaceMode();
  assert.equal(context.interfaceToggle.checked, false, '记录用户的词典界面选择');
});

test('photo keys send the same input and F1 bypasses the asleep input gate without repeating', () => {
  const h = inputHarness();
  h.realisticDevice.handlers.click({ target: { closest: () => h.button }, detail: 1 });
  assert.deepEqual(h.sent, [41]);
  h.keydown({ key: 'F1' });
  assert.equal(h.context.deviceAsleep, true);
  h.keydown({ key: 'F1', repeat: true });
  assert.equal(h.context.deviceAsleep, true);
  h.keydown();
  assert.deepEqual(h.sent, [41]);
  h.button.dataset.deviceAction = 'power';
  h.button.dataset.key = '0';
  h.realisticDevice.handlers.click({ target: { closest: () => h.button }, detail: 1 });
  assert.equal(h.context.deviceAsleep, false);
  assert.deepEqual(h.sent, [41], 'power never sends ignored key zero to wasm');
});

test('power button suspends and resumes the same runtime and respects open dialogs', () => {
  const calls = [];
  let blank = false;
  const context = vm.createContext({
    started: true, exited: false, deviceAsleep: false, powerStarting: false,
    BBK: globalThis.BBK4988Glue, nativeSaveRomId: 'example',
    stopDictionarySpeech() {},
    dialogIsOpen: () => false,
    wrapper: { classList: { toggle(name, value) { blank = value; } } },
    devicePowerStatus: {}, clearPressedKeys() {},
    pauseEmulator() { calls.push('pause'); },
    resumeEmulator() { calls.push('resume'); },
    handleAutoSave() { calls.push('save'); },
  });
  vm.runInContext(source.slice(source.indexOf('  function showDevicePowerState('), source.indexOf('  function resetDevice()')), context);
  vm.runInContext('toggleDevicePower()', context);
  assert.equal(blank, true);
  assert.equal(context.started, true);
  assert.deepEqual(calls, ['pause', 'save']);
  vm.runInContext('toggleDevicePower()', context);
  assert.equal(blank, false);
  assert.deepEqual(calls, ['pause', 'save', 'resume']);
  context.dialogIsOpen = () => true;
  vm.runInContext('toggleDevicePower()', context);
  assert.equal(context.deviceAsleep, false);
});
