import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import {
  runtimeSource, biosBytes, createModule, withWasmBytes,
  createDictionary, stepDictionaries, bootDictionaries,
} from "./eebbk-fixtures.mjs";
import "../eebbk/glue.js";

test("伏魔记 1.3 底层直接载入沿用模拟器初始 RTC 秒数，快照能读取随机数状态", async () => {
  const mod = await createDictionary();
  const rom = fs.readFileSync("eebbk/roms/伏魔记-1.3.gam");
  const glue = globalThis.BBK4988Glue;
  assert.equal(withWasmBytes(mod, rom, mod._web_load_game), 1);
  stepDictionaries(40, mod);
  const size = mod._web_save_size();
  const ptr = mod._malloc(size);
  try {
    mod._web_save(ptr);
    const bytes = mod.HEAPU8.subarray(ptr, ptr + size);
    const id = glue.romStorageId(rom);
    assert.equal(bytes[0x234], 0);
    assert.equal(glue.fmjRandomState(bytes, id), 0);
    assert.equal(glue.fmjRandomState(bytes, "other"), null);
    assert.equal(glue.fmjRandomState(bytes.subarray(0, 16), id), null);
    const copy = bytes.slice();
    copy.set([0x67, 0x45, 0x23, 0xf1], 0x192a);
    assert.equal(glue.fmjRandomState(copy, id), 0xf1234567);
    copy[0x192e] = 0;
    assert.equal(glue.fmjRandomState(copy, id), null);
  } finally {
    mod._free(ptr);
  }
});

test("A4988 reports one short tone per accepted key and honors the native sound switch", async () => {
  const taps = [];
  const melody = [];
  const mod = await createDictionary({
    onKeyTone(frequency, duration) { taps.push([frequency, duration]); },
    onSpeaker(first, second) { melody.push([first, second]); },
  });
  bootDictionaries(mod);
  taps.length = 0;
  melody.length = 0;
  for (let i = 0; i < 12; i++) mod._web_keydown(0x01);
  stepDictionaries(30, mod);
  assert.deepEqual(taps, Array.from({ length: 12 }, () => [3276.8, 0.016]));
  assert.deepEqual(melody, [], "Key pulses do not also go through the continuous melody output");

  function press(...keys) {
    for (const key of keys) {
      mod._web_keydown(key);
      stepDictionaries(120, mod);
    }
  }
  press(0x3a, 0x09, 0x0c, 0x38, 0x3b, 0x2f); // 工具 → 系统设置 → 声音开关 → 按键音效关
  taps.length = 0;
  press(0x38, 0x35);
  assert.deepEqual(taps, [], "Keys stay silent after turning key sounds off");
  press(0x0c, 0x38, 0x3b, 0x2f); // Turn key sounds back on.
  taps.length = 0;
  press(0x38);
  assert.deepEqual(taps, [[3276.8, 0.016]]);
});

test("A4988 inactivity shutdown and scheduled alarm wake use the firmware", async () => {
  const notes = [];
  const mod = await createDictionary({ onSpeaker(first, second) { notes.push([first, second]); } });
  bootDictionaries(mod);
  function keys(...codes) {
    for (const code of codes) {
      mod._web_keydown(code);
      stepDictionaries(180, mod);
    }
  }
  assert.equal(mod._web_set_clock(2004, 275, 12 * 3600 + 29 * 60), 1);
  keys(0x3a, 0x0b, 0x09, 0x2f); // 工具 → 时间助手 → 日程 → 添加
  keys(0x38, 0x38, 0x38, 0x2f, 0x2f, 0x2f); // 铃声提醒，保存 12:30 日程
  keys(0x2e, 0x01, 0x00);
  assert.equal(mod._web_device_asleep(), 1);
  notes.length = 0;
  mod._web_tick_rtc(60);
  stepDictionaries(300, mod);
  assert.equal(mod._web_device_asleep(), 0, "The saved alarm wakes the dictionary");
  assert.ok(new Set(notes.filter(([first, second]) => first || second).map(String)).size > 2,
    "The alarm drives a changing two-channel melody");
  keys(0x2e, 0x01);
  mod._web_tick_rtc(300);
  stepDictionaries(30, mod);
  assert.equal(mod._web_device_asleep(), 1, "The stock inactivity countdown powers the dictionary off");
  keys(0x01);
  assert.equal(mod._web_device_asleep(), 1, "Normal keys leave it asleep");
  keys(0x00);
  assert.equal(mod._web_device_asleep(), 0);
});

test("A4988 listening playback passes the displayed English dialogue to browser speech", async () => {
  const spoken = [];
  const mod = await createDictionary({
    onDictionarySpeech(bytes, _rate, _volume, dialogue) {
      if (dialogue) spoken.push(Buffer.from(bytes).toString("ascii").replaceAll("\0", " "));
    },
  });
  bootDictionaries(mod);
  function press(key, count = 200) {
    mod._web_keydown(key);
    stepDictionaries(count, mod);
  }
  function screen() {
    const start = mod._web_get_framebuffer_rgba();
    return mod.HEAPU8.slice(start, start + 159 * 96 * 4);
  }
  for (const key of [0x3b, 0x3b, 0x3b, 0x2f, 0x08, 0x08]) press(key); // 听力 → 日常用语 → 问候·寒暄 → 初次见面

  const firstTurn = screen();
  press(0x31, 24); // 0 发音
  assert.equal(spoken.length, 1, "The speaker key reads the visible turn without waiting for the DSP");
  assert.match(spoken[0], /^Mr\. Brown, may I/);
  press(0x38, 24);
  assert.notDeepEqual(screen(), firstTurn, "Down still changes the displayed turn immediately after speaking");
  press(0x31, 24);
  assert.equal(spoken.length, 2);
  assert.match(spoken[1], /^Hello\. Nice to/);
  const secondTurn = screen();
  press(0x2e, 24);
  assert.notDeepEqual(screen(), secondTurn, "Escape still leaves the lesson after speaking");

  press(0x38); // 接续话题
  press(0x2f);
  spoken.length = 0;
  press(0x31);
  assert.equal(spoken.length, 1);
  assert.match(spoken[0], /^John, this is Mr\.[\s\S]*alking about\.\s*$/,
    "Padding from the previous lesson must not be read after the new sentence");
  press(0x2e);

  press(0x08);
  spoken.length = 0;
  press(0x37); // ←发音
  press(0x39, 450); // 单句→
  assert.equal(spoken.length, 1, "Single playback reads the selected turn");
  assert.match(spoken[0], /^Mr\. Brown, may I/);
  spoken.length = 0;
  press(0x37, 450); // ←全文
  assert.equal(spoken.length, 4, "All four speaker turns in this lesson reach browser speech");
});

test("A4988 dictation reads each quiz answer twice and signals when the question changes", async () => {
  const spoken = [];
  const mod = await createDictionary({
    onDictionarySpeech(bytes, _rate, _volume, _dialogue, newQuestion) {
      spoken.push([Buffer.from(bytes).toString("ascii"), Boolean(newQuestion)]);
    },
  });
  bootDictionaries(mod);
  function press(key) {
    mod._web_keydown(key);
    stepDictionaries(300, mod);
  }
  for (let i = 0; i < 5; i++) press(0x3b); // 学习
  press(0x08); // 听写测验
  assert.deepEqual(spoken, [], "The range selector has no active question yet");
  press(0x2f);
  assert.deepEqual(spoken.splice(0), [["a", true], ["a", false]]);
  press(0x18); // Answer "a": the firmware automatically advances.
  assert.deepEqual(spoken.splice(0), [["due", true], ["due", false]]);
  press(0x2f); // Skip to the next question.
  assert.deepEqual(spoken, [["catch", true], ["catch", false]]);
});

test("A4988 speaks the current entry in additional dictionary and reading apps", async (t) => {
  const cases = [
    { name: "国际音标", page: 5, keys: [0x0c, 0x08, 0x08], expected: [/^bed$/] },
    { name: "万用词汇", page: 0, keys: [0x30, 0x09, 0x08], expected: [/^broccoli$/] },
    { name: "现代汉语", page: 0, keys: [0x0b, 0x19, 0x1d, 0x17, 0x09, 0x2f], expected: [/^时$/] },
    { name: "现汉汉英", page: 0, keys: [0x0c, 0x19, 0x1d, 0x17, 0x08, 0x2f], expected: [/^是$/] },
    { name: "成语词典", page: 0, keys: [0x0e, 0x19, 0x1d, 0x17, 0x08, 0x2f], expected: [/^唉声叹气$/] },
    { name: "无内置录音的词条", page: 0, keys: [0x0f, 0x19, 0x1d, 0x17, 0x08, 0x2f], expected: [/^SBS$/] },
    { name: "英美对照", page: 5, keys: [0x0f, 0x08, 0x08, 0x2f], expected: [/^about$/, /^around$/] },
    { name: "英语语法", page: 5, keys: [0x0d, 0x08, 0x08], expected: [/^In English,.*use an article/] },
    { name: "社交礼仪", page: 5, keys: [0x0e, 0x08, 0x08], expected: [/^When talking to strangers/] },
    {
      name: "唐诗欣赏", page: 6, keys: [0x08, 0x2f, 0x2f, 0x2f], expected: [/登乐游原.*夕阳无限好/],
      next: [/^蝉.*本以高难饱/, /^风雨.*销愁又几千。$/, /^夜雨寄北.*巴山夜雨涨秋池/],
    },
    {
      name: "宋词欣赏", page: 6, keys: [0x09, 0x2f, 0x2f, 0x2f], expected: [/苏幕遮.*碧云天/],
      next: [/^渔家傲.*塞下秋来风景异/, /^御街行.*纷纷坠叶飘香砌/],
    },
    {
      name: "中国文化", page: 6, keys: [0x0a, 0x2f, 0x2f], expected: [/中国创世神话之一/],
      next: [/中国创世神话之一，最早记录在《淮南子/],
    },
    {
      name: "成语故事", page: 6, keys: [0x0b, 0x2f, 0x2f], expected: [/春秋时，齐国攻打鲁国/],
      next: [/战国时，齐国国君齐威王/],
    },
    {
      name: "电子图书", page: 10, keys: [0x08, 0x08, 0x2f, 0x2f],
      book: "HELLO BOOK. This is a reading sample.", expected: [/^HELLO BOOK\. This is a reading sample\.$/],
    },
  ];
  for (const { name, page, keys, expected, next, book } of cases) {
    await t.test(name, async () => {
      const spoken = [];
      const mod = await createDictionary({
        onDictionarySpeech(bytes, _rate, _volume, format, _restart, american) {
          const text = new TextDecoder(format === 2 ? "gb18030" : "utf-8").decode(bytes);
          spoken.push({ text: text.trim(), american: Boolean(american) });
        },
      });
      bootDictionaries(mod);
      if (book) {
        const file = globalThis.BBK4988Glue.makeDictionaryBook("READ BOOK", book);
        assert.equal(withWasmBytes(mod, file, mod._web_install_file), 0x3f);
      }
      function press(key, count = 160) {
        mod._web_keydown(key);
        stepDictionaries(count, mod);
      }
      for (let i = 0; i < page; i++) press(0x3b, 50);
      for (const key of keys) press(key);
      spoken.length = 0;
      press(0x31);
      assert.equal(spoken.length, expected.length);
      for (let i = 0; i < expected.length; i++) assert.match(spoken[i].text, expected[i]);
      if (next) {
        for (const passage of next) {
          spoken.length = 0;
          press(0x39); // → 下一篇
          press(0x31);
          assert.equal(spoken.length, 1, "The newly opened passage can be read aloud");
          assert.match(spoken[0].text, passage);
        }
        spoken.length = 0;
        press(0x37); // ← 上一篇
        press(0x31);
        assert.equal(spoken.length, 1);
        assert.match(spoken[0].text, next.at(-2) ?? expected[0]);
        spoken.length = 0;
        press(0x2e);
        press(0x31);
        assert.deepEqual(spoken, [], "The index must not read the last opened passage");
      }
      if (name === "英美对照") assert.deepEqual(spoken.map(word => word.american), [false, true]);
      if (name === "国际音标") {
        for (let i = 0; i < 7; i++) press(0x39);
        spoken.length = 0;
        press(0x31);
        assert.deepEqual(spoken.map(word => word.text), ["caught"]);
        for (let i = 0; i < 10; i++) press(0x39);
        spoken.length = 0;
        press(0x31);
        assert.deepEqual(spoken.map(word => word.text), ["boy"]);
      }
      if (name === "无内置录音的词条") {
        spoken.length = 0;
        press(0x30);
        assert.deepEqual(spoken.map(word => word.text), ["SBS", "SBS", "SBS"]);
        spoken.length = 0;
        press(0x2e);
        press(0x31);
        assert.deepEqual(spoken, [], "Returning to the index must not read the old headword");
        press(0x2f);
        press(0x39);
        press(0x39);
        press(0x31);
        assert.deepEqual(spoken.map(word => word.text), ["SIM卡"]);
      }
    });
  }
});

test("A4988 study and vocabulary speech follows articles into later ROM banks", async (t) => {
  const cases = [
    { name: "英语语法", page: 5, keys: [0x0d, 0x08, 0x08], next: [/^The dictionary shows/, /^Note that most proper nouns/] },
    { name: "社交礼仪", page: 5, keys: [0x0e, 0x08, 0x08], next: [/^When you know people/] },
    { name: "万用词汇", page: 0, keys: [0x30, 0x09, 0x08], next: [/^potato$/] },
  ];
  for (const { name, page, keys, next } of cases) {
    await t.test(name, async () => {
      const spoken = [];
      const mod = await createDictionary({
        onDictionarySpeech(bytes) { spoken.push(new TextDecoder("gb18030").decode(bytes)); },
      });
      bootDictionaries(mod);
      function press(key) {
        mod._web_keydown(key);
        stepDictionaries(160, mod);
      }
      for (let i = 0; i < page; i++) press(0x3b);
      for (const key of keys) press(key);
      for (const article of next) {
        press(0x2e);
        press(0x38);
        press(0x31);
        assert.deepEqual(spoken, [], "A highlighted index item is not an open article");
        press(0x2f);
        press(0x31);
        assert.equal(spoken.length, 1);
        assert.match(spoken.pop(), article);
      }
    });
  }
});

test("A4988 reads the visible TXT window after scrolling by lines and pages", async () => {
  const spoken = [];
  const mod = await createDictionary({
    onDictionarySpeech(bytes) { spoken.push(new TextDecoder("gb18030").decode(bytes).trim()); },
  });
  bootDictionaries(mod);
  const body = Array.from({ length: 48 }, (_, i) =>
    `Line ${String(i + 1).padStart(2, "0")}. Learning speech on a new page.`).join("\r\n");
  const book = globalThis.BBK4988Glue.makeDictionaryBook("READ BOOK", body);
  assert.equal(withWasmBytes(mod, book, mod._web_install_file), 0x3f);
  function press(key) {
    mod._web_keydown(key);
    stepDictionaries(160, mod);
  }
  function expectSpeech(expected) {
    press(0x31);
    assert.equal(spoken.length, 1);
    assert.match(spoken.pop(), expected);
  }
  for (let i = 0; i < 10; i++) press(0x3b);
  for (const key of [0x08, 0x08, 0x2f, 0x2f]) press(key);
  expectSpeech(/^Line 01\./);
  press(0x38);
  expectSpeech(/^eech on a new page\./);
  press(0x38);
  expectSpeech(/^Line 02\./);
  press(0x35);
  expectSpeech(/^eech on a new page\./);
  press(0x3b);
  expectSpeech(/^speech on a new page\.\s+Line 05\./);
  press(0x2e);
  press(0x31);
  assert.deepEqual(spoken, [], "Leaving the reader stops the book from being read");
});

test("混排 TXT 换行不截断 GBK 字符，逐行、翻页和回翻都能读出原文", async () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync("js/encoding-indexes.js", "utf8"), context);
  const index = context["encoding-indexes"].gb18030;
  const gbk = new TextDecoder("gbk", { fatal: true });
  const body = "词典故事".repeat(80);
  const makeBook = text => globalThis.BBK4988Glue.makeDictionaryBook("中英混排", text, index);
  const book = makeBook("a" + body);
  const spoken = [];
  const mod = await createDictionary({
    onDictionarySpeech(bytes) { spoken.push(gbk.decode(bytes)); },
  });
  bootDictionaries(mod);
  assert.equal(withWasmBytes(mod, book, mod._web_install_file), 0x3f);
  function press(key) {
    mod._web_keydown(key);
    stepDictionaries(160, mod);
  }
  for (let i = 0; i < 10; i++) press(0x3b);
  for (const key of [0x08, 0x08, 0x2f, 0x2f]) press(key);
  function readPage() {
    press(0x31);
    assert.equal(spoken.length, 1);
    return spoken.pop();
  }
  const first = "a" + body.slice(0, 9) + " " + body.slice(9, 59);
  assert.equal(readPage(), first);
  press(0x38); // 下移一行
  assert.equal(readPage(), body.slice(9, 69));
  press(0x35);
  press(0x3b); // 下页
  assert.equal(readPage(), body.slice(59, 119));
  press(0x3a);
  assert.equal(readPage(), first);

  // 固件按字节划分行，CR/LF 也各占一格。只有跨行的双字节字符需要补空格。
  for (const prefix of ["X".repeat(18), "X".repeat(19), "X".repeat(20), "X".repeat(17) + "\r\n"]) {
    const actual = makeBook(prefix + "词").subarray(0x40, -1);
    assert.equal(gbk.decode(actual), prefix + (prefix.length === 19 ? " " : "") + "词");
  }
});

test("A4988 restores a TXT book imported by an older Web version", async () => {
  const mod = await createDictionary();
  const book = globalThis.BBK4988Glue.makeDictionaryBook("OLD BOOK", "A previously imported book.");
  const oldBook = book.slice();
  oldBook[4] = 0;
  assert.equal(withWasmBytes(mod, oldBook, mod._web_install_file), 0x3f);
  function flashImage() {
    return withWasmBytes(mod, new Uint8Array(mod._web_save_ram_size()), (ptr, length) => {
      mod._web_save_ram(ptr);
      return Buffer.from(mod.HEAPU8.slice(ptr, ptr + length));
    });
  }
  assert.equal(withWasmBytes(mod, flashImage(), mod._web_load_save_ram), 1);
  assert.equal(mod._web_save_ram_revision(), 1, "The legacy Web book header was migrated");
  assert.ok(flashImage().includes(book), "Flash contains the book with the updated native TXT header");
});

test("A4988 can exit the firmware's send menu with no cable", async () => {
  const mod = await createDictionary();
  bootDictionaries(mod);
  const book = globalThis.BBK4988Glue.makeDictionaryBook("A BOOK", "A local book.");
  assert.equal(withWasmBytes(mod, book, mod._web_install_file), 0x3f);

  function press(key, frames = 100) {
    mod._web_keydown(key);
    stepDictionaries(frames, mod);
  }
  function screen() {
    const ptr = mod._web_get_framebuffer_rgba();
    return mod.HEAPU8.slice(ptr, ptr + mod._web_get_fb_width() * mod._web_get_fb_height() * 4);
  }

  press(0x3a);
  press(0x3a); // 下载
  press(0x0b); // 发送资料
  const sendMenu = screen();
  press(0x2f); // Open the book list.
  assert.notDeepEqual(screen(), sendMenu);
  press(0x2f, 1200); // Attempt to send the book and wait for the timeout.
  press(0x2e);
  assert.deepEqual(screen(), sendMenu, "Escape returns to the send menu after the timeout");
});

test("EEBBK runtime stays lazy and excludes the MEMFS preload runtime", () => {
  const markup = fs.readFileSync("eebbk/index.html", "utf8");
  assert.doesNotMatch(markup, /<script[^>]+gam4988\.js/);
  assert.doesNotMatch(runtimeSource, /MEMFS|FS_createDataFile|gam4988\.data/);
  assert.equal(biosBytes.byteLength, 13 * 0x200000, "A4988 数据包应包含 13 个 2 MiB 区段");
});

test("A4988 reports the opened Longman headword when the firmware requests pronunciation", async () => {
  const words = [];
  const rates = [];
  const mod = await createModule({
    onDictionarySpeech(bytes, rate) {
      words.push(Buffer.from(bytes).toString("ascii"));
      rates.push(rate);
    },
  });
  const biosPtr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, biosPtr);
  assert.equal(mod._web_init(biosPtr, biosBytes.byteLength), 0);
  mod._free(biosPtr);

  function frames(count) {
    for (let i = 0; i < count; i++) mod._web_run_frame();
  }
  function key(code, count = 200) {
    mod._web_keydown(code);
    frames(count);
  }

  frames(240);
  key(0x26, 1700); // N at the initial memory prompt.
  key(0x02); // 双解
  key(0x2f);
  for (const char of "apple") key(globalThis.BBK4988Glue.pcKeyToEmuKey({ key: char }));
  assert.deepEqual(words, []);
  key(0x2f);
  key(0x31, 4); // 0 发音
  assert.deepEqual(words, ["ap=ple"]);
  assert.deepEqual(rates, [1]);
  key(0x0e); // 7 语速
  key(0x38);
  key(0x2f);
  key(0x30); // 9 复读
  assert.deepEqual(words.splice(1), ["ap=ple", "ap=ple", "ap=ple"]);
  assert.deepEqual(rates.slice(1), [0.9, 0.9, 0.9]);

  key(0x2e);
  key(0x38);
  key(0x2f);
  key(0x31, 4);
  assert.deepEqual(words, ["ap=ple", "ap=pli=ance"]);
});

test("A4988 calendar accepts local civil time and ticks across a leap-year boundary", async () => {
  const mod = await createModule();
  const ptr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, ptr);
  assert.equal(mod._web_init(ptr, biosBytes.byteLength), 0);
  mod._free(ptr);
  assert.equal(mod._web_set_clock(2024, 366, 86398), 0, "Wait for the firmware to initialize its clock");
  for (let i = 0; i < 240; i++) mod._web_run_frame();
  assert.equal(mod._web_set_clock(2026, 366, 0), 0);
  assert.equal(mod._web_set_clock(2024, 366, 86398), 1);
  mod._web_tick_rtc(4);
  assert.equal(mod._web_get_clock(), 2025 * 512 * 86400 + 2);
});

test("The A4988 system brightness menu changes the LCD palette", async () => {
  const mod = await createModule();
  const ptr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, ptr);
  assert.equal(mod._web_init(ptr, biosBytes.byteLength), 0);
  mod._free(ptr);
  function frames(count) {
    for (let i = 0; i < count; i++) mod._web_run_frame();
  }
  function key(code, count = 120) {
    mod._web_keydown(code);
    frames(count);
  }
  function distinctColors() {
    const framebuffer = mod._web_get_framebuffer_rgba();
    const pixels = new Uint32Array(mod.HEAPU8.buffer, framebuffer, 159 * 96);
    return new Set(pixels);
  }
  frames(240);
  key(0x26, 1800); // N at the memory prompt.
  key(0x01, 600); // 目录
  key(0x3a); // 工具
  key(0x09); // 系统设置
  key(0x08); // 屏幕亮度
  const original = distinctColors();
  for (let i = 0; i < 5; i++) key(0x39);
  assert.notDeepEqual(distinctColors(), original);
  for (let i = 0; i < 5; i++) key(0x37);
  assert.deepEqual(distinctColors(), original);
});

test("A4988 installs books and games into device Flash without replacing existing files", async () => {
  const mod = await createModule();
  function withBytes(bytes, action) {
    const ptr = mod._malloc(bytes.byteLength);
    try {
      mod.HEAPU8.set(bytes, ptr);
      return action(ptr, bytes.byteLength);
    } finally {
      mod._free(ptr);
    }
  }
  assert.equal(withBytes(biosBytes, mod._web_init), 0);
  const encodingContext = {};
  vm.runInNewContext(fs.readFileSync("js/encoding-indexes.js", "utf8"), encodingContext);
  const book = globalThis.BBK4988Glue.makeDictionaryBook("测试图书名太长", "步步高 4988",
    encodingContext["encoding-indexes"].gb18030);
  const gbk = new TextDecoder("gbk");
  assert.equal(gbk.decode(book.subarray(6, 16)), "测试图书名");
  assert.equal(gbk.decode(book.subarray(0x40, -1)), "步步高 4988");
  assert.equal(withBytes(Uint8Array.of(0x54), mod._web_install_file), -1);
  assert.equal(withBytes(book, mod._web_install_file), 0x3f);
  assert.equal(withBytes(book, mod._web_install_file), 0);
  const game = fs.readFileSync("eebbk/roms/扫雷.gam");
  assert.equal(withBytes(game, mod._web_install_file), 0x3d);
  assert.equal(mod._web_save_ram_revision(), 2);

  const flashPtr = mod._malloc(0x200000);
  mod._web_save_ram(flashPtr);
  const flash = mod.HEAPU8.slice(flashPtr, flashPtr + 0x200000);
  mod._free(flashPtr);
  assert.deepEqual(flash.subarray(0x8000, 0x8050), biosBytes.subarray(0, 0x50));
  for (const [entry, bytes, type] of [[0x8050, book, 0x3f], [0x8060, game, 0x3d]]) {
    const address = ((flash[entry] << 8) | (flash[entry + 1] << 16)) + 0x8000;
    assert.equal(flash[entry + 15], type);
    assert.deepEqual(flash.subarray(address, address + bytes.length), new Uint8Array(bytes));
  }
  assert.equal(withBytes(flash, mod._web_load_save_ram), 1);
  assert.equal(withBytes(book, mod._web_install_file), 0, "已安装文件能从原生存档恢复");
});

test("A4988 home system exposes and restores the complete 2 MiB Flash", async () => {
  const mod = await createModule();
  const biosPtr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, biosPtr);
  assert.equal(mod._web_init(biosPtr, biosBytes.byteLength), 0);
  mod._free(biosPtr);

  assert.equal(mod._web_save_ram_size(), 0x200000);
  assert.equal(typeof mod._web_tick_rtc, "function");
  const savePtr = mod._malloc(0x200000);
  mod._web_save_ram(savePtr);
  const flash = new Uint8Array(mod.HEAPU8.buffer, savePtr, 0x200000);
  assert.deepEqual(flash.slice(0x8000, 0x8010), biosBytes.slice(0, 0x10));
  const changed = flash.slice();
  changed[0x12345] ^= 0xff;
  mod.HEAPU8.set(changed, savePtr);
  assert.equal(mod._web_load_save_ram(savePtr, 0x200000), 1);
  mod.HEAPU8.fill(0, savePtr, savePtr + 0x200000);
  mod._web_save_ram(savePtr);
  assert.equal(mod.HEAPU8[savePtr + 0x12345], changed[0x12345]);
  mod._free(savePtr);
});

test("EEBBK wasm initializes with complete A4988 ROMs and reports clean LCD frames", async () => {
  const mod = await createModule();
  const heap = mod.HEAPU8.buffer;
  assert.equal(heap.byteLength, 32 * 1024 * 1024);
  const biosPtr = mod._web_get_firmware_buffer();
  mod.HEAPU8.set(biosBytes, biosPtr);
  assert.equal(mod._web_init(biosPtr, biosBytes.byteLength), 0);
  const flash = mod._malloc(mod._web_save_ram_size());
  mod._web_save_ram(flash);
  assert.deepEqual(mod.HEAPU8.subarray(flash, flash + 0x8000), biosBytes.subarray(0x1f8000, 0x200000));
  assert.deepEqual(mod.HEAPU8.subarray(flash + 0x8000, flash + 0x200000), biosBytes.subarray(0, 0x1f8000));
  mod._free(flash);

  const rom = new Uint8Array(fs.readFileSync("eebbk/roms/伏魔记怀旧终曲v1.0(原版精修).gam"));
  const romPtr = mod._malloc(rom.byteLength);
  mod.HEAPU8.set(rom, romPtr);
  assert.equal(mod._web_load_game(romPtr, rom.byteLength), 1);
  mod._free(romPtr);
  assert.equal(mod.HEAPU8.buffer, heap, "整机启动、Flash 备份和加载游戏无需扩容");

  let dirtyFrames = 0;
  let cleanFrames = 0;
  for (let i = 0; i < 600; i += 1) {
    if (mod._web_run_frame()) dirtyFrames += 1;
    else cleanFrames += 1;
  }
  assert.ok(dirtyFrames > 0, "启动过程中应产生 LCD 更新");
  assert.ok(cleanFrames > 0, "静止画面应被脏帧检测跳过");

  const framePtr = mod._web_get_framebuffer_rgba();
  const frame = new Uint8Array(mod.HEAPU8.buffer, framePtr, 159 * 96 * 4);
  assert.equal(frame.length, 159 * 96 * 4);
  assert.equal(frame[3], 255);
});

async function replayGameOpening(id, checkFrame) {
  const mod = await createDictionary();
  const rom = fs.readFileSync(`eebbk/roms/${id}.gam`);
  assert.equal(withWasmBytes(mod, rom, mod._web_load_game), 1);
  const fb = Buffer.from(mod.HEAPU8.buffer, mod._web_get_framebuffer_rgba(), 159 * 96 * 4);
  const previous = Buffer.alloc(fb.length);
  let changes = 0;
  for (let frame = 1; frame <= 1500; frame++) {
    if (frame === 601 || frame === 721) mod._web_keydown(0x2f); // 跳过片头、开始游戏
    if (frame % 60 === 0) mod._web_tick_rtc(1);
    const dirty = mod._web_run_frame();
    if (frame < 750) continue;
    if (frame > 750) {
      const changed = !fb.equals(previous);
      assert.equal(!!dirty, changed, `第 ${frame} 帧的刷新标志`);
      if (changed) changes++;
    }
    checkFrame(fb, frame);
    fb.copy(previous);
  }
  return changes;
}

function countBlackPixels(rgba) {
  let ink = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] === 0) ink++;
  }
  return ink;
}

test("碰碰车行驶时不显示清屏或只画了一半的画面", async () => {
  const changes = await replayGameOpening("碰碰车", (fb, frame) => {
    // 完整的赛道和车辆至少有 500 个黑点，清屏到重绘之间有时只剩个位数。
    assert.ok(countBlackPixels(fb) >= 500, `第 ${frame} 帧赛道缺失`);
  });
  assert.ok(changes > 80, "车辆应持续移动");
});

test("伏魔记 1.3 开场文字滚动时标题固定，底部留白", async () => {
  const band = 16 * 159 * 4;
  let title;
  const changes = await replayGameOpening("伏魔记-1.3", (fb, frame) => {
    const top = fb.subarray(0, band);
    if (!title) {
      title = Buffer.from(top);
      assert.equal(countBlackPixels(title), 963);
    }
    assert.ok(top.equals(title), `第 ${frame} 帧滚动文字覆盖标题`);
    assert.equal(countBlackPixels(fb.subarray(-band)), 0, `第 ${frame} 帧底部漏出文字`);
  });
  assert.ok(changes > 40, "正文应持续滚动");
});

test("词典连按时只有可见像素变化才提交画面", async () => {
  const mod = await createDictionary();
  bootDictionaries(mod);
  stepDictionaries(120, mod);
  const fb = Buffer.from(mod.HEAPU8.buffer, mod._web_get_framebuffer_rgba(), 159 * 96 * 4);
  const previous = Buffer.from(fb);
  const keys = [0x2f, 0x38, 0x35, 0x36, 0x37, 0x2f];
  let draws = 0;
  for (let i = 0; i < 240; i++) {
    if (i % 8 === 0) mod._web_keydown(keys[(i / 8) % keys.length]);
    const changed = mod._web_run_frame();
    assert.equal(!!changed, !fb.equals(previous), `第 ${i} 帧`);
    draws += changed;
    fb.copy(previous);
  }
  assert.ok(draws > 0 && draws < 240);
});

test("LCD 行首回绕、末列裁剪和残影收敛均保留原始像素位置", async () => {
  const mod = await createDictionary();
  const size = mod._web_save_size();
  const ptr = mod._malloc(size);
  mod._web_save(ptr);
  const ram = mod.HEAPU8.subarray(ptr, ptr + size);
  ram[0x200] = 0x48; // 硬件休眠，避免固件在测试中改写屏幕。
  ram[0x202b] = 30;
  ram.fill(0, 0x400, 0x1001);
  ram[0xff3] = 0x80;  // 第 65 行开头来自最后一个 RAM 行。
  ram[0x1000] = 0x80; // 固件会将此字节同步至 0x400。
  ram[0x412] = 0x03;  // 最右侧两位只有一个可见。
  ram[0x413] = 0x01;  // 下一行最左 8 像素。
  ram[0x400 + 65 * 32] = ram[0x400 + 66 * 32] = ram[0x400 + 95 * 32] = 0x40;
  assert.equal(mod._web_load(ptr, size), 1);
  mod._free(ptr);
  const fb = new Uint32Array(mod.HEAPU8.buffer, mod._web_get_framebuffer_rgba(), 159 * 96);
  assert.equal(mod._web_run_frame(), 1);
  const ink = new Set([9, 64 * 159 + 7, 65 * 159, 65 * 159 + 8, 65 * 159 + 158, 66 * 159 + 9, 95 * 159 + 9]);
  for (let i = 0; i < fb.length; i++) assert.equal(fb[i] === 0xff000000, ink.has(i));
  assert.equal(mod._web_run_frame(), 0);
  const direct = fb.slice();
  mod._web_set_lcd_ghosting(4);
  assert.equal(mod._web_run_frame(), 1);
  const first = fb[9];
  assert.equal(mod._web_run_frame(), 1);
  assert.ok(first > fb[9] && fb[9] > direct[9]);
  assert.equal(mod._web_run_frame(), 1);
  assert.deepEqual(fb, direct);
  assert.equal(mod._web_run_frame(), 0);
  mod._web_set_lcd_bg(240, 240, 240);
  assert.equal(mod._web_run_frame(), 1);
  assert.notEqual(fb[0], direct[0]);
  mod._web_set_lcd_ghosting(0);
  assert.equal(mod._web_run_frame(), 1);
  assert.equal(mod._web_run_frame(), 0);
  const recolored = fb.slice();
  mod._web_set_lcd_ghosting(255);
  stepDictionaries(254, mod);
  assert.deepEqual(fb, recolored, "最大残影强度也能收敛，不会在第 128 步溢出");
  assert.equal(mod._web_run_frame(), 0);
});

test("EEBBK wasm delivers rapid keys in order instead of overwriting the pending key", async () => {
  const mod = await createModule();
  const biosPtr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, biosPtr);
  assert.equal(mod._web_init(biosPtr, biosBytes.byteLength), 0);
  mod._free(biosPtr);

  const rom = new Uint8Array(fs.readFileSync("eebbk/roms/伏魔记怀旧终曲v1.0(原版精修).gam"));
  const romPtr = mod._malloc(rom.byteLength);
  mod.HEAPU8.set(rom, romPtr);
  assert.equal(mod._web_load_game(romPtr, rom.byteLength), 1);
  mod._free(romPtr);
  for (let i = 0; i < 600; i += 1) mod._web_run_frame();

  const statePtr = mod._malloc(mod._web_save_size());
  const delivered = [];
  mod._web_keydown(0x2a);
  mod._web_keydown(0x2d);
  for (let i = 0; i < 30 && delivered.length < 2; i += 1) {
    mod._web_run_frame();
    mod._web_save(statePtr);
    const key = mod.HEAPU8[statePtr + 0x2008 + 0x0f];
    if (key && delivered[delivered.length - 1] !== key) delivered.push(key);
  }
  mod._free(statePtr);

  assert.deepEqual(delivered, [0x2a, 0x2d], "查找必须先于删除交给游戏固件");
});

test("EEBBK wasm rejects malformed ROMs without replacing the running game", async () => {
  const mod = await createModule();
  const biosPtr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, biosPtr);
  assert.equal(mod._web_init(biosPtr, biosBytes.byteLength), 0);
  mod._free(biosPtr);

  const tooShort = new Uint8Array([0x47, 0x41, 0x4d, 0x00]);
  const shortPtr = mod._malloc(tooShort.byteLength);
  mod.HEAPU8.set(tooShort, shortPtr);
  assert.equal(mod._web_load_game(shortPtr, tooShort.byteLength), 0);
  mod._free(shortPtr);

  const badHeader = new Uint8Array(0x46);
  const badPtr = mod._malloc(badHeader.byteLength);
  mod.HEAPU8.set(badHeader, badPtr);
  assert.equal(mod._web_load_game(badPtr, badHeader.byteLength), 0);
  mod._free(badPtr);

  const rom = new Uint8Array(fs.readFileSync("eebbk/roms/伏魔记怀旧终曲v1.0(原版精修).gam"));
  const romPtr = mod._malloc(rom.byteLength);
  mod.HEAPU8.set(rom, romPtr);
  assert.equal(mod._web_load_game(romPtr, rom.byteLength), 1);
  mod._free(romPtr);
});

test("EEBBK wasm native save RAM round-trips the 80 KiB libretro layout", async () => {
  const mod = await createModule();
  const biosPtr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, biosPtr);
  assert.equal(mod._web_init(biosPtr, biosBytes.byteLength), 0);
  mod._free(biosPtr);

  const rom = new Uint8Array(fs.readFileSync("eebbk/roms/伏魔记怀旧终曲v1.0(原版精修).gam"));
  const romPtr = mod._malloc(rom.byteLength);
  mod.HEAPU8.set(rom, romPtr);
  assert.equal(mod._web_load_game(romPtr, rom.byteLength), 1);
  mod._free(romPtr);

  const saveSize = mod._web_save_ram_size();
  assert.equal(saveSize, 0x14000);
  assert.equal(mod._web_save_ram_revision(), 0);

  const savePtr = mod._malloc(saveSize);
  mod._web_save_ram(savePtr);
  const original = new Uint8Array(mod.HEAPU8.buffer, savePtr, saveSize).slice();
  const changed = original.slice();
  changed[0] ^= 0xff;
  changed[saveSize - 1] ^= 0xff;
  mod.HEAPU8.set(changed, savePtr);
  assert.equal(mod._web_load_save_ram(savePtr, saveSize - 1), 0, "截断存档必须拒绝");
  assert.equal(mod._web_load_save_ram(savePtr, saveSize), 1);

  mod.HEAPU8.fill(0, savePtr, savePtr + saveSize);
  mod._web_save_ram(savePtr);
  assert.deepEqual(
    new Uint8Array(mod.HEAPU8.buffer, savePtr, saveSize),
    changed,
    "导入后再次导出须逐字节一致"
  );
  assert.equal(mod._web_save_ram_revision(), 0, "恢复存档本身不应触发自动写回");

  const reloadPtr = mod._malloc(rom.byteLength);
  mod.HEAPU8.set(rom, reloadPtr);
  assert.equal(mod._web_load_game(reloadPtr, rom.byteLength), 1);
  mod._free(reloadPtr);
  mod._web_save_ram(savePtr);
  assert.deepEqual(
    new Uint8Array(mod.HEAPU8.buffer, savePtr, saveSize),
    original,
    "热切换 ROM 时不得继承上一个游戏的 Flash 存档"
  );
  mod._free(savePtr);
});

test("EEBBK wasm only restores complete quick snapshots", async () => {
  const mod = await createModule();
  const biosPtr = mod._malloc(biosBytes.byteLength);
  mod.HEAPU8.set(biosBytes, biosPtr);
  assert.equal(mod._web_init(biosPtr, biosBytes.byteLength), 0);
  mod._free(biosPtr);

  const size = mod._web_save_size();
  const ptr = mod._malloc(size + 1);
  mod._web_save(ptr);
  assert.equal(mod._web_load(ptr, size - 1), 0, "截断快照必须拒绝");
  assert.equal(mod._web_load(ptr, size + 1), 0, "超长快照必须拒绝");
  assert.equal(mod._web_load(ptr, size), 1, "完整快照应成功恢复");
  mod._free(ptr);
});

test('终曲 search toggles visible coordinates and delete opens the encounter dialog', async () => {
  const mod = await createModule();
  function load(bytes, fn) {
    const ptr = mod._malloc(bytes.length);
    mod.HEAPU8.set(bytes, ptr);
    const result = fn(ptr, bytes.length);
    mod._free(ptr);
    return result;
  }
  assert.equal(load(biosBytes, mod._web_init), 0);
  const rom = fs.readFileSync('eebbk/roms/伏魔记怀旧终曲v1.0(原版精修).gam');
  assert.equal(load(rom, mod._web_load_game), 1);
  const G = globalThis.BBK4988Glue;
  const fingerprint = G.romStorageId(rom);
  const frames = count => { for (let i = 0; i < count; i++) mod._web_run_frame(); };
  function key(code) {
    for (const native of G.gameKeySequence(code, fingerprint)) mod._web_keydown(native);
    frames(120);
  }
  const enters = count => { for (let i = 0; i < count; i++) key(0x2f); };
  function pixels() {
    const ptr = mod._web_get_framebuffer_rgba();
    return Uint8Array.from({ length: 159 * 96 }, (_, i) => mod.HEAPU8[ptr + i * 4] === 0 ? 1 : 0);
  }
  function dialogHash() {
    return createHash('sha256').update(pixels().slice(159 * 64)).digest('hex');
  }
  const coordinateBox = () => pixels().slice(0, 159 * 12);

  // Replay a new game, choosing “需要” for both encounter and coordinate switches.
  // This exercises the real game/firmware rather than merely checking its key mailbox.
  frames(600);
  enters(2);
  frames(6000);
  enters(11);
  key(0x38);
  enters(5);
  key(0x38);
  enters(16);
  frames(600);
  enters(10);
  const hidden = coordinateBox();
  const initialState = mod._malloc(mod._web_save_size());
  mod._web_save(initialState);

  key(0x2a);
  // Visually verified LCD text: “请选择是否开启地图坐标。”
  assert.equal(dialogHash(), '7e4102f79ec3dca81b119e6a9a7597f7a714d049f53b753509a67b43c77d2db3');
  key(0x2f);
  key(0x38);
  enters(2);
  assert.notDeepEqual(coordinateBox(), hidden, '地图左上角应显示坐标');
  key(0x2a);
  // Visually verified LCD text: “请选择是否关闭地图坐标。”
  assert.equal(dialogHash(), 'aace8f295caa4620f4bc8521b21b2f782cfccc606ffdbe3da4c8c566ad6f6c98');
  key(0x2f);
  key(0x38);
  enters(2);
  // The ROM leaves the old coordinate pixels until the map next redraws. Reopening
  // the dialog verifies that its setting really switched back off.
  key(0x2a);
  assert.equal(dialogHash(), '7e4102f79ec3dca81b119e6a9a7597f7a714d049f53b753509a67b43c77d2db3');
  key(0x2f);
  key(0x2f);

  key(0x2d);
  // Visually verified LCD text: “请选择是否关闭随机遇敌。”
  assert.equal(dialogHash(), 'b4c47b862dde15d6eb57c865c60c727bc42629341857aaca60238106163f8e9c',
    '删除键应直接弹出遇敌菜单，不应留下等待下一方向键的 Shift');

  // Independently verify the standalone Shift button from the same map state.
  assert.equal(mod._web_load(initialState, mod._web_save_size()), 1);
  mod._free(initialState);
  key(0x28);
  key(0x38);
  assert.equal(dialogHash(), '7e4102f79ec3dca81b119e6a9a7597f7a714d049f53b753509a67b43c77d2db3');
});

// 在页面脚本的启动点接入真实 WASM。DOM、帧调度和 localStorage 仅在沙箱内模拟。
const flushPage = () => new Promise(resolve => setImmediate(resolve));
const fmj = '伏魔记-1.3';
async function gamePage({ home = false, storage = new Map(), indexedDB } = {}) {
  const mod = await createDictionary();
  const elements = new Map();
  const noop = () => {};
  function element() {
    return {
      hidden: true, dataset: {}, click: noop, remove: noop, focus: noop, appendChild: noop, setAttribute: noop,
      classList: { add: noop, remove: noop, toggle: noop }, getContext: noop,
      querySelector: element, querySelectorAll: () => [],
      addEventListener(name, fn) { this['on' + name] = fn; },
    };
  }
  const byId = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  // 以已提交到画布的像素摘要代替 PNG 编码，保持暂停期间画布与核心相互独立。
  const screen = byId('screen');
  screen.getContext = () => ({
    putImageData(image) {
      const digest = createHash('sha256').update(image.data).digest('base64');
      screen.toDataURL = () => 'data:image/png;base64,' + digest;
    },
  });
  const context = {
    // 固定网页的启动秒数，避免两次 RESET 跨过一秒时影响整机快照比较。
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [1700000017000])); }
    },
    mod, Uint8Array, btoa, atob, indexedDB, TextDecoder, console: { log: noop, warn: noop }, addEventListener: noop,
    BBK4988Skin: { mount: () => ({ layer: element(), show: noop }) },
    ImageData: class { constructor(data) { this.data = data; } },
    document: { ...element(), hidden: false, getElementById: byId, body: element(), documentElement: element(),
      createElement: element, createDocumentFragment: element },
    localStorage: { getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    fetch: async url => ({ ok: true, arrayBuffer: () => fs.readFileSync('eebbk/' + decodeURIComponent(url)) }),
    frames: 0, requestAnimationFrame: () => ++context.frames, cancelAnimationFrame: noop, confirm: () => true,
  };
  const source = fs.readFileSync('eebbk/glue.js', 'utf8');
  vm.runInNewContext(source.slice(0, source.indexOf('  /* ---------- Bootstrap')) + `
    Module = global.mod;
    modulePromise = Promise.resolve(Module);
    picker.games = ['伏魔记-1.3', '扫雷', '搬运工'].map(id => ({ id, name: id }));
    global.ui = {
      select(id) { openPicker(); picker.selectedId = id; useSelectedGame(); },
      bootHome() { return loadHomeSystem(picker.request = {}); },
      importDictionaryFile, persistNativeSave, scheduleNativeSaveIfDirty,
      closePicker, toggleDevicePower, handleAutoSave, captureState, resetCurrentGame, openLocalGame, resetDevice,
      openSaveManager, closeSaveManager, saveToSlot, loadFromSlot, exportSlot, render,
      importBackup(payload, slot = 0) { chooseImport(slot); importSaveFile({ text: async () => JSON.stringify(payload) }); },
      get running() { return running; }, get asleep() { return deviceAsleep; },
      get rom() { return currentRom.id; }, get nativeId() { return nativeSaveRomId; },
      get fingerprint() { return currentRomFingerprint; },
      set nativeReader(read) { readNativeSave = read; },
    };
  })(globalThis);`, context);
  const ui = context.ui;
  if (home) return { ui, mod, context, storage, byId };
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.rom, fmj);
  stepDictionaries(150, mod);
  return { ui, mod, context, storage, byId };
}

function assertManualFmjLoad(actual, stored, expectedSeed) {
  const bytes = Buffer.from(stored, 'base64');
  bytes.writeUInt32LE(expectedSeed, 0x192a);
  assert.deepEqual(Buffer.from(actual, 'base64'), bytes);
}

test('网页启动使用系统秒数，同槽反复手动读取只替换随机状态，不修改原档和自动续玩', async () => {
  const { ui, context, storage, mod } = await gamePage();
  const G = globalThis.BBK4988Glue;
  const initial = ui.captureState().b64;
  const bytes = G.base64ToBytes(initial);
  assert.equal(bytes[0x234], new context.Date().getSeconds());
  assert.equal(G.fmjRandomState(bytes, ui.fingerprint), bytes[0x234]);
  ui.saveToSlot(0);
  const key = G.slotKey(fmj, 0);
  const stored = storage.get(key);
  for (const seed of [1, 0xfedcba98]) {
    context.Math = Object.assign(Object.create(Math), { random: () => seed / 2 ** 32 });
    stepDictionaries(10, mod);
    ui.loadFromSlot(0);
    assertManualFmjLoad(ui.captureState().b64, initial, seed);
    assert.equal(storage.get(key), stored);
  }
  const resume = ui.captureState().b64;
  ui.select('扫雷');
  await flushPage();
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.captureState().b64, resume);
});

test('钓鱼的常数种子在首次取数前换为启动时间，碰碰车手动读档延迟到固件取数', async () => {
  const { ui, context, mod } = await gamePage({ home: true });
  const state = () => Buffer.from(ui.captureState().b64, 'base64');
  const next = seed => (Math.imul(seed, 1103515245) + 12345) >>> 0;
  async function open(id) {
    const bytes = new Uint8Array(fs.readFileSync('eebbk/roms/' + id + '.gam'));
    await ui.openLocalGame({ name: id + '.gam', arrayBuffer: async () => bytes.buffer }, false);
  }
  await open('钓鱼');
  stepDictionaries(10, mod);
  assert.equal(state().readUInt32LE(0x1800), next(new context.Date().getTime()));
  await open('碰碰车');
  stepDictionaries(3, mod);
  ui.saveToSlot(0);
  const original = state();
  for (const seed of [1, 0xabcd1234]) {
    context.Math = Object.assign(Object.create(Math), { random: () => seed / 2 ** 32 });
    ui.loadFromSlot(0);
    assert.deepEqual(state(), original);
    stepDictionaries(1, mod);
    assert.equal(state().readUInt32LE(0x1803), next(next(seed)));
  }
});

test('选择器关闭或重选后，过期的 ROM 下载和 Flash 读取都不能再替换当前游戏', async () => {
  const { ui, context, byId } = await gamePage();
  const before = ui.captureState().b64;
  const fetch = context.fetch;
  let finishDownload;
  context.fetch = url => new Promise(done => { finishDownload = () => done(fetch(url)); });
  ui.select('扫雷');
  ui.closePicker();
  finishDownload();
  await flushPage();
  assert.equal(ui.captureState().b64, before);
  assert.equal(ui.nativeId, fmj);
  context.fetch = fetch;
  let finishRead;
  ui.nativeReader = id => id === '扫雷' ? new Promise(done => { finishRead = done; }) : null;
  ui.select('扫雷');
  await flushPage();
  ui.closePicker();
  ui.select('搬运工');
  await flushPage();
  const latest = ui.captureState().b64;
  finishRead(null);
  await flushPage();
  assert.equal(ui.nativeId, '搬运工');
  assert.equal(ui.rom, '搬运工');
  assert.equal(ui.captureState().b64, latest);
  assert.equal(byId('game-picker-error').hidden, true);
});

test('切回时优先恢复同 ROM 的快照，指纹不符时回退检查点，显式重置仍冷启动', async () => {
  const { ui, mod, storage } = await gamePage();
  const G = globalThis.BBK4988Glue;
  const key = G.autosaveKey(fmj);
  const first = ui.captureState().b64;
  const fingerprint = ui.fingerprint;
  ui.select('扫雷');
  await flushPage();
  assert.equal(JSON.parse(storage.get(key)).data, first);
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.captureState().b64, first);
  ui.handleAutoSave();
  assert.equal(JSON.parse(storage.get(key)).data, first);

  stepDictionaries(80, mod);
  ui.select('扫雷');
  await flushPage();
  const checkpoint = G.recoveryCheckpointKey(fmj);
  storage.set(checkpoint, G.snapshotRecord(G.base64ToBytes(first), fingerprint));
  storage.set(key, G.snapshotRecord(G.base64ToBytes(ui.captureState().b64), ui.fingerprint));
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.captureState().b64, first);
  ui.resetCurrentGame();
  await flushPage();
  assert(!storage.has(key) && !storage.has(checkpoint));
  assert.notEqual(ui.captureState().b64, first);
});

test('关机后加载失败保留原电源状态，成功切换后重新调度帧', async () => {
  const { ui, context } = await gamePage();
  ui.toggleDevicePower();
  const before = context.frames;
  const fetch = context.fetch;
  context.fetch = async () => ({ ok: true, arrayBuffer: () => new ArrayBuffer(4) });
  ui.select('扫雷');
  await flushPage();
  assert(ui.asleep && !ui.running);
  assert.equal(ui.rom, fmj);
  ui.closePicker();
  context.fetch = fetch;
  ui.select('扫雷');
  await flushPage();
  assert.equal(ui.rom, '扫雷');
  assert(!ui.asleep && ui.running);
  assert.equal(context.frames, before + 1);
});

test('画面拖入坏 GAM 后显示错误并继续运行原游戏，下次成功载入后清除错误', async () => {
  const { ui, byId } = await gamePage();
  const error = byId('game-drop-error');
  byId('screen-wrapper').ondrop({
    preventDefault() {},
    dataTransfer: { files: [{ name: 'bad.gam', arrayBuffer: async () => new ArrayBuffer(4) }] },
  });
  await flushPage();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /无效|不受支持/);
  assert.equal(ui.rom, fmj);
  assert.ok(ui.running);
  ui.select('扫雷');
  await flushPage();
  assert.equal(ui.rom, '扫雷');
  assert.equal(error.hidden, true);
});

test('拖入空文件和过大文件时无需读取内容，也不打断已在加载的有效游戏', async () => {
  const { ui, byId } = await gamePage();
  const bytes = fs.readFileSync('eebbk/roms/扫雷.gam');
  const valid = ui.openLocalGame({ name: '扫雷.gam', arrayBuffer: async () => bytes }, true);
  for (const size of [0, 0x1e0001]) {
    ui.openLocalGame({ size, name: 'bad.gam', arrayBuffer() { assert.fail('不应读取文件'); } }, false);
    assert.match(byId('game-drop-error').textContent, /文件为空或超出词典容量/);
  }
  await valid;
  assert.equal(ui.rom, globalThis.BBK4988Glue.romStorageId(bytes));
  assert.equal(byId('game-picker-busy').hidden, true);
  assert.equal(byId('game-drop-error').hidden, true);
});

test('本地 GAM 可通过拟真 RESET 和底栏原地重启，保留手动存档且不启用自动续玩', async () => {
  const { ui, mod, storage, byId, context } = await gamePage();
  const G = globalThis.BBK4988Glue;
  const bytes = new Uint8Array(fs.readFileSync('eebbk/roms/扫雷.gam'));
  const id = G.romStorageId(bytes);
  await ui.openLocalGame({ name: '扫雷.gam', arrayBuffer: async () => bytes.buffer }, false);
  const initial = ui.captureState().b64;
  const button = byId('reset-game-btn');
  const prompts = [];
  context.confirm = msg => { prompts.push(msg); return true; };
  context.location = { reload() { assert.fail('重置本地游戏不能刷新页面'); } };
  context.fetch = () => assert.fail('重置本地游戏不能重新下载资源');
  stepDictionaries(150, mod);
  ui.saveToSlot(0);
  const saved = ui.captureState().b64;
  assert.notEqual(saved, initial);
  for (const reset of [ui.resetDevice, button.onclick]) {
    assert.equal(button.disabled, false);
    reset();
    await flushPage();
    assert.match(prompts.at(-1), /重置当前游戏/);
    assert.equal(ui.rom, id);
    assert.equal(ui.nativeId, id);
    assert.equal(ui.captureState().b64, initial);
    assert.equal(JSON.parse(storage.get(G.slotKey(id, 0))).data, saved);
    assert.ok(ui.running);
    stepDictionaries(90, mod);
    ui.handleAutoSave();
    assert.ok(G.resumeSnapshotKeys(id).every(key => !storage.has(key)));
  }
  assert.equal(prompts.length, 2);
});

test('重置时 Flash 读取失败保留原游戏运行状态、离开快照和检查点', async () => {
  const { ui, storage, context, byId } = await gamePage();
  const G = globalThis.BBK4988Glue;
  ui.handleAutoSave();
  const before = ui.captureState().b64;
  storage.set(G.recoveryCheckpointKey(fmj), before);
  const original = new Map(storage);
  const alerts = [];
  context.alert = msg => alerts.push(msg);
  ui.nativeReader = async () => { throw new Error('读取失败'); };
  ui.resetCurrentGame();
  await flushPage();
  assert.match(alerts[0], /读取失败/);
  assert.equal(ui.captureState().b64, before);
  assert.deepEqual(storage, original);
  assert.equal(byId('reset-game-btn').disabled, false);
  assert.ok(ui.running);
});

async function exportedBackup({ ui, context }, slot) {
  let blob;
  context.Blob = Blob;
  context.URL = {
    createObjectURL(value) { blob = value; return 'blob:backup'; },
    revokeObjectURL() {},
  };
  ui.exportSlot(slot);
  return blob && JSON.parse(await blob.text());
}

test('同一目录 ID 换 ROM 再切回，手动槽拒绝加载旧快照，导出仍保留旧指纹', async () => {
  const page = await gamePage();
  const { ui, context, storage, byId } = page;
  const { slotKey } = globalThis.BBK4988Glue;
  const fingerprint = ui.fingerprint;
  const original = ui.captureState().b64;
  ui.saveToSlot(0);
  const backup = await exportedBackup(page, 0);
  ui.importBackup(backup, 1);
  await flushPage();
  ui.select('扫雷');
  await flushPage();
  assert.equal(ui.rom, '扫雷');
  context.fetch = async () => ({ ok: true, arrayBuffer: () => fs.readFileSync('eebbk/roms/伏魔记-1.2.gam') });
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.rom, fmj);
  assert.notEqual(ui.fingerprint, fingerprint);
  const live = ui.captureState().b64;
  assert.notEqual(live, original);
  for (const slot of [0, 1]) {
    const raw = storage.get(slotKey(fmj, slot));
    ui.loadFromSlot(slot);
    assert.match(byId('save-manager-error').textContent, /版本不匹配/);
    assert.equal(ui.captureState().b64, live);
    const exported = await exportedBackup(page, slot);
    assert.equal(exported.romFingerprint, fingerprint);
    assert.equal(exported.data, original);
    assert.equal(exported.slot, slot);
    assert.equal(storage.get(slotKey(fmj, slot)), raw);
  }
});

test('手动槽快照与保存的校验不符时，不能覆盖运行状态或重新导出为正常备份', async () => {
  const page = await gamePage();
  const { ui, mod, storage, byId } = page;
  const G = globalThis.BBK4988Glue;
  const key = G.slotKey(fmj, 0);
  ui.saveToSlot(0);
  const record = JSON.parse(storage.get(key));
  const changed = G.base64ToBytes(record.data);
  changed[50] ^= 1;
  storage.set(key, JSON.stringify({ ...record, data: G.bytesToBase64(changed) }));
  stepDictionaries(60, mod);
  const live = ui.captureState().b64;
  ui.loadFromSlot(0);
  assert.match(byId('save-manager-error').textContent, /损坏/);
  assert.equal(ui.captureState().b64, live);
  assert.equal(await exportedBackup(page, 0), undefined);
  assert.match(byId('save-manager-error').textContent, /校验失败/);
});

test('旧版分键存档可读取与转存，导出和再次导入不会给旧档补上当前 ROM 指纹', async () => {
  const page = await gamePage();
  const { ui, mod, storage, context } = page;
  const G = globalThis.BBK4988Glue;
  const key = G.slotKey(fmj, 0);
  const legacy = ui.captureState().b64;
  const screenshot = 'data:image/png;base64,AQID';
  storage.set(key, legacy);
  storage.set(key + '.ts', '123');
  storage.set(key + '.screenshot', screenshot);
  stepDictionaries(60, mod);
  context.Math = Object.assign(Object.create(Math), { random: () => 0.5 });
  ui.loadFromSlot(0);
  assertManualFmjLoad(ui.captureState().b64, legacy, 0x80000000);
  assert.equal(storage.get(key), legacy);
  const backup = await exportedBackup(page, 0);
  assert.equal(backup.romFingerprint, undefined);
  assert.equal(backup.data, legacy);
  assert.equal(backup.screenshot, screenshot);
  ui.importBackup(backup, 1);
  await flushPage();
  assert.equal((await exportedBackup(page, 1)).romFingerprint, undefined);
  ui.saveToSlot(2);
  assert.equal(JSON.parse(storage.get(G.slotKey(fmj, 2))).screenshot, screenshot);
});

test('读档后暂停期间另存沿用所读截图，旧档无图时不截前一个画面，恢复渲染后使用新图', async () => {
  const { ui, mod, storage, byId, context } = await gamePage();
  const G = globalThis.BBK4988Glue;
  const data = slot => JSON.parse(storage.get(G.slotKey(fmj, slot))).data;
  const preview = slot => JSON.parse(storage.get(G.slotKey(fmj, slot))).screenshot;
  ui.render();
  ui.openSaveManager();
  ui.saveToSlot(0);
  ui.closeSaveManager();
  stepDictionaries(150, mod);
  ui.render();
  ui.openSaveManager();
  ui.saveToSlot(1);
  assert.ok(preview(0) && preview(1) && preview(0) !== preview(1));
  context.Math = Object.assign(Object.create(Math), { random: () => 0.25 });
  ui.loadFromSlot(0);
  ui.saveToSlot(2);
  assertManualFmjLoad(data(2), data(0), 0x40000000);
  assert.equal(preview(2), preview(0));
  storage.set(G.slotKey(fmj, 0), data(0)); // 只有 Base64、没有截图的旧槽
  ui.loadFromSlot(0);
  ui.saveToSlot(2);
  assert.equal(preview(2), undefined);
  ui.closeSaveManager();
  stepDictionaries(300, mod);
  ui.render();
  ui.openSaveManager();
  ui.saveToSlot(2);
  assert.equal(preview(2), byId('screen').toDataURL());
  assert.notEqual(preview(2), preview(1));
});

test('导入合法备份覆盖已有槽位前须确认，取消保留全部数据，空槽和无效备份不询问', async () => {
  const { ui, mod, storage, context } = await gamePage();
  const G = globalThis.BBK4988Glue;
  ui.render();
  ui.saveToSlot(1);
  const original = new Map(storage);
  stepDictionaries(150, mod);
  const data = ui.captureState().b64;
  const payload = G.buildSavePayload(fmj, fmj, 0, data, undefined, '', ui.fingerprint);
  const prompts = [];
  context.confirm = msg => { prompts.push(msg); return false; };
  ui.importBackup({ ...payload, romFingerprint: 'other' }, 1);
  await flushPage();
  assert.equal(prompts.length, 0);
  ui.importBackup(payload, 1);
  await flushPage();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /槽 2/);
  assert.deepEqual(storage, original);
  ui.importBackup(payload, 2);
  await flushPage();
  assert.equal(prompts.length, 1);
  assert.equal(JSON.parse(storage.get(G.slotKey(fmj, 2))).data, data);
  context.confirm = () => true;
  ui.importBackup(payload, 1);
  await flushPage();
  const replaced = JSON.parse(storage.get(G.slotKey(fmj, 1)));
  assert.equal(replaced.data, data);
  assert.equal(replaced.screenshot, undefined);
  assert.equal(storage.has(G.slotScreenshotKey(fmj, 1)), false);
});

test('手动保存和备份导入遇到一次读取失败或确认期间槽位变化时都不能覆盖', async () => {
  const { ui, context, mod, storage, byId } = await gamePage();
  const G = globalThis.BBK4988Glue;
  const key = G.slotKey(fmj, 0);
  ui.saveToSlot(0);
  stepDictionaries(40, mod);
  const replacement = ui.captureState().b64;
  const payload = G.buildSavePayload(fmj, fmj, 0, replacement, undefined, '', ui.fingerprint);
  const get = context.localStorage.getItem;
  for (const save of [() => ui.saveToSlot(0), () => ui.importBackup(payload)]) {
    const original = new Map(storage);
    context.localStorage.getItem = k => {
      if (k !== key) return get(k);
      context.localStorage.getItem = get;
      throw new Error('temporary failure');
    };
    save();
    await flushPage();
    assert.match(byId('save-manager-error').textContent, /无法读取原存档/);
    assert.deepEqual(storage, original);
    stepDictionaries(40, mod);
    const latest = ui.captureState().b64;
    context.confirm = () => { storage.set(key, latest); return true; };
    save();
    await flushPage();
    assert.match(byId('save-manager-error').textContent, /存档槽已更新/);
    assert.equal(storage.get(key), latest);
  }
});

test('导入前校验真实快照、版本和内容，拒绝时不替换槽位、时间戳或截图，也不试读到核心', async () => {
  const { ui, mod, storage, byId } = await gamePage();
  const G = globalThis.BBK4988Glue;
  const key = G.slotKey(fmj, 0);
  const data = ui.captureState().b64;
  const payload = G.buildSavePayload(fmj, fmj, 0, data, undefined, '', ui.fingerprint);
  stepDictionaries(60, mod);
  const live = ui.captureState().b64;
  storage.set(key, live);
  storage.set(key + '.ts', '123');
  storage.set(key + '.screenshot', 'data:image/png;base64,AQID');
  const original = new Map(storage);
  const changed = G.base64ToBytes(data);
  changed[50] ^= 1;
  const legacy = { ...payload };
  delete legacy.checksum;
  delete legacy.romFingerprint;
  const invalidBank = G.base64ToBytes(data);
  invalidBank[0x8008] = 16;
  for (const bad of [
    { ...legacy, data: data.slice(0, -4) },
    { ...legacy, data: G.bytesToBase64(invalidBank) },
    { ...legacy, data: G.bytesToBase64(new Uint8Array(mod._web_save_size())) },
    { ...payload, data: G.bytesToBase64(changed) },
    { ...payload, romFingerprint: 'other' },
  ]) {
    ui.importBackup(bad);
    await flushPage();
    assert.equal(byId('save-manager-error').hidden, false);
    assert.deepEqual(storage, original);
    assert.equal(ui.captureState().b64, live);
  }
  for (const valid of [legacy, payload]) {
    ui.importBackup(valid);
    await flushPage();
    assert.equal(byId('save-manager-error').hidden, true);
    const record = JSON.parse(storage.get(key));
    assert.equal(record.data, data);
    assert.equal(record.romFingerprint, valid.romFingerprint);
    assert.equal(record.checksum, payload.checksum);
    assert.equal(ui.captureState().b64, live);
  }
});

// 两个独立 WASM 页面访问同一组浏览器存储。get 和 put 处在同一事务时，
// 第二个页面必须看到第一个页面已提交的 Flash，不能用页面启动时的副本代替。
function dictionaryStorage() {
  const shared = { home: true, storage: new Map(), writes: 0 };
  const db = {
    transaction(store, mode) {
      assert.equal(store, 'native-save-ram');
      const tx = { objectStore: () => ({
        get(id) {
          assert.equal(id, '__home__');
          const req = {};
          queueMicrotask(() => {
            if (shared.failRead || (mode === 'readwrite' && shared.failWrite)) {
              shared.failRead = false;
              req.error = new Error('read failed');
              req.onerror?.();
              tx.onabort?.();
              return;
            }
            req.result = shared.record;
            req.onsuccess?.();
            tx.oncomplete();
          });
          return req;
        },
        put(record) {
          assert.equal(mode, 'readwrite');
          shared.writes++;
          shared.record = record;
        },
      }) };
      return tx;
    },
  };
  shared.indexedDB = { open() {
    const req = { result: db };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
  return shared;
}

function sampleBook(name) {
  const content = Buffer.from('Test book ' + name);
  return { name: name + '.txt', size: content.length, arrayBuffer: async () => content };
}

test('已打开的旧词典页不能覆盖其他页面新传入的图书，刷新后能接着传入', async () => {
  const shared = dictionaryStorage();
  const a = await gamePage(shared), b = await gamePage(shared);
  for (const page of [a, b]) assert.equal(await page.ui.bootHome(), true);
  await a.ui.importDictionaryFile(sampleBook('first'));
  const original = shared.record;
  assert.ok(Buffer.from(original.data).includes('Test book first'));
  await b.ui.importDictionaryFile(sampleBook('second'));
  assert.match(b.byId('dictionary-file-status').textContent, /其他页面.*刷新/);
  assert.ok(b.byId('dictionary-import').disabled);
  b.ui.handleAutoSave();
  b.ui.scheduleNativeSaveIfDirty();
  await flushPage();
  assert.equal(shared.writes, 1);
  assert.equal(shared.record, original);
  assert.equal(shared.storage.has('sav/native-__home__'), false, '冲突镜像不能在下一次启动时复活');
  const reopened = await gamePage(shared);
  assert.equal(await reopened.ui.bootHome(), true);
  await reopened.ui.importDictionaryFile(sampleBook('second'));
  for (const name of ['first', 'second']) assert.ok(Buffer.from(shared.record.data).includes('Test book ' + name));
});

test('词典读事务中止不启动空白 Flash，也不写回，重试读回原书', async () => {
  const shared = dictionaryStorage();
  const original = await gamePage(shared);
  await original.ui.bootHome();
  await original.ui.importDictionaryFile(sampleBook('saved'));
  shared.failRead = true;
  const tab = await gamePage(shared);
  assert.equal(await tab.ui.bootHome(), false);
  assert.match(tab.byId('game-drop-error').textContent, /读取.*失败.*重试/);
  assert.equal(tab.ui.running, false);
  tab.ui.handleAutoSave();
  tab.ui.scheduleNativeSaveIfDirty();
  await flushPage();
  assert.equal(shared.writes, 1);
  assert.equal(await tab.ui.bootHome(), true);
  assert.equal(tab.byId('game-drop-error').hidden, true);
  await tab.ui.importDictionaryFile(sampleBook('saved'));
  assert.match(tab.byId('dictionary-file-status').textContent, /已在词典中/);
  assert.equal(shared.writes, 1);
});

test('只有同步镜像时，也拒绝旧标签页覆盖其他页面的更新', async () => {
  const shared = { home: true, storage: new Map() };
  const first = await gamePage(shared), stale = await gamePage(shared);
  await first.ui.bootHome();
  await stale.ui.bootHome();
  await first.ui.importDictionaryFile(sampleBook('first'));
  const mirror = shared.storage.get('sav/native-__home__');
  assert.ok(mirror);
  await stale.ui.importDictionaryFile(sampleBook('second'));
  assert.match(stale.byId('dictionary-file-status').textContent, /其他页面/);
  assert.equal(shared.storage.get('sav/native-__home__'), mirror);
  shared.storage.delete('sav/native-__home__'); // 其他页面恢复出厂
  await first.ui.importDictionaryFile(sampleBook('third'));
  assert.match(first.byId('dictionary-file-status').textContent, /其他页面/);
  assert.ok(!shared.storage.has('sav/native-__home__'));
});

test('从待写入的镜像启动后原页才完成提交，接续的新镜像仍能在下次刷新时恢复', async () => {
  const shared = dictionaryStorage();
  const first = await gamePage(shared);
  await first.ui.bootHome();
  await first.ui.importDictionaryFile(sampleBook('first'));
  const committed = shared.record;
  const key = 'sav/native-__home__';
  shared.record = undefined;
  shared.storage.set(key, JSON.stringify({
    ...committed, version: 1, base: '', data: Buffer.from(committed.data).toString('base64'),
  }));
  const second = await gamePage(shared);
  assert.equal(await second.ui.bootHome(), true);
  shared.record = committed;
  shared.storage.delete(key);
  shared.failWrite = true;
  await second.ui.importDictionaryFile(sampleBook('second'));
  assert.ok(shared.storage.has(key));
  const reopened = await gamePage(shared);
  assert.equal(await reopened.ui.bootHome(), true);
  for (const book of ['first', 'second']) {
    await reopened.ui.importDictionaryFile(sampleBook(book));
    assert.match(reopened.byId('dictionary-file-status').textContent, /已在词典中/);
  }
});

test('陈旧页面在提交前退出留下的较新时间戳不能顶替已提交资料，异常长度不能作为空档启动', async () => {
  const shared = dictionaryStorage();
  const first = await gamePage(shared);
  await first.ui.bootHome();
  await first.ui.importDictionaryFile(sampleBook('winner'));
  const record = shared.record;
  const key = 'sav/native-__home__';
  shared.storage.set(key, JSON.stringify({
    version: 1, token: 'old:1', writer: 'old', base: '', sequence: 1, updatedAt: record.updatedAt + 1,
    data: Buffer.alloc(0x200000).toString('base64'),
  }));
  const reloaded = await gamePage(shared);
  assert.equal(await reloaded.ui.bootHome(), true);
  await reloaded.ui.importDictionaryFile(sampleBook('winner'));
  assert.match(reloaded.byId('dictionary-file-status').textContent, /已在词典中/);
  shared.storage.delete(key);
  shared.record = { ...record, data: record.data.slice(0, -1) };
  const damaged = await gamePage(shared);
  assert.equal(await damaged.ui.bootHome(), false);
  assert.equal(damaged.ui.running, false);
  assert.equal(shared.writes, 1);
});

test('离开快照连续写失败时保留旧档和正在运行的游戏，重试切回完整恢复', async () => {
  const { ui, context, mod, storage, byId } = await gamePage();
  const key = globalThis.BBK4988Glue.autosaveKey(fmj);
  ui.handleAutoSave();
  const old = storage.get(key);
  stepDictionaries(300, mod);
  const latest = ui.captureState().b64;
  assert.notEqual(JSON.parse(old).data, latest);
  const write = context.localStorage.setItem;
  context.localStorage.setItem = (k, v) => {
    if (k === key) throw new Error('quota');
    write(k, v);
  };
  for (let i = 0; i < 2; i++) {
    ui.select('扫雷');
    await flushPage();
    assert.equal(ui.rom, fmj);
    assert.equal(ui.nativeId, fmj);
    assert.equal(storage.get('currentRomId'), fmj);
    assert.equal(ui.captureState().b64, latest);
    assert.equal(storage.get(key), old);
    assert.match(byId('game-picker-error').textContent, /即时进度.*重试/);
    assert.equal(byId('game-picker-use').disabled, false);
  }
  context.localStorage.setItem = write;
  ui.select('扫雷');
  await flushPage();
  assert.equal(ui.rom, '扫雷');
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.captureState().b64, latest);
});

test('只改 RAM 时新标签保有快照写入权，两种关页顺序和重新载入结果一致', async () => {
  for (const oldFirst of [true, false]) {
    const storage = new Map();
    const a = await gamePage({ storage });
    const b = await gamePage({ storage });
    stepDictionaries(300, b.mod);
    const latest = b.ui.captureState().b64;
    assert.notEqual(latest, a.ui.captureState().b64);
    assert.equal(a.mod._web_save_ram_revision(), b.mod._web_save_ram_revision());
    for (const page of (oldFirst ? [a, b] : [b, a])) page.ui.handleAutoSave();
    const key = globalThis.BBK4988Glue.autosaveKey(fmj);
    assert.equal(JSON.parse(storage.get(key)).data, latest);
    assert.match(a.byId('game-drop-error').textContent, /其他页面/);
    a.ui.select('扫雷');
    await flushPage();
    assert.equal(a.ui.rom, fmj);
    assert.match(a.byId('game-picker-error').textContent, /其他页面/);
    const next = await gamePage({ home: true, storage });
    next.ui.select(fmj);
    await flushPage();
    assert.equal(next.ui.captureState().b64, latest);
  }
});

test('IndexedDB 转存失败保留同步副本，提交后可恢复即时进度和双检查点，显式重置不复活旧档', async () => {
  const records = new Map();
  let abortWrite = true;
  const indexedDB = { open() {
    const open = { result: { transaction(name, mode) {
      assert.equal(name, 'native-save-ram');
      let next;
      const tx = { objectStore: () => ({
        get(key) {
          const req = {};
          queueMicrotask(() => {
            req.result = records.get(key);
            req.onsuccess?.();
            if (abortWrite && next) { tx.onabort(); return; }
            if (next) records.set(key, next);
            tx.oncomplete();
          });
          return req;
        },
        put(row) {
          assert.equal(mode, 'readwrite');
          next = structuredClone(row);
        },
      }) };
      return tx;
    } } };
    queueMicrotask(() => open.onsuccess());
    return open;
  } };
  const { ui, storage, mod } = await gamePage({ indexedDB });
  const G = globalThis.BBK4988Glue;
  const backup = ui.captureState().b64;
  stepDictionaries(50, mod);
  const checkpoint = ui.captureState().b64;
  stepDictionaries(50, mod);
  const resume = ui.captureState().b64;
  storage.set(G.recoveryCheckpointKey(fmj), checkpoint);
  storage.set(G.recoveryCheckpointBackupKey(fmj), backup);
  ui.select('扫雷');
  await flushPage();
  assert.equal(ui.rom, '扫雷');
  assert.equal(JSON.parse(storage.get(G.autosaveKey(fmj))).data, resume);
  assert.equal(records.size, 0);
  abortWrite = false;
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.captureState().b64, resume);
  ui.select('扫雷');
  await flushPage();
  const archived = records.get('quick/' + fmj);
  assert.equal(JSON.parse(archived.resume).data, resume);
  assert.equal(archived.checkpoint, checkpoint);
  assert.equal(archived.checkpointBackup, backup);
  assert.ok(G.resumeSnapshotKeys(fmj).every(key => !storage.has(key)));
  ui.select(fmj);
  await flushPage();
  assert.equal(ui.captureState().b64, resume);
  ui.resetCurrentGame();
  await flushPage();
  const reset = ui.captureState().b64;
  assert.notEqual(reset, resume);
  const fresh = await gamePage({ home: true, storage, indexedDB });
  fresh.ui.select(fmj);
  await flushPage();
  assert.equal(fresh.ui.captureState().b64, reset);
});
