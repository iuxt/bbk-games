/* ---- glue.js — GAM4988 Web Emulator JS Glue ---- */

(function (global) {
  'use strict';

  /* ---------- 纯函数（供 node 单测，不依赖 DOM / wasm） ---------- */

  function bytesToBase64(bytes) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    // 旧浏览器分段编码，避免为 2 MiB Flash 拼接整份二进制字符串。
    // 每段取 3 的倍数，确保只有最后一段可能产生 Base64 填充。
    const CHUNK = 3 * 4096;
    let encoded = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      encoded += global.btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
    }
    return encoded;
  }

  function base64ToBytes(str) {
    if (!str) return new Uint8Array(0);
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(str);
    const binary = global.atob(str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function isValidBase64(value) {
    return typeof value === 'string' && value.length > 0 && value.length % 4 === 0 &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(value);
  }

  // sys_state 结构见 src/web_main.c。导入前离线检查，不在运行实例上试读备份。
  function decodeSnapshot(snapshot, size, romFingerprint) {
    if (!snapshot) return null;
    try {
      // 旧版自动存档/检查点仅含 Base64，沿用原来的分游戏存储键。
      if (typeof snapshot === 'string') {
        snapshot = snapshot.startsWith('{') ? JSON.parse(snapshot) : { data: snapshot };
      }
      if (snapshot.romFingerprint !== undefined && snapshot.romFingerprint !== romFingerprint) return null;
      const legacySize = 0x8000 + 43;
      if (size !== legacySize && size !== legacySize + 28) return null;
      if (!isValidBase64(snapshot.data) || snapshot.data.length > Math.ceil(size / 3) * 4) return null;
      const bytes = base64ToBytes(snapshot.data);
      if (bytes.length !== size && bytes.length !== legacySize) return null;
      if (snapshot.checksum !== undefined && snapshot.checksum !== romStorageId(bytes)) return null;

      // 32 KiB RAM、8 字节 CPU（含对齐）、选页寄存器、16 个 12 位页号、Flash 命令与周期。
      const state = new DataView(bytes.buffer, bytes.byteOffset + 0x8000);
      // 固件开机后的 6502 状态寄存器保留位 FLAG_U 恒为 1。
      if (!state.getUint16(0, true) || !(state.getUint8(6) & 0x20) || state.getUint8(8) > 15) return null;
      for (let i = 0; i < 16; i++) {
        if (state.getUint16(9 + 2 * i, true) > 0xfff) return null;
      }
      if (state.getUint8(41) > 3 || state.getUint8(42) > 5) return null;
      if (bytes.length > legacySize) {
        // 新版尾部保存 5 个硬件计数器、CPU 剩余周期和定时器相位。
        const clock = new DataView(bytes.buffer, bytes.byteOffset + legacySize);
        for (let i = 0; i < 4; i++) if (clock.getUint32(i * 4, true) > 0xff) return null;
        const cycles = clock.getInt32(20, true); // 指令块跨帧时，下帧需扣除超出的周期。
        if (clock.getUint32(16, true) > 0xfff || cycles < -Math.floor(4000000 / 60) || cycles > 400 ||
            clock.getUint32(24, true) >= 400) return null;
      }
      return bytes;
    } catch (err) {
      return null;
    }
  }

  function snapshotRecord(bytes, romFingerprint) {
    return JSON.stringify({ data: bytesToBase64(bytes), romFingerprint, checksum: romStorageId(bytes) });
  }

  function makeDictionaryBook(title, text, gbkIndex) {
    const codes = new Map();
    if (gbkIndex) gbkIndex.forEach(function(code, index) {
      if (code !== null && !codes.has(code)) codes.set(code, index);
    });
    function encode(value, limit, replaceUnsupported, rowBytes = 0) {
      const result = [];
      for (const char of value) {
        const code = char.codePointAt(0);
        let bytes = code < 0x80 ? [code] : null;
        if (!bytes && codes.has(code)) {
          const index = codes.get(code);
          const trail = index % 190;
          bytes = [0x81 + Math.floor(index / 190), trail + (trail < 0x3f ? 0x40 : 0x41)];
        }
        if (!bytes && replaceUnsupported) bytes = [0x3f];
        if (!bytes) throw new Error('词典字库无法显示字符「' + char + '」。');
        // 固件按固定字节数滑动阅读窗口，CR/LF 也计入行宽。行末只余一格时，
        // 留空并从下一行写入完整汉字，避免翻行后从 GBK 尾字节开始解码。
        if (rowBytes && bytes.length === 2 && result.length % rowBytes === rowBytes - 1) {
          result.push(0x20);
        }
        if (result.length + bytes.length > limit) break;
        result.push(...bytes);
      }
      return result;
    }
    const body = encode(text.replace(/\x00/g, ''), Infinity, false, 20);
    if (!body.length) throw new Error('电子图书没有可读内容。');
    // 4988 电子图书的 64 字节文件头内，偏移 6 处是 10 字节的 GBK 标题。
    const file = new Uint8Array(0x40 + body.length + 1);
    file.set([0x54, 0x58, 0x54, 0, 0x10, 0], 0); // TXT, native file version $0010.
    file.set(encode(title.replace(/[\x00-\x1f]/g, '').trim() || 'BOOK', 10, true), 6);
    file.set(body, 0x40);
    return file;
  }

  function romStorageId(bytes, catalogId) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    if (catalogId) return catalogId;
    let hash = 2166136261;
    for (let i = 0; i < bytes.length; i += 1) {
      hash ^= bytes[i];
      hash = Math.imul(hash, 16777619);
    }
    return 'local-' + bytes.length + '-' + (hash >>> 0).toString(16).padStart(8, '0');
  }

  // 按 GAM 内容识别。每对数值是 A4988 固件 $e95c 初始化的 RAM 地址和取值上限。
  // null 表示记录在栈上或临时初始化，等 $e959 真正取数时再使用实参定位。
  const randomStates = new Map();
  function registerRandomStates(records, fingerprints, fixedSeed = false) {
    for (const fingerprint of fingerprints) randomStates.set(fingerprint, { records, fixedSeed });
  }
  // 伏魔记系列及同引擎游戏（47 款）
  registerRandomStates([0x1928, 2000], [
    'local-557056-53596004', 'local-770048-a98c5682', 'local-851968-d819eeb8', 'local-606208-775ecd4b',
    'local-851968-a030fb88', 'local-851968-9ffff397', 'local-966656-f2bee664', 'local-638976-6812b118',
    'local-737280-9a615db5', 'local-851968-dec906a8', 'local-868352-c75d5411', 'local-933888-238bbea0',
    'local-720896-b4a04d99', 'local-671744-38a9fe46', 'local-851968-9659b16c', 'local-737280-19a5824a',
    'local-622592-8cc5fdf3', 'local-999424-7a80cfd6', 'local-720896-912adff8', 'local-704512-a2a7d3b5',
    'local-425984-bd973ddf', 'local-901120-cac7881c', 'local-835584-dbc0e77f', 'local-835584-6a85a6ba',
    'local-917504-1cfc2f29', 'local-458752-0b9260e0', 'local-851968-356cc52a', 'local-737280-0d160b33',
    'local-1064960-a401c0e3', 'local-1261568-f6cb6b27', 'local-1966080-9d4d5706', 'local-688128-4dcad039',
    'local-835584-05182a71', 'local-1409024-c03ee1f1', 'local-851968-b3333c90', 'local-851968-ea943e0e',
    'local-868352-03f37034', 'local-671744-06b029d7', 'local-655360-9839b4e6', 'local-819200-29aa3779',
    'local-802816-25778770', 'local-557056-3d6c1f5a', 'local-770048-6ccfd16c', 'local-622592-b46aa036',
    'local-573440-11970966', 'local-819200-a718d27d', 'local-589824-f2618844'
  ]);
  // 比大小、钓鲨鱼、钓鱼、二十一点、海盗船、接龙、潜艇大战、贪食蛇、幸运花
  registerRandomStates([0x1800, 200], [
    'local-49152-ff8ef0b6', 'local-49152-02aef18b', 'local-49152-3bc11282', 'local-49152-fc9bb20b',
    'local-49152-904b3028', 'local-49152-9c85d77e', 'local-49152-62adb263', 'local-49152-3e822610',
    'local-114688-185e3a07'
  ], true);
  // 公路快车、乒乓球
  registerRandomStates([0x1800, 200], ['local-49152-4ff9e143', 'local-32768-092351ae']);
  // 伏魔记系列及同引擎游戏（38 款）
  registerRandomStates([0x192a, 2000], [
    'local-966656-1a6ab2e1', 'local-966656-c86285a1', 'local-966657-f58cb64f', 'local-819200-a2c9dc70',
    'local-671744-3e0bf4cb', 'local-606208-7ec6ad22', 'local-573440-2dbab934', 'local-851968-8cbb2f04',
    'local-966656-c10bd998', 'local-638976-b8fa582e', 'local-638976-b1ad602b', 'local-638976-d1e0f495',
    'local-933889-aa303b31', 'local-933889-d5464d05', 'local-458752-50accc4e', 'local-770048-33f6832f',
    'local-720896-63866b4b', 'local-737280-3071c5dc', 'local-671744-0d7bda26', 'local-851968-efc47914',
    'local-835585-9ab71850', 'local-1048576-31f833c1', 'local-950272-0552460b', 'local-1064960-1f9ea18c',
    'local-720896-c1ffab3e', 'local-1163264-7ff28edf', 'local-589824-b09b1f8e', 'local-1409025-34b4420e',
    'local-655360-bba9a8c8', 'local-655361-c374d47d', 'local-655361-646a8a41', 'local-851968-fc18d506',
    'local-983040-68769e7e', 'local-868352-e1f5c787', 'local-851969-3767d620', 'local-819200-90e5c0af',
    'local-1327104-6fec92dd', 'local-606208-87d6e6ff'
  ]);
  // 宠物精灵
  registerRandomStates([0x1800, 1000], ['local-491520-86b311fd']);
  // 电子宠物
  registerRandomStates([0x1806, 200], ['local-81920-a6231488']);
  // 对对碰、恶龙传说、二十四点、泡泡侠、泡泡侠 加速版、平面魔方、扫雷、坦克大战、
  // 投篮游戏、碰碰车、体闲麻将。后两款会复用取值上限所在的内存。
  registerRandomStates(null, [
    'local-49152-75ede762', 'local-438779-4311e09b', 'local-49152-2e44d674', 'local-65536-1204e172',
    'local-65536-6093c9d3', 'local-49152-320e4c43', 'local-65536-5123fb08', 'local-65536-898d855a',
    'local-32768-89eae77d', 'local-65536-7fc4be67', 'local-65536-debd08e1'
  ]);
  // Eros方块
  registerRandomStates([0x18e7, 17], ['local-32768-39e66bec']);
  // 飞行特训
  registerRandomStates([0x182e, 2], ['local-49152-88ff1095'], true);
  // 丰收
  registerRandomStates([0x18df, 53], ['local-49152-a466c00c']);
  // 伏魔记-1.0
  registerRandomStates([0x1928, 400], ['local-851968-f1627371']);
  // 跟花
  registerRandomStates([0x1883, 51], ['local-49152-73559e1b']);
  // 拱猪
  registerRandomStates([0x1893, 51], ['local-49152-20d28915']);
  // 豪斯
  registerRandomStates([0x1802, 200], ['local-49152-925e3691']);
  // 阶梯小子
  registerRandomStates([0x1881, 200], ['local-49152-8b464e99'], true);
  // 猫狗大战初始化 7 组，只有 6 组传给取数例程。
  registerRandomStates([0x1877, 3, 0x187d, 40, 0x1889, 2, 0x188f, 29, 0x1895, 21, 0x189b, 1], ['local-49152-36064f2d']);
  // 赛马
  registerRandomStates([0x18a1, 50, 0x18a7, 50], ['local-49152-555e5f9a']);
  // 三国霸业
  registerRandomStates([0x1805, 65000], ['local-622874-c844ef33']);
  // 升级
  registerRandomStates([0x18aa, 53], ['local-49152-8a1b03dd']);
  // 炸弹小子
  registerRandomStates([0x1800, 100], ['local-49152-95bf6249'], true);
  // 智多星
  registerRandomStates([0x1904, 100], ['local-98305-022f8b49']);
  // 猪小弟
  registerRandomStates([0x1d5e, 2], ['local-49152-734de36c']);

  // 只改校验通过后解码得到的副本。返回 true 表示需要由核心延迟换种子。
  function reseedGameSnapshot(bytes, fingerprint, random = Math.random) {
    const records = randomStates.get(fingerprint)?.records;
    if (records === undefined || bytes.length < 0x8000 + 43) return false;
    if (records === null) return true;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // sys_state.bk_tab[1] 必须将 $1000..$1fff 映射到 RAM 的同一页。
    if (view.getUint16(0x8000 + 9 + 2, true) !== 1) return false;
    for (let i = 0; i < records.length; i += 2) {
      const addr = records[i];
      if (view.getUint16(addr + 4, true) !== records[i + 1]) continue;
      view.setUint32(addr, random() * 0x100000000, true);
    }
    return false;
  }

  // 伏魔记 1.3 的随机数状态。快照前 32 KiB 对应 sys.ram，后两字节为取值上限。
  function fmjRandomState(bytes, romFingerprint) {
    if (romFingerprint !== 'local-851968-8cbb2f04' || !bytes || bytes.length < 0x1930) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint16(0x192e, true) !== 2000) return null;
    return view.getUint32(0x192a, true);
  }

  function gameKeySequence(key, romFingerprint) {
    // 伏魔记怀旧终曲 v1.0（原版精修）的提示沿用旧机型键名，但在随站点
    // 提供的 A4988 固件下实际使用 Shift+下（坐标）、Shift+左（遇敌）。
    // 按内容识别，也支持本地导入；不同 ROM / 后续修订版仍使用原始键值。
    if (romFingerprint === 'local-966656-c10bd998') {
      if (key === 0x28) return [0x2d]; // 单独的 Shift，供玩家自行组合方向键。
      if (key === 0x2a) return [0x2d, 0x38];
      if (key === 0x2d) return [0x2d, 0x37];
    }
    return [key];
  }

  function slotKey(storageId, slot) {
    if (!storageId || !Number.isInteger(slot) || slot < 0 || slot > 2) {
      throw new Error('无效的游戏或存档槽位');
    }
    return 'sav/gamesave' + slot + '-' + storageId;
  }

  function slotScreenshotKey(storageId, slot) {
    return slotKey(storageId, slot) + '.screenshot';
  }

  function isValidScreenshotDataUrl(value) {
    return typeof value === 'string' &&
      /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) &&
      value.length <= 256 * 1024;
  }

  function autosaveKey(storageId) {
    if (!storageId) throw new Error('无效的游戏');
    return 'sav/autosave-' + storageId;
  }

  function recoveryCheckpointKey(storageId) {
    return autosaveKey(storageId) + '.checkpoint';
  }

  function recoveryCheckpointBackupKey(storageId) {
    return autosaveKey(storageId) + '.checkpoint.prev';
  }

  function resumeSnapshotKeys(storageId) {
    const autosave = autosaveKey(storageId);
    const checkpoint = recoveryCheckpointKey(storageId);
    return [
      autosave,
      autosave + '.ts',
      checkpoint,
      checkpoint + '.ts',
      recoveryCheckpointBackupKey(storageId)
    ];
  }

  /* 普通重新打开时优先恢复离开页面时的精确快照。浏览器刷新往往是用户在
     游戏死循环后的自救操作，此时不能再读取那份死循环快照，而是回退到按键前的
     检查点。备用检查点比最新检查点更保守：即使用户卡死后又试按了一次键，
     也不会把唯一可用的回退点覆盖掉。 */
  function chooseLaunchSnapshot(opts, accept = Boolean) {
    const resume = (opts && opts.resume) || '';
    const checkpoint = (opts && opts.checkpoint) || '';
    const checkpointBackup = (opts && opts.checkpointBackup) || '';
    const candidates = opts && opts.isReload ? [checkpointBackup, checkpoint] : [resume, checkpoint, checkpointBackup];
    return candidates.find(value => value && accept(value)) || '';
  }

  function nativeSaveKey(storageId) {
    if (!storageId) throw new Error('无效的游戏');
    return 'sav/native-' + storageId;
  }

  function buildSlotRecord(storageId, gameName, slot, base64Data, screenshot, romFingerprint) {
    if (!isValidBase64(base64Data)) {
      throw new Error('存档数据为空或不是合法 base64');
    }
    slotKey(storageId, slot);
    const payload = {
      app: 'bbk-games',
      type: 'eebbk-save-slot',
      version: 1,
      romId: storageId,
      romName: gameName || storageId,
      slot: slot,
      data: base64Data,
      checksum: romStorageId(base64ToBytes(base64Data))
    };
    if (romFingerprint) payload.romFingerprint = romFingerprint;
    if (screenshot) {
      if (!isValidScreenshotDataUrl(screenshot)) throw new Error('存档截图格式无效');
      payload.screenshot = screenshot;
    }
    return payload;
  }

  function buildSavePayload(storageId, gameName, slot, base64Data, exportedAt, screenshot, romFingerprint) {
    const payload = buildSlotRecord(storageId, gameName, slot, base64Data, screenshot, romFingerprint);
    payload.exportedAt = exportedAt || new Date().toISOString();
    return payload;
  }

  function parseSavePayload(source, expectedStorageId) {
    let payload;
    try {
      payload = typeof source === 'string' ? JSON.parse(source) : source;
    } catch (e) {
      return { ok: false, error: '无法读取备份文件。' };
    }
    if (!payload ||
        payload.app !== 'bbk-games' ||
        payload.type !== 'eebbk-save-slot' ||
        payload.version !== 1 ||
        !Number.isInteger(payload.slot) ||
        payload.slot < 0 || payload.slot > 2 ||
        !isValidBase64(payload.data) ||
        typeof payload.romId !== 'string' || !payload.romId) {
      return { ok: false, error: '这不是有效的 EEBBK 存档。' };
    }
    if (payload.screenshot !== undefined && !isValidScreenshotDataUrl(payload.screenshot)) {
      return { ok: false, error: '存档中的截图无效。' };
    }
    if (expectedStorageId && payload.romId !== expectedStorageId) {
      return { ok: false, error: '该存档属于其他游戏，不能导入到当前游戏。' };
    }
    return { ok: true, payload: payload };
  }

  /* ---------- 电子词典（home）作为可启动条目的纯逻辑 ---------- */
  const HOME_ROM_ID = '__home__';
  const DICTIONARY_CLOCK_KEY = 'bbk4988.dictionaryClockOffset';
  const HOME_ROM_NAME = '电子词典系统';
  const HOME_ROM = {
    id: HOME_ROM_ID,
    name: HOME_ROM_NAME,
    py: 'dianzicidianxitong',
    initial: 'dzcdxt',
    isSystem: true
  };

  /* 置顶推荐系列：紧跟「电子词典系统」之后展示，便于快速进入经典 RPG/策略。
     命中即置顶；组间按 PINNED_KEYS 给定顺序，组内保持 catalog 原相对顺序。
     其余游戏仍按 catalog（拼音）序排在最后。 */
  const PINNED_KEYS = ["伏魔", "三国霸业", "魔塔"];

  function pinnedKeyIndex(name) {
    if (!name) return -1;
    for (let i = 0; i < PINNED_KEYS.length; i++) {
      if (name.indexOf(PINNED_KEYS[i]) !== -1) return i;
    }
    return -1;
  }

  function buildPickerGames(catalogGames) {
    const list = Array.isArray(catalogGames) ? catalogGames : [];
    const buckets = PINNED_KEYS.map(function () { return []; });
    const rest = [];
    list.forEach(function (g) {
      const idx = pinnedKeyIndex(g && g.name);
      if (idx >= 0) buckets[idx].push(g);
      else rest.push(g);
    });
    const pinned = [];
    buckets.forEach(function (b) { Array.prototype.push.apply(pinned, b); });
    return [HOME_ROM].concat(pinned, rest);
  }

  /* 启动决策：pending（关机态热切换指令）优先；否则按记住的 currentRomId。
     本地导入 rom（local-*）无法跨 reload 恢复，回落到占位画面。 */
  function decideLaunch(opts) {
    const pendingId = opts && opts.pendingId ? opts.pendingId : '';
    const currentRomId = opts && opts.currentRomId ? opts.currentRomId : '';
    const hasAutosave = !!(opts && opts.hasAutosave);
    if (pendingId) {
      if (pendingId === HOME_ROM_ID) return { action: 'home' };
      return { action: 'rom', id: pendingId, applyAutosave: false };
    }
    if (currentRomId === HOME_ROM_ID) return { action: 'home' };
    if (!currentRomId) return { action: 'placeholder' };
    if (currentRomId.indexOf('local-') === 0) return { action: 'placeholder' };
    return { action: 'rom', id: currentRomId, applyAutosave: hasAutosave };
  }

  /* 在 picker 里选中「电子词典系统」时，按当前设备状态决定如何进入。 */
  function decideHomeLaunch(opts) {
    const exited = !!(opts && opts.exited);
    const started = !!(opts && opts.started);
    if (exited) return 'pending-reload';   // 内核已销毁：写 pending + reload
    if (!started) return 'start';           // 占位画面：直接开机进主屏
    return 'autosave-reload';               // 运行游戏中切换：先 autosave 再 reload
  }

  function saveManagerEnabledFor(id) {
    return !!id && id !== HOME_ROM_ID;
  }

  /* 电子词典系统（home）使用输入法键；游戏运行时在同一位置替换为 R 键。 */
  function isDictionarySystem(id) {
    return id === HOME_ROM_ID;
  }

  function shouldAutosave(id) {
    if (!id) return false;
    if (id === HOME_ROM_ID) return false;
    if (id.indexOf('local-') === 0) return false;
    return true;
  }

  /* ---------- 恢复出厂 Flash（删除词典系统 __home__ 存档） ---------- */

  const NATIVE_SAVE_DB = 'bbk-eebbk-saves';
  const NATIVE_SAVE_STORE = 'native-save-ram';

  function nativeSaveVersion(record) {
    if (!record) return '';
    return record.token || 'legacy:' + (record.updatedAt || 0) + ':' + (record.sequence || 0);
  }

  function matchesNativeSave(record, guard) {
    const version = nativeSaveVersion(record);
    // 读到待提交的镜像后，原页面可以恰好提交了这个已装入的版本。
    return version === guard.committed || version === guard.loadedMirror;
  }

  /* 词典系统的原生 Flash 存档有两份：IndexedDB 主存 + localStorage 同步镜像，
     restoreNativeSave 取较新者，因此必须两处都删。只删 __home__ 这一条记录，
     其他游戏按各自 romId 隔离，不受影响。返回 Promise<boolean>：
     true 表示删除完成（或本来就没有记录可删）。 */
  function deleteHomeNativeSave(indexedDBLike, storageLike, guard) {
    const key = nativeSaveKey(HOME_ROM_ID);
    function checkMirror(remove) {
      try {
        if (guard) {
          const pending = JSON.parse(storageLike.getItem(key) ?? 'null');
          if (guard.conflict || ((pending || !indexedDBLike) && nativeSaveVersion(pending) !== guard.mirror)) {
            guard.conflict = true;
            return false;
          }
        }
        if (remove) storageLike.removeItem(key);
        return true;
      } catch (e) { return false; }
    }
    if (!indexedDBLike) return Promise.resolve(checkMirror(true));
    return new Promise(function (resolve) {
      let req;
      try {
        req = indexedDBLike.open(NATIVE_SAVE_DB, 1);
      } catch (e) {
        resolve(false);
        return;
      }
      req.onupgradeneeded = function () {
        /* 全新库随本次打开顺带建表（与 openNativeSaveDb 同 schema），
           避免留下无表空库，令后续 open(v1) 永远无法触发升级建表。 */
        if (!req.result.objectStoreNames.contains(NATIVE_SAVE_STORE)) {
          req.result.createObjectStore(NATIVE_SAVE_STORE, { keyPath: 'romId' });
        }
      };
      req.onsuccess = function () {
        const db = req.result;
        const finish = function (ok) {
          try { db.close(); } catch (e) {}
          // 删除事务失败时保留唯一可能的恢复副本。
          resolve(ok && checkMirror(true));
        };
        if (!db.objectStoreNames.contains(NATIVE_SAVE_STORE)) return finish(true);
        try {
          const tx = db.transaction(NATIVE_SAVE_STORE, 'readwrite');
          const store = tx.objectStore(NATIVE_SAVE_STORE);
          if (guard) {
            const read = store.get(HOME_ROM_ID);
            read.onsuccess = function () {
              if (!matchesNativeSave(read.result, guard) || !checkMirror(false)) {
                guard.conflict = true;
                return;
              }
              store.delete(HOME_ROM_ID);
            };
          } else store.delete(HOME_ROM_ID);
          tx.oncomplete = function () { finish(!guard?.conflict); };
          tx.onerror = function () { finish(false); };
          tx.onabort = function () { finish(false); };
        } catch (e) {
          finish(false);
        }
      };
      req.onerror = function () { resolve(false); };
      req.onblocked = function () {
        // 用户可能已继续使用设备，迟到的打开请求不能再删除资料。
        req.onsuccess = function () { req.result.close(); };
        resolve(false);
      };
    });
  }

  const SPEED_RATES = [1, 1.5, 2, 3];

  function normalizeSpeedRate(value) {
    const rate = Number(value);
    return SPEED_RATES.indexOf(rate) >= 0 ? rate : 1;
  }

  /* 固定逻辑帧步进决策（纯函数，便于单测）。
     web_run_frame 每次代表 1/60 秒硬件时间（见 wasm sys_step），故逻辑帧须恒为 60fps。
     裸 requestAnimationFrame 跟随显示器刷新率：120Hz 屏会把游戏跑成约 2 倍速。
     本函数按墙钟增量和用户倍率累积；1x 每满 1000/60 ms 产出一步，2x 每满
     1000/120 ms 产出一步，从而既与刷新率解耦，又能让 CPU 与硬件定时器同步快进。
     - deltaMs 为负（系统时间回退）按 0 处理。
     - 默认补步上限随倍率增长，始终容纳约 100ms 的正常抖动。
     - deltaMs 过大时由 maxSteps 触顶并清零余量，避免标签页切回后追帧螺旋。 */
  function planLogicSteps(deltaMs, prevAcc, opts) {
    const speed = normalizeSpeedRate(opts && opts.speed);
    const STEP_MS = 1000 / (60 * speed);
    const maxSteps = (opts && opts.maxSteps) || Math.ceil(6 * speed);
    let acc = (prevAcc || 0) + (deltaMs > 0 ? deltaMs : 0);
    let steps = 0;
    while (acc >= STEP_MS && steps < maxSteps) {
      acc -= STEP_MS;
      steps += 1;
    }
    if (steps >= maxSteps) acc = 0;   /* 触顶：丢弃过期时间 */
    return { steps: steps, acc: acc };
  }

  /* ---------- PC key → emulator key mapping ---------- */
  const KEY_ENTER  = 0x2f;
  const KEY_EXIT   = 0x2e;
  const KEY_UP     = 0x35;
  const KEY_DOWN   = 0x38;
  const KEY_LEFT   = 0x37;
  const KEY_RIGHT  = 0x39;
  const KEY_PGUP   = 0x3a;
  const KEY_PGDN   = 0x3b;
  const KEY_HELP   = 0x29;
  const KEY_SEARCH = 0x2a;
  const KEY_INSERT = 0x2b;
  const KEY_MODIFY = 0x2c;
  const KEY_DEL    = 0x2d;
  const KEY_SPACE  = 0x36;
  const KEY_SHIFT  = 0x28;
  const KEY_SHIFT_4988 = 0x2d;
  const KEY_INPUT  = 0x20;

  const KEY_ON_OFF    = 0x00;
  const KEY_HOME_MENU = 0x01;
  const KEY_EC_SJ     = 0x02;
  const KEY_EC_SW     = 0x03;
  const KEY_CE        = 0x04;
  const KEY_DLG       = 0x05;
  const KEY_DOWNLOAD  = 0x06;
  const KEY_SPK       = 0x07;
  const KEY_9         = 0x30;
  const KEY_0         = 0x31;

  function letterKey(ch) {
    if (typeof ch !== 'string' || ch.length !== 1) return 0;
    const base = ch.toUpperCase().charCodeAt(0);
    if (base >= 65 && base <= 90) {
      const map = [0x18,0x25,0x23,0x1a,0x12,0x1b,0x1c,0x1d,  // A-H
                   0x17,0x1e,0x1f,0x34,0x27,0x26,0x32,0x33,   // I-P
                   0x10,0x13,0x19,0x14,0x16,0x24,0x11,0x22,   // Q-X
                   0x15,0x21];                                  // Y-Z
      return map[base - 65] || 0;
    }
    if (base >= 48 && base <= 57) {
      const map = [KEY_0,0x08,0x09,0x0a,0x0b,0x0c,0x0d,0x0e,0x0f,KEY_9];
      return map[base - 48];
    }
    return 0;
  }

  function pcKeyToEmuKey(e, dictionary) {
    switch (e.key) {
      case 'F1': return KEY_ON_OFF;
      case 'Pause': return dictionary ? KEY_ON_OFF : 0;
      case 'Home': return dictionary ? KEY_HOME_MENU : 0;
      case 'F2': return KEY_HOME_MENU;
      case 'F3': return KEY_EC_SJ;
      case 'F4': return KEY_EC_SW;
      case 'F5': return KEY_CE;
      case 'F6': return KEY_DLG;
      case 'F7': return KEY_DOWNLOAD;
      case 'F8': return KEY_SPK;
      case 'F9': return KEY_HELP;
      case 'F10': return KEY_SEARCH;
      case 'F11': case 'Insert': return KEY_INSERT;
      case 'F12': return KEY_MODIFY;
      case 'Enter':   return KEY_ENTER;
      case 'Escape':  return KEY_EXIT;
      case 'ArrowUp':    return KEY_UP;
      case 'ArrowDown':  return KEY_DOWN;
      case 'ArrowLeft':  return KEY_LEFT;
      case 'ArrowRight': return KEY_RIGHT;
      case 'PageUp':   return KEY_PGUP;
      case 'PageDown': return KEY_PGDN;
      case 'Backspace': case 'Delete': return KEY_DEL;
      case ' ': return KEY_SPACE;
      case 'Shift': return dictionary ? KEY_SHIFT_4988 : KEY_SHIFT;
      case 'CapsLock': return KEY_INPUT;
      default: return letterKey(e.key);
    }
  }

  global.BBK4988Glue = {
    pcKeyToEmuKey: pcKeyToEmuKey,
    gameKeySequence: gameKeySequence,
    makeDictionaryBook: makeDictionaryBook,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    isValidBase64: isValidBase64,
    decodeSnapshot: decodeSnapshot,
    snapshotRecord: snapshotRecord,
    romStorageId: romStorageId,
    fmjRandomState: fmjRandomState,
    reseedGameSnapshot: reseedGameSnapshot,
    slotKey: slotKey,
    slotScreenshotKey: slotScreenshotKey,
    isValidScreenshotDataUrl: isValidScreenshotDataUrl,
    autosaveKey: autosaveKey,
    recoveryCheckpointKey: recoveryCheckpointKey,
    recoveryCheckpointBackupKey: recoveryCheckpointBackupKey,
    resumeSnapshotKeys: resumeSnapshotKeys,
    chooseLaunchSnapshot: chooseLaunchSnapshot,
    nativeSaveKey: nativeSaveKey,
    deleteHomeNativeSave: deleteHomeNativeSave,
    buildSavePayload: buildSavePayload,
    parseSavePayload: parseSavePayload,
    HOME_ROM_ID: HOME_ROM_ID,
    HOME_ROM: HOME_ROM,
    buildPickerGames: buildPickerGames,
    decideLaunch: decideLaunch,
    decideHomeLaunch: decideHomeLaunch,
    saveManagerEnabledFor: saveManagerEnabledFor,
    isDictionarySystem: isDictionarySystem,
    shouldAutosave: shouldAutosave,
    normalizeSpeedRate: normalizeSpeedRate,
    planLogicSteps: planLogicSteps
  };

  /* ---------- 以下依赖 DOM / wasm，仅在浏览器执行 ---------- */
  if (!global.document) return;

  /* ---------- DOM refs ---------- */
  const canvas    = document.getElementById('screen');
  const ctx       = canvas.getContext('2d');
  const wrapper   = document.getElementById('screen-wrapper');
  const placeholder = document.getElementById('placeholder');
  const openDictionary = document.getElementById('open-dictionary');
  const errorOverlay = document.getElementById('error-overlay');
  const errorTitle   = document.getElementById('error-title');
  const errorDetail  = document.getElementById('error-detail');
  const restartBtn   = document.getElementById('restart-btn');
  const gamePicker       = document.getElementById('game-picker');
  const gamePickerOpen   = document.getElementById('game-picker-open');
  const gamePickerClose  = document.getElementById('game-picker-close');
  const gamePickerUse    = document.getElementById('game-picker-use');
  const gameList         = document.getElementById('game-list');
  const gameCount        = document.getElementById('game-count');
  const gamePickerError  = document.getElementById('game-picker-error');
  const gameDropError    = document.getElementById('game-drop-error');
  const gamePickerBusy   = document.getElementById('game-picker-busy');
  const gamePickerSearch = document.getElementById('game-picker-search');
  const fileInput        = document.getElementById('file-input');
  const saveManager      = document.getElementById('save-manager');
  const saveManagerOpen  = document.getElementById('save-manager-open');
  const resetGameBtn     = document.getElementById('reset-game-btn');
  const saveManagerClose = document.getElementById('save-manager-close');
  const saveGameName     = document.getElementById('save-game-name');
  const saveSlotList     = document.getElementById('save-slot-list');
  const saveManagerErr   = document.getElementById('save-manager-error');
  const saveManagerStat  = document.getElementById('save-manager-status');
  const saveInput        = document.getElementById('save-input');
  const currentGameName  = document.getElementById('current-game-name');
  const dictRow          = document.getElementById('dict-row');
  const dictionarySpeakKey = document.getElementById('dictionary-speak');
  const dictionaryKeys = document.getElementById('dictionary-keys');
  const dictionaryTyping = document.getElementById('dictionary-typing');
  const touchShift = document.getElementById('touch-shift');
  const dictionaryFileButton = document.getElementById('dictionary-import');
  const dictionaryFileInput = document.getElementById('dictionary-file');
  const dictionaryFileStatus = document.getElementById('dictionary-file-status');
  const dictionaryMap = document.getElementById('dictionary-map');
  const gameMap = document.getElementById('game-map');
  const gameRow          = document.getElementById('game-row');
  const speedSelect      = document.getElementById('speed-rate');
  const interfaceToggle  = document.getElementById('interface-mode');
  const gameScreenHost   = document.getElementById('game-screen-host');
  const realisticDevice  = document.getElementById('realistic-device');
  const devicePowerStatus = document.getElementById('device-power-status');

  /* ---------- state ---------- */
  let Module = null;
  let modulePromise = null;
  let runtimeScriptPromise = null;
  let running = false;   /* rAF loop active */
  let started = false;   /* emulator powered on (home UI or game) */
  let deviceAsleep = false;
  let powerStarting = false;
  let deviceSkin = null;
  let gameLoaded = false;
  let exited = false;    /* runtime has exited (power-off / fatal error) */
  let animId = 0;
  let backgroundFrame = false;
  let recoveryHasRendered = false;
  let recoveryCheckpointReady = false;
  let recoveryNeedsInitialCheckpoint = false;
  let suppressSnapshotAutosave = false;
  let speedRate = 1;

  const BBK = global.BBK4988Glue;   // 复用已导出的纯函数

  const picker = {
    games: [],
    filtered: [],
    query: '',
    selectedId: '',
    opener: null,
    request: null
  };
  let composing = false;   // 中文输入法组合中，避免拼音过程中误过滤
  let currentRom = { id: '', name: '' };
  let currentRomData = null;  // 保留当前 ROM，重置时无需刷新页面或重新请求资源
  let currentRomFingerprint = '';

  /* 原生游戏存档（Flash save RAM）与快速存档分开保存。
     每个 ROM 在 IndexedDB 中只有一份，由游戏自身决定内部槽位。
     库名/表名 NATIVE_SAVE_DB / NATIVE_SAVE_STORE 定义在上方纯函数区。 */
  let nativeSaveDbPromise = null;
  // 每次装入一份 Flash 都有独立的写入者和版本。延迟提交只更新自己的会话。
  let nativeSaveGuard = null;
  let nativeSaveRomId = '';
  let nativeSaveSession = 0;
  let nativeSavePersistedRevision = 0;
  let nativeSaveAttempt = null;
  let nativeSaveWriteChain = Promise.resolve();
  let nativeSaveMirrorSequence = 0;
  /* 恢复出厂已确认：本会话禁止再把内存中的 Flash 写回存储，
     否则删除刚完成就会被 pagehide 等自动保存重新写入。 */
  let nativeSaveResetPending = false;

  /* ---------- LocalStorage helpers ---------- */
  function readLS(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
  function writeLS(key, val) {
    try { localStorage.setItem(key, val); return true; }
    catch (e) { console.warn('本地存储写入失败:', e); return false; }
  }
  function removeLS(key) { try { localStorage.removeItem(key); } catch (e) {} }

  const SPEED_STORAGE_KEY = 'eebbk/speed-rate';

  function setSpeedRate(value, persist) {
    speedRate = BBK.normalizeSpeedRate(value);
    speedSelect.value = String(speedRate);
    if (persist) writeLS(SPEED_STORAGE_KEY, String(speedRate));
    /* 丢弃旧倍率下尚未凑满一步的墙钟余量，避免切换瞬间突跳。 */
    lastFrameTs = 0;
    frameAcc = 0;
  }

  /* ---------- IndexedDB native save helpers ---------- */
  function openNativeSaveDb() {
    if (nativeSaveDbPromise) return nativeSaveDbPromise;
    nativeSaveDbPromise = new Promise(function (resolve, reject) {
      const req = global.indexedDB.open(NATIVE_SAVE_DB, 1);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(NATIVE_SAVE_STORE)) {
          db.createObjectStore(NATIVE_SAVE_STORE, { keyPath: 'romId' });
        }
      };
      req.onsuccess = function () {
        const db = req.result;
        db.onclose = function () { nativeSaveDbPromise = null; };
        db.onversionchange = function () { db.close(); nativeSaveDbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { reject(req.error || new Error('存档数据库打开失败')); };
      req.onblocked = function () {
        req.onsuccess = function () { req.result.close(); };
        reject(new Error('存档数据库升级被阻止'));
      };
    }).catch(function (err) {
      nativeSaveDbPromise = null;
      console.warn('Native save storage unavailable:', err);
      throw err;
    });
    return nativeSaveDbPromise;
  }

  function readNativeSaveRecord(romId) {
    // 没有 IndexedDB 的环境沿用同步镜像。已支持但打开或读取失败时，
    // 不可把失败当作「首次开机」，否则下一帧会把出厂 Flash 写回原记录。
    if (!global.indexedDB) return Promise.resolve(null);
    return openNativeSaveDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(NATIVE_SAVE_STORE, 'readonly');
        const req = tx.objectStore(NATIVE_SAVE_STORE).get(romId);
        tx.oncomplete = function () { resolve(req.result || null); };
        tx.onabort = function () { reject(tx.error || new Error('读取原生存档已取消')); };
        req.onerror = function () { reject(req.error || new Error('读取原生存档失败')); };
      });
    });
  }

  function writeNativeSaveRecord(romId, bytes, updatedAt, sequence, guard, token) {
    if (!global.indexedDB || guard.conflict) return Promise.resolve(false);
    // captureNativeSave 已从 WASM 复制出独立快照，只有子视图需要再截取。
    const data = bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return openNativeSaveDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(NATIVE_SAVE_STORE, 'readwrite');
        const store = tx.objectStore(NATIVE_SAVE_STORE);
        // 比较和写入必须在同一读写事务中进行，另一标签页不能插入一次提交。
        const req = store.get(romId);
        req.onsuccess = function () {
          if (!matchesNativeSave(req.result, guard)) {
            guard.conflict = true;
            return;
          }
          store.put({ romId, data, updatedAt, sequence, token, writer: guard.writer });
        };
        tx.oncomplete = function () {
          if (!guard.conflict) {
            guard.committed = token;
            guard.loadedMirror = undefined;
          }
          resolve(!guard.conflict);
        };
        tx.onerror = function () { reject(tx.error || new Error('写入原生存档失败')); };
        tx.onabort = function () { reject(tx.error || new Error('写入原生存档已取消')); };
      });
    }).catch(function (err) {
      console.warn('Native save write failed:', err);
      return false;
    });
  }

  /* IndexedDB transactions may be cancelled by an immediate refresh, and some embedded
     browsers disable IndexedDB entirely. Keep a synchronous per-ROM mirror so a game save
     is durable before the next frame/pagehide returns. IndexedDB remains the binary copy. */
  function readNativeSaveFallback(romId) {
    const raw = localStorage.getItem(BBK.nativeSaveKey(romId));
    if (raw == null) return null;
    const record = JSON.parse(raw);
    if (record?.version !== 1 || !BBK.isValidBase64(record.data)) throw new Error('同步镜像格式无效');
    return record;
  }

  function writeNativeSaveFallback(romId, bytes, updatedAt, sequence, token, guard) {
    try {
      // 不覆盖其他页面尚未提交或仅保存在 localStorage 的进度。
      const pending = readNativeSaveFallback(romId);
      if ((pending || !global.indexedDB) && nativeSaveVersion(pending) !== guard.mirror) {
        guard.conflict = true;
        return false;
      }
      localStorage.setItem(BBK.nativeSaveKey(romId), JSON.stringify({
        version: 1,
        updatedAt: updatedAt,
        sequence,
        token: token,
        writer: guard.writer,
        base: guard.committed,
        loadedMirror: guard.loadedMirror,
        data: BBK.bytesToBase64(bytes)
      }));
      guard.mirror = token;
      return true;
    } catch (err) {
      console.warn('Native save local mirror failed:', err);
      return false;
    }
  }

  function removeNativeSaveFallback(romId, token) {
    if (!romId || !token) return;
    try {
      const key = BBK.nativeSaveKey(romId);
      const record = JSON.parse(localStorage.getItem(key) || 'null');
      /* A newer Flash revision may already have replaced this mirror while the
         IndexedDB write was queued. Only remove the exact committed record. */
      if (record && record.token === token) localStorage.removeItem(key);
    } catch (err) {}
  }

  function setCurrentRom(id, name) {
    gameDropError.hidden = true;
    currentRom = { id: id || '', name: name || '电子词典模拟器' };
    pendingScreenPreview = '';
    writeLS('currentRomId', currentRom.id);
    writeLS('currentRomName', currentRom.name);
    currentGameName.textContent = currentRom.name;
    guide?.setGame(currentRom.name);
    const dictionarySystem = BBK.isDictionarySystem(currentRom.id);
    saveManagerOpen.disabled = !BBK.saveManagerEnabledFor(currentRom.id);
    saveManagerOpen.hidden = dictionarySystem;
    dictionaryFileButton.hidden = !dictionarySystem;
    dictionaryFileStatus.hidden = true;
    resetGameBtn.textContent = dictionarySystem ? '恢复出厂' : '重置游戏';
    resetGameBtn.title = dictionarySystem
      ? '删除电子词典系统在浏览器中的数据并恢复出厂状态（不影响其他游戏存档）'
      : '重新启动当前游戏，保留游戏内存档和三个存档槽';
    resetGameBtn.disabled = dictionarySystem ? false : !currentRomData;
    syncTouchpadMode();
    syncInterfaceMode();
  }

  /* 简化界面也能查词、选字。复用实体键盘映射和触屏事件委托。 */
  function mountDictionaryTyping() {
    for (const labels of ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']) {
      const row = document.createElement('div');
      for (const label of labels) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn';
        button.dataset.key = String(letterKey(label));
        button.textContent = label;
        row.appendChild(button);
      }
      dictionaryTyping.appendChild(row);
    }
  }

  /* 根据词典 / 游戏模式切换触屏按键。 */
  function syncTouchpadMode() {
    const dictMode = BBK.isDictionarySystem(currentRom.id);
    if (dictMode && !dictionaryTyping.childElementCount) mountDictionaryTyping();
    if (dictRow) dictRow.hidden = !dictMode;
    dictionarySpeakKey.hidden = !dictMode;
    dictionaryKeys.hidden = !dictMode;
    touchShift.dataset.key = dictMode ? '45' : '40';
    dictionaryMap.hidden = !dictMode;
    gameMap.hidden = dictMode;
    if (gameRow) gameRow.hidden = dictMode;
  }

  function restoreCurrentRomFromStorage() {
    const id = readLS('currentRomId');
    const name = readLS('currentRomName');
    // local-* 来源为已导入的 .gam，重载后无法重新拉取，故不恢复，保持占位画面默认标题。
    if (id && id.indexOf('local-') !== 0) setCurrentRom(id, name || id);
  }

  /* ---------- Picker error / busy ---------- */
  function setGameError(msg, target = gamePickerError) {
    target.textContent = msg || '';
    target.hidden = !msg;
  }
  function setPickerBusy(busy, msg) {
    gamePickerBusy.querySelector('span').textContent = msg || '游戏载入中…';
    gamePickerBusy.hidden = !busy;
  }

  /* ---------- Catalog rendering ---------- */
  function selectedGame() {
    return picker.filtered.find(function (game) { return game.id === picker.selectedId; });
  }

  function updateSelection() {
    const cards = gameList.querySelectorAll('.rom-card');
    Array.prototype.forEach.call(cards, function (card) {
      const sel = card.dataset.romId === picker.selectedId;
      card.classList.toggle('is-selected', sel);
      card.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });
    gamePickerUse.disabled = !selectedGame();
  }

  function gameMatches(game, q) {
    if (!q) return true;
    if (game.name && game.name.toLowerCase().indexOf(q) !== -1) return true;
    if (game.py && game.py.indexOf(q) !== -1) return true;
    if (game.initial && game.initial.indexOf(q) !== -1) return true;
    return false;
  }

  function applyFilter() {
    const q = picker.query;
    picker.filtered = q
      ? picker.games.filter(function (g) { return gameMatches(g, q); })
      : picker.games;
    renderGames(picker.filtered);
    gameCount.textContent = q
      ? picker.filtered.length + ' / ' + picker.games.length + ' GAMES'
      : picker.games.length + ' GAMES / 点击卡片后选择使用';
  }

  function renderGames(games) {
    gameList.textContent = '';
    if (!games.length) {
      const empty = document.createElement('p');
      empty.className = 'loading-card';
      empty.textContent = picker.query ? '无匹配游戏' : '暂无游戏';
      gameList.appendChild(empty);
      updateSelection();
      return;
    }
    const frag = document.createDocumentFragment();
    games.forEach(function (game, index) {
      const card = document.createElement('button');
      const num = document.createElement('span');
      const name = document.createElement('strong');
      card.type = 'button';
      const selected = game.id === picker.selectedId;
      card.className = 'rom-card' + (selected ? ' is-selected' : '');
      card.dataset.romId = game.id;
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');
      num.className = 'rom-number';
      num.setAttribute('aria-hidden', 'true');
      num.textContent = String(index + 1).padStart(2, '0');
      name.className = 'rom-name';
      name.textContent = game.name;
      card.appendChild(num);
      card.appendChild(name);
      if (game.isSystem) {
        const tag = document.createElement('span');
        tag.className = 'rom-tag';
        tag.textContent = '系统';
        card.appendChild(tag);
      }
      frag.appendChild(card);
    });
    gameList.appendChild(frag);
    updateSelection();
  }

  function loadCatalog() {
    return fetch('roms/catalog.json')
      .then(function (r) { if (!r.ok) throw new Error('目录读取失败'); return r.json(); })
      .then(function (games) {
        picker.games = BBK.buildPickerGames(games);
        picker.selectedId = currentRom.id && picker.games.some(function (g) { return g.id === currentRom.id; })
          ? currentRom.id : '';
        if (!gamePicker.hidden) applyFilter();
        else gameCount.textContent = picker.games.length + ' GAMES / 点击选择游戏';
      })
      .catch(function () {
        gameList.innerHTML = '<p class="loading-card">游戏目录读取失败，请刷新后重试</p>';
        gameCount.textContent = '目录载入失败';
      });
  }

  /* ---------- Lazy wasm/BIOS runtime ---------- */
  function loadRuntimeScript() {
    if (global.Gam4988Module) return Promise.resolve();
    if (runtimeScriptPromise) return runtimeScriptPromise;
    runtimeScriptPromise = new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      script.src = 'gam4988.js?v=16';
      script.async = true;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('模拟器核心下载失败')); };
      document.head.appendChild(script);
    });
    return runtimeScriptPromise;
  }

  function exposeRuntimeSettings() {
    global.BBK4988Glue.getFmjRandomState = function () {
      const snapshot = captureStateBytes();
      return snapshot ? BBK.fmjRandomState(snapshot.bytes, currentRomFingerprint) : null;
    };
    global.BBK4988Glue.setGhosting = function (n) {
      if (Module && Module._web_set_lcd_ghosting) Module._web_set_lcd_ghosting((n | 0) & 0xff);
    };
    global.BBK4988Glue.setLcdBg = function (r, g, b) {
      if (Module && Module._web_set_lcd_bg) {
        Module._web_set_lcd_bg((r | 0) & 0xff, (g | 0) & 0xff, (b | 0) & 0xff);
      }
    };
  }

  function ensureModule() {
    if (modulePromise) return modulePromise;

    modulePromise = loadRuntimeScript()
      .then(function () {
        return global.Gam4988Module({
          locateFile: function (path) {
            return path === 'gam4988.wasm' ? 'gam4988.wasm?v=16' : path;
          },
          onDictionarySpeech: speakDictionaryWord,
          onSpeaker: playSpeakerNotes,
          onKeyTone: playKeyTone,
          print: function(text) { console.log('[C] ' + text); },
          printErr: function(text) {
            if (typeof text === 'string' && text.indexOf('Program terminated with exit(') !== -1) return;
            console.warn('[C] ' + text);
          }
        });
      })
      .then(function (mod) {
        Module = mod;
        return loadFirmware(Module);
      })
      .then(function () {
        exposeRuntimeSettings();
        return Module;
      })
      .catch(function (err) {
        fatalError('初始化失败', (err && err.message) ? err.message : String(err));
        throw err;
      });

    return modulePromise;
  }

  async function loadFirmware(mod) {
    const bankSize = 0x200000;
    const size = 13 * bankSize;
    // 新核心的固件区与数据包顺序一致，旧核心仍使用临时分配的缓冲区。
    const inPlace = typeof mod._web_get_firmware_buffer === 'function';
    const ptr = inPlace ? mod._web_get_firmware_buffer() : mod._malloc(size);
    if (!ptr) throw new Error('固件初始化内存不足');
    try {
      // 分段下载后直接写入 wasm，不在 JS 中拼接另一份 26 MiB 固件。
      // 每次处理一段响应（最大 14 MiB），无需同时保留两段固件。
      const parts = [7 * bankSize, 6 * bankSize];
      let offset = 0;
      for (let i = 0; i < parts.length; i += 1) {
        const response = await fetch('gam4988.data.' + i + '?v=1');
        if (!response.ok) throw new Error('固件下载失败');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength !== parts[i]) throw new Error('固件数据不完整');
        mod.HEAPU8.set(bytes, ptr + offset);
        offset += bytes.byteLength;
      }
      if (mod._web_init(ptr, size) !== 0) throw new Error('固件无效或设备型号不受支持');
    } finally {
      if (!inPlace) mod._free(ptr);
    }
  }

  /* ---------- Hot-switch + power-off fallback ---------- */
  // 快照只包含 RAM，Flash 修订号不会随之变化。每次成功装入游戏都换一个
  // 写入者，旧标签即使最后收到 pagehide 也不能覆盖新页面的续玩和检查点。
  const SNAPSHOT_CONFLICT = '其他页面已打开这款游戏。请先用存档管理备份本页进度，刷新后再继续。';
  const SNAPSHOT_FAILED = '即时进度保存失败。请释放浏览器存储空间后重试，或先用存档管理备份。';
  const ownerKey = id => 'sav/quick-owner-' + id;
  const resetKey = id => 'sav/quick-reset-' + id;
  let snapshotSession = null;

  function ownsSnapshots(id) {
    const session = snapshotSession;
    if (!session) return true;
    if (session.id !== id) return false;
    const owner = readLS(ownerKey(id));
    // 初次打开时若存储已满，释放空间后允许重试，但不能抢回其他页的新会话。
    if (!session.claimed && owner === session.previous) {
      session.claimed = writeLS(ownerKey(id), session.writer);
      return session.claimed;
    }
    return owner === session.writer;
  }

  function snapshotFailure(id) {
    if (nativeSaveGuard?.conflict) return SAVE_CONFLICT;
    if (snapshotSession?.claimed && !ownsSnapshots(id)) return SNAPSHOT_CONFLICT;
    return SNAPSHOT_FAILED;
  }

  // 页面隐藏时只能依靠同步写入。切出游戏时将这三份大记录一起转存到
  // IndexedDB，事务提交后才回收 localStorage。旧版的分键记录优先于归档。
  function readResumeSnapshots(id, isReload, archive) {
    if (!BBK.shouldAutosave(id)) return null;
    return {
      isReload,
      resume: readLS(BBK.autosaveKey(id)) || archive?.resume || '',
      checkpoint: readLS(BBK.recoveryCheckpointKey(id)) || archive?.checkpoint || '',
      checkpointBackup: readLS(BBK.recoveryCheckpointBackupKey(id)) || archive?.checkpointBackup || ''
    };
  }

  async function readSnapshotArchive(id) {
    if (!BBK.shouldAutosave(id) || !global.indexedDB) return null;
    const record = await readNativeSaveRecord('quick/' + id);
    return record && record.reset === readLS(resetKey(id)) ? record : null;
  }

  async function archiveSnapshots(session, snapshots) {
    const { id, writer, archive } = session;
    const db = await openNativeSaveDb();
    const token = Date.now() + '-' + Math.random().toString(36).slice(2);
    const key = 'quick/' + id; // 与 Flash 的 ROM ID 不相交
    const record = { romId: key, token, reset: readLS(resetKey(id)), ...snapshots };
    const committed = await new Promise(function (resolve, reject) {
      const tx = db.transaction(NATIVE_SAVE_STORE, 'readwrite');
      const store = tx.objectStore(NATIVE_SAVE_STORE);
      const req = store.get(key);
      let written = false;
      req.onsuccess = function () {
        const current = req.result;
        if (readLS(ownerKey(id)) !== writer || record.reset !== readLS(resetKey(id))) return;
        if (current && current.reset === record.reset && current.token !== archive?.token) return;
        store.put(record);
        written = true;
      };
      tx.oncomplete = () => resolve(written);
      tx.onabort = () => reject(tx.error || new Error('即时进度转存失败'));
    });
    if (!committed || readLS(ownerKey(id)) !== writer) return;
    session.archive = record;
    function release(key, value) {
      if (value && readLS(key) === value) {
        removeLS(key);
        removeLS(key + '.ts');
      }
    }
    release(BBK.autosaveKey(id), snapshots.resume);
    release(BBK.recoveryCheckpointKey(id), snapshots.checkpoint);
    release(BBK.recoveryCheckpointBackupKey(id), snapshots.checkpointBackup);
  }

  // 首次载入时顺带转存最多四款旧游戏，给已经接近配额的旧配置留出
  // 一个续玩快照、两个检查点和元数据的空间。不触碰已有写入者的游戏。
  async function migrateLegacySnapshots(activeId) {
    if (!global.indexedDB) return;
    try {
      let remaining = 4;
      for (const key of Object.keys(global.localStorage)) {
        if (!key.startsWith('sav/autosave-') || /\.(?:ts|checkpoint|prev)$/.test(key)) continue;
        const id = key.slice('sav/autosave-'.length);
        if (id === activeId || !BBK.shouldAutosave(id) || readLS(ownerKey(id))) continue;
        const snapshots = readResumeSnapshots(id, false);
        if (!snapshots.resume) continue;
        await archiveSnapshots({ id, writer: '' }, snapshots);
        if (--remaining === 0) break;
      }
    } catch (err) {
      console.warn('保留旧版快照，稍后重试转存', err);
    }
  }

  function autosaveCurrent() {
    const id = currentRom.id;
    if (!BBK.shouldAutosave(id)) return true;
    if (nativeSaveGuard?.conflict || !ownsSnapshots(id) || !flushRecoveryCheckpoints()) return false;
    const cap = captureStateBytes();
    if (!cap) return false;
    const key = BBK.autosaveKey(id);
    if (!writeLS(key, BBK.snapshotRecord(cap.bytes, currentRomFingerprint))) return false;
    writeLS(key + '.ts', String(Date.now()));
    return true;
  }

  async function saveBeforeSwitch() {
    if (!gameLoaded || !BBK.shouldAutosave(currentRom.id)) return;
    const id = currentRom.id;
    if (!autosaveCurrent()) throw new Error(snapshotFailure(id));
    if (global.indexedDB) {
      const session = snapshotSession;
      const snapshots = readResumeSnapshots(id, false, session.archive);
      try {
        await archiveSnapshots(session, snapshots);
      } catch (err) {
        // 同步副本已完整保存；下次切换时仍可重试转存。
        console.warn('保留即时进度的本地副本', err);
      }
      if (session === snapshotSession && !ownsSnapshots(id)) throw new Error(SNAPSHOT_CONFLICT);
    }
  }

  /* 按键前只复制二进制快照；编码和同步存储最多每 250ms 合并一次，移出输入回调。
     保留最近两个不同的检查点供刷新回退。退出/切换时立即落盘；只有 LCD 变化后
     才可再捕获，避免在游戏卡死后连续试按覆盖恢复点。 */
  let recoveryWriteTimer = null;
  let pendingRecoveryCheckpoints = [];

  function flushRecoveryCheckpoints() {
    if (recoveryWriteTimer !== null) clearTimeout(recoveryWriteTimer);
    recoveryWriteTimer = null;
    const pending = pendingRecoveryCheckpoints;
    if (!pending.length) return true;
    const romId = pending[0].romId;
    if (nativeSaveGuard?.conflict || !ownsSnapshots(romId)) return false;
    const key = BBK.recoveryCheckpointKey(romId);
    let previous = readLS(key) || snapshotSession?.archive?.checkpoint || '';
    let backup = '';
    pending.forEach(function (cap) {
      const snapshot = BBK.snapshotRecord(cap.bytes, cap.romFingerprint);
      if (previous && previous !== snapshot) backup = previous;
      previous = snapshot;
    });
    if (backup && !writeLS(BBK.recoveryCheckpointBackupKey(romId), backup)) return false;
    if (!writeLS(key, previous)) return false;
    writeLS(key + '.ts', String(pending[pending.length - 1].updatedAt));
    pendingRecoveryCheckpoints = [];
    return true;
  }

  function checkpointBeforeInput() {
    if (!recoveryCheckpointReady || nativeSaveGuard?.conflict || !BBK.shouldAutosave(currentRom.id)) return;
    const cap = captureStateBytes();
    if (!cap) return;
    const latest = pendingRecoveryCheckpoints[pendingRecoveryCheckpoints.length - 1];
    if (!latest || !cap.bytes.every(function (byte, i) { return byte === latest.bytes[i]; })) {
      pendingRecoveryCheckpoints.push({
        romId: currentRom.id, romFingerprint: currentRomFingerprint, bytes: cap.bytes, updatedAt: Date.now()
      });
      if (pendingRecoveryCheckpoints.length > 2) pendingRecoveryCheckpoints.shift();
    }
    if (recoveryWriteTimer === null) recoveryWriteTimer = setTimeout(flushRecoveryCheckpoints, 250);
    recoveryCheckpointReady = false;
  }

  function resetRecoveryTracking(romId) {
    pendingRecoveryCheckpoints = [];
    recoveryHasRendered = false;
    recoveryCheckpointReady = false;
    recoveryNeedsInitialCheckpoint = !!romId && !snapshotSession?.archive?.checkpoint && !readLS(BBK.recoveryCheckpointKey(romId));
  }

  function clearResumeSnapshots(romId) {
    if (pendingRecoveryCheckpoints.length && pendingRecoveryCheckpoints[0].romId === romId) {
      clearTimeout(recoveryWriteTimer);
      recoveryWriteTimer = null;
      pendingRecoveryCheckpoints = [];
    }
    if (!ownsSnapshots(romId)) throw new Error(SNAPSHOT_CONFLICT);
    // 使旧归档失效，防止重置后刷新复活先前的检查点。
    if (snapshotSession?.archive) {
      if (!writeLS(resetKey(romId), snapshotSession.writer)) throw new Error(SNAPSHOT_FAILED);
      snapshotSession.archive = null;
    }
    BBK.resumeSnapshotKeys(romId).forEach(removeLS);
  }

  function resetCurrentGame() {
    if (!currentRomData || exited || suppressSnapshotAutosave || nativeSaveGuard?.conflict) return;
    if (snapshotSession && !ownsSnapshots(currentRom.id)) { global.alert(snapshotFailure(currentRom.id)); return; }
    if (!global.confirm('重置当前游戏？\n\n将丢弃未保存的进度并重新启动游戏。游戏内存档和“存档管理”中的三个槽位会保留。')) return;
    /* 重置期间禁止可见性变化把旧运行状态重新写回；直接复用内存中的 ROM
       重新初始化当前游戏，不刷新页面，也不重新请求 ROM / wasm / 固件。 */
    suppressSnapshotAutosave = true;
    clearPressedKeys();
    resetGameBtn.disabled = true;
    loadGame(currentRomData, currentRom.name, currentRom.id)
      .then(function (loaded) {
        // 只有在重新加载成功后才能删除旧进度。本地导入的 ROM 不做自动续玩。
        if (loaded && BBK.shouldAutosave(currentRom.id)) {
          clearResumeSnapshots(currentRom.id);
          recoveryNeedsInitialCheckpoint = true;
        }
      })
      .catch(function (err) {
        console.warn('reset game failed:', err);
        global.alert('重置失败：' + (err?.message || String(err)));
      })
      .finally(function () {
        suppressSnapshotAutosave = false;
        resetGameBtn.disabled = exited || !currentRomData || !!nativeSaveGuard?.conflict;
      });
  }

  function restoreFactory() {
    if (!gameLoaded || !BBK.isDictionarySystem(nativeSaveRomId) || nativeSaveGuard?.conflict) return;
    if (!global.confirm('恢复出厂设置？\n\n' +
        '将删除电子词典系统保存在浏览器里的全部数据（系统设置、后期加入的文件等），重新开机后回到出厂状态，内置游戏与下载文件恢复初始状态。\n' +
        '其他游戏的存档不受影响。')) return;
    /* 先武装写回抑制标志：本会话不再把内存中的 Flash 写回本地（含 pagehide
       自动保存），否则删除刚完成就会被关页前的自动保存重新写入。 */
    nativeSaveResetPending = true;
    resetGameBtn.disabled = true;
    /* 等可能仍在飞行中的 IndexedDB 写入落定，再删除 __home__ 的两处存档记录并重载。 */
    nativeSaveWriteChain = nativeSaveWriteChain
      .catch(function () {})
      .then(function () {
        return !nativeSaveGuard.conflict && BBK.deleteHomeNativeSave(global.indexedDB, global.localStorage, nativeSaveGuard);
      })
      .catch(function () { return false; })
      .then(function (ok) {
        if (!ok) {
          nativeSaveResetPending = false;
          if (nativeSaveGuard.conflict) reportNativeSaveConflict();
          else resetGameBtn.disabled = false;
          global.alert(nativeSaveGuard.conflict ? SAVE_CONFLICT : '恢复出厂失败：本地存档删除未完成，请重试。');
          return;
        }
        removeLS(DICTIONARY_CLOCK_KEY);
        location.reload();
      });
  }

  function handleResetAction() {
    if (BBK.isDictionarySystem(currentRom.id)) {
      restoreFactory();
    } else {
      resetCurrentGame();
    }
  }

  let speechPrimed = false;
  const dictionarySpeechQueue = [];
  let activeDictionarySpeech = null;
  let dictionarySpeechTimer = 0;
  const speechCancelDelay = 60;
  const effectVoices = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Hysterical|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)$/i;
  let speakerContext = null;
  let speakerChannels;
  let nextKeyToneTime = 0;
  const keyToneOscillators = new Set();

  function unlockSpeaker() {
    const AudioContext = global.AudioContext || global.webkitAudioContext;
    if (!AudioContext) return;
    if (!speakerContext) {
      speakerContext = new AudioContext();
      speakerChannels = [0, 1].map(function() {
        const oscillator = speakerContext.createOscillator();
        oscillator.type = 'square';
        const gain = speakerContext.createGain();
        gain.gain.value = 0;
        oscillator.connect(gain).connect(speakerContext.destination);
        oscillator.start();
        return { oscillator, gain };
      });
    }
    if (speakerContext.state !== 'running') speakerContext.resume().catch(function() {});
  }

  function playSpeakerNotes(first, second) {
    if (!speakerChannels) return;
    const now = speakerContext.currentTime;
    [first, second].forEach(function(frequency, index) {
      const channel = speakerChannels[index];
      if (frequency) channel.oscillator.frequency.setValueAtTime(Math.min(frequency, 16000), now);
      channel.gain.gain.setTargetAtTime(frequency ? 0.065 : 0, now, 0.003);
    });
  }

  function playKeyTone(frequency, duration) {
    if (!speakerContext || !frequency || !duration) return;
    const start = Math.max(speakerContext.currentTime, nextKeyToneTime);
    const end = start + duration;
    const edge = Math.min(0.002, duration / 3);
    nextKeyToneTime = end + 0.004;

    const oscillator = speakerContext.createOscillator();
    oscillator.type = 'square';
    oscillator.frequency.value = frequency;
    const gain = speakerContext.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.065, start + edge);
    gain.gain.setValueAtTime(0.065, end - edge);
    gain.gain.linearRampToValueAtTime(0, end);
    oscillator.connect(gain).connect(speakerContext.destination);
    keyToneOscillators.add(oscillator);
    oscillator.onended = function () {
      keyToneOscillators.delete(oscillator);
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(end);
  }

  function stopSpeaker() {
    playSpeakerNotes(0, 0);
    for (const oscillator of keyToneOscillators) oscillator.stop();
    keyToneOscillators.clear();
    nextKeyToneTime = 0;
  }

  function primeDictionarySpeech() {
    if (speechPrimed || !global.speechSynthesis || !global.SpeechSynthesisUtterance) return;
    // iOS requires the first speak() in the input handler. The firmware supplies
    // the actual word when it processes the queued key on the next frame.
    const silent = new global.SpeechSynthesisUtterance('a');
    silent.lang = 'en-GB';
    silent.volume = 0;
    global.speechSynthesis.speak(silent);
    speechPrimed = true;
  }

  function stopDictionarySpeech() {
    dictionarySpeechQueue.length = 0;
    if (!activeDictionarySpeech) return;
    global.clearTimeout(dictionarySpeechTimer);
    activeDictionarySpeech = null;
    global.speechSynthesis.cancel();
    scheduleDictionarySpeech(speechCancelDelay);
  }

  function scheduleDictionarySpeech(delay) {
    dictionarySpeechTimer = global.setTimeout(function () {
      dictionarySpeechTimer = 0;
      playNextDictionarySpeech();
    }, delay);
  }

  function playNextDictionarySpeech() {
    if (activeDictionarySpeech || dictionarySpeechTimer || !dictionarySpeechQueue.length) return;
    const utterance = dictionarySpeechQueue.shift();
    activeDictionarySpeech = utterance;
    const chinese = utterance.lang === 'zh-CN';
    let lastWord = -1;

    function finish(stalled) {
      if (activeDictionarySpeech !== utterance) return;
      global.clearTimeout(dictionarySpeechTimer);
      activeDictionarySpeech = null;
      // The browser only has the active utterance. A stalled one can be canceled
      // without flushing the rest of the lesson, article or repetitions.
      if (stalled) global.speechSynthesis.cancel();
      scheduleDictionarySpeech(stalled ? speechCancelDelay : 0);
    }

    function watch(delay) {
      global.clearTimeout(dictionarySpeechTimer);
      dictionarySpeechTimer = global.setTimeout(function () { finish(true); }, delay);
    }

    utterance.onstart = function () {
      if (activeDictionarySpeech !== utterance) return;
      // Some voices do not emit word boundaries. Allow the estimated duration
      // of the entire utterance until the browser reports word-level progress.
      const msPerCharacter = chinese ? 350 : 140;
      watch(Math.max(4000, 2000 + utterance.text.length * msPerCharacter / utterance.rate));
    };
    utterance.onboundary = function (event) {
      if (activeDictionarySpeech !== utterance || event.name !== 'word' || event.charIndex <= lastWord) return;
      lastWord = event.charIndex;
      watch((chinese ? 2800 : 1800) / utterance.rate);
    };
    utterance.onend = utterance.onerror = function () { finish(false); };
    watch(6000);
    global.speechSynthesis.speak(utterance);
  }

  function speakDictionaryWord(bytes, rate, volume, format, newQuestion, american) {
    if (!speechPrimed || document.hidden || !canAcceptKey() || !BBK.isDictionarySystem(currentRom.id)) return;
    if (newQuestion) stopDictionarySpeech();
    const dialogue = format === 1;
    const passage = format === 2;
    const limit = dialogue || passage ? 32 : 6;
    const available = limit - dictionarySpeechQueue.length - Number(!!activeDictionarySpeech);
    if (available <= 0) return;
    // The Longman firmware inserts syllable breaks, a leading * or # and
    // homograph numbers in its English headwords.
    const raw = passage ? new TextDecoder('gb18030').decode(bytes) : String.fromCharCode.apply(null, bytes);
    const word = dialogue
      ? raw.replace(/([\x00-\x1f])[\x80-\xff]+/g, '$1').replace(/-[\x00-\x1f]+(?=[a-z])/gi, '')
        .replace(/'[\x00-\x20]+(?=(?:s|m|re|ve|d|ll|t)\b)/gi, "'")
        .replace(/[\x00-\x20\x7f]+/g, ' ').replace(/\s+([.,!?;:])/g, '$1').replace(/\.{2,}/g, '.').trim()
      : passage ? raw.replace(/[\x00-\x09\x0b-\x0c\x0e-\x20\ufffd]+/g, ' ').trim()
        : raw.split(',')[0].replace(/=|^[*#]|\d+$/g, '').trim();
    // 朗文一万 includes headwords such as "911 candidate".
    if (!(passage ? /\p{L}/u : dialogue ? /^[A-Za-z0-9][ -~]*$/ : /^[A-Za-z0-9][A-Za-z0-9 .'-]*$/).test(word)) return;

    // Keep long articles in short utterances and split at a word or punctuation when possible.
    const chunks = passage
      ? word.split(/[\r\n]+/).flatMap(line => line.trim().match(/.{1,160}(?:\s|[。！？.!?]|$)|.{1,160}/gu) || [])
      : [word];
    const voices = global.speechSynthesis.getVoices();
    for (const chunk of chunks.slice(0, available)) {
      const utterance = new global.SpeechSynthesisUtterance(chunk);
      const chinese = passage && /\p{Script=Han}/u.test(chunk);
      utterance.lang = chinese ? 'zh-CN' : american ? 'en-US' : 'en-GB';
      utterance.rate = rate;
      utterance.volume = Math.min(1, volume);
      const localVoices = voices.filter(voice => voice.localService && voice.lang === utterance.lang);
      // macOS lists effect voices alongside regular voices for the same locale.
      utterance.voice = localVoices.find(voice => voice.default) ||
        localVoices.find(voice => !effectVoices.test(voice.name)) || null;
      dictionarySpeechQueue.push(utterance);
    }
    playNextDictionarySpeech();
  }

  function sendEmulatorKey(key, { native = false, nextKey } = {}) {
    if (BBK.isDictionarySystem(currentRom.id)) {
      unlockSpeaker();
      if (key === KEY_SPK) key = KEY_0;
      if (key === KEY_0 || key === KEY_9 || key === KEY_LEFT || key === KEY_RIGHT) {
        stopDictionarySpeech();
        primeDictionarySpeech();
      }
      if (key === KEY_ENTER) primeDictionarySpeech();
      if (key === KEY_EXIT || key === KEY_HOME_MENU) stopDictionarySpeech();
    }
    checkpointBeforeInput();
    // wasm 的输入队列逐帧投递，让固件先处理修饰键，再处理方向键。
    // 拟真键盘已经是 4988 的原始键码，不能把它的 Shift 当成 PC 的 Delete。
    let keys;
    if (nextKey !== undefined) keys = [key, nextKey];
    else if (native) keys = [key];
    else keys = BBK.gameKeySequence(key, currentRomFingerprint);
    keys.forEach(function (nativeKey) {
      Module._web_keydown(nativeKey);
    });
  }

  function launchHome() {
    const request = picker.request = { fromPicker: true };
    const mode = BBK.decideHomeLaunch({ exited: exited, started: started });
    if (mode === 'pending-reload') {
      setPickerBusy(true, '切换中…');
      writeLS('pendingRomId', BBK.HOME_ROM_ID);
      writeLS('pendingRomName', BBK.HOME_ROM.name);
      location.reload();
      return;
    }
    if (mode === 'start') {
      setPickerBusy(true, '正在启动…');
      ensureModule().then(function () {
        if (request === picker.request) return loadHomeSystem(request);
      }).then(function (loaded) {
        if (!loaded || request !== picker.request) return;
        setPickerBusy(false);
        closePicker();
      }).catch(function () { if (request === picker.request) setPickerBusy(false); });
      return;
    }
    // autosave-reload：运行游戏中切换回词典
    setPickerBusy(true, '切换中…');
    saveBeforeSwitch().then(persistNativeSave).then(function (saved) {
      if (request !== picker.request) return;
      if (saved === false) {
        setPickerBusy(false);
        setGameError(nativeSaveGuard?.conflict ? SAVE_CONFLICT : '当前资料尚未保存，请稍后再试。');
        return;
      }
      setCurrentRom(BBK.HOME_ROM_ID, BBK.HOME_ROM.name);
      location.reload();
    }).catch(function (err) {
      if (request !== picker.request) return;
      setPickerBusy(false);
      setGameError(err.message);
    });
  }

  function useSelectedGame() {
    const game = selectedGame();
    if (!game) return;
    const id = game.id;
    if (id === BBK.HOME_ROM_ID) { launchHome(); return; }
    const request = picker.request = { fromPicker: true };
    const name = game.name || id;
    if (exited) {
      writeLS('pendingRomId', id);
      writeLS('pendingRomName', name);
      location.reload();
      return;
    }
    setGameError('');
    setPickerBusy(true, '游戏载入中…');
    gamePickerUse.disabled = true;

    const romPromise = fetch('roms/' + encodeURIComponent(id) + '.gam')
      .then(function (r) { if (!r.ok) throw new Error('ROM 下载失败'); return r.arrayBuffer(); });
    Promise.all([romPromise, ensureModule()])
      .then(function (results) {
        if (request !== picker.request) return;
        const buf = results[0];
        return loadGame(buf, name, id, { isReload: false }, request);
      })
      .then(function (loaded) {
        if (!loaded || request !== picker.request) return;
        setPickerBusy(false);
        closePicker();
      })
      .catch(function (err) {
        if (request !== picker.request) return;
        setPickerBusy(false);
        updateSelection();
        setGameError(err.message || '游戏载入失败，请检查网络后重试。');
      });
  }

  /* ---------- Dialog open/close + focus ---------- */
  const guide = global.BBKFmjGuide?.bind(function () {
    clearPressedKeys();
    pauseEmulator();
  }, function () {
    navigatingPageControls = false;
    resumeEmulator();
  });

  function openPicker() {
    pauseEmulator();
    setPickerBusy(false);
    setGameError('');
    composing = false;
    picker.query = '';
    if (gamePickerSearch) gamePickerSearch.value = '';
    if (picker.games.length) {
      picker.selectedId = picker.games.some(function (g) { return g.id === currentRom.id; })
        ? currentRom.id : '';
      applyFilter();
    }
    picker.opener = document.activeElement;
    gamePicker.hidden = false;
    gamePickerOpen.setAttribute('aria-expanded', 'true');
    document.body.classList.add('dialog-open');
    /* 不自动聚焦搜索框：移动端一打开 picker 就弹软键盘会遮挡游戏列表。
       焦点落到对话框容器（tabindex=-1），保留 dialog 焦点管理；键盘用户按 Tab 即进入搜索框。 */
    gamePicker.querySelector('.game-picker-dialog').focus();
  }
  function closePicker() {
    if (picker.request?.fromPicker) picker.request = null;
    gamePicker.hidden = true;
    gamePickerOpen.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('dialog-open');
    if (picker.opener && picker.opener.focus) picker.opener.focus();
    navigatingPageControls = false;
    resumeEmulator();
  }

  /* ---------- Save manager: status messages ---------- */
  function setSaveMsg(type, msg) {
    saveManagerErr.textContent = type === 'error' ? msg : '';
    saveManagerErr.hidden = type !== 'error' || !msg;
    saveManagerStat.textContent = type === 'status' ? msg : '';
    saveManagerStat.hidden = type !== 'status' || !msg;
  }

  /* ---------- Save manager: slot rendering ---------- */
  function makeSlotBtn(label, action, slot, className, disabled) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.dataset.saveAction = action;
    b.dataset.slot = String(slot);
    b.textContent = label;
    b.disabled = !!disabled;
    return b;
  }

  function makeSlotActions(slot, hasSave) {
    const actions = document.createElement('div');
    actions.className = 'save-slot-actions';
    actions.appendChild(makeSlotBtn('保存', 'save', slot,
      'slot-action' + (hasSave ? '' : ' slot-action-primary'), false));
    actions.appendChild(makeSlotBtn('读取', 'load', slot,
      'slot-action' + (hasSave ? ' slot-action-primary' : ''), !hasSave));
    return actions;
  }

  function makeSlotMore(slot, hasSave) {
    const more = document.createElement('details');
    const moreToggle = document.createElement('summary');
    const menu = document.createElement('div');
    more.className = 'slot-more';
    moreToggle.className = 'slot-more-toggle';
    moreToggle.setAttribute('aria-label', '存档槽 ' + (slot + 1) + ' 的更多操作');
    moreToggle.textContent = '•••';
    menu.className = 'slot-more-menu';
    menu.appendChild(makeSlotBtn('导入备份', 'import', slot, 'slot-menu-action', false));
    menu.appendChild(makeSlotBtn('导出备份', 'export', slot, 'slot-menu-action', !hasSave));
    more.appendChild(moreToggle);
    more.appendChild(menu);
    return more;
  }

  function fmtSize(b64) {
    const bytes = Math.floor(b64.length * 3 / 4);
    return (bytes / 1024).toFixed(0) + ' KB';
  }

  function renderSaveSlots() {
    saveGameName.textContent = currentRom.name || '尚未选择游戏';
    const frag = document.createDocumentFragment();
    saveSlotList.textContent = '';
    for (let slot = 0; slot < 3; slot += 1) {
      const record = readSlot(slot);
      const data = record?.data;
      const ts = record?.savedAt;
      const card = document.createElement('article');
      const num = document.createElement('span');
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      const detail = document.createElement('small');
      const screenshot = record?.screenshot;
      card.className = 'save-slot-card' + (record ? ' has-save' : '');
      num.className = 'save-slot-number';
      num.textContent = String(slot + 1).padStart(2, '0');
      copy.className = 'save-slot-copy';
      title.textContent = '存档槽 ' + (slot + 1);
      detail.textContent = record?.invalid ? '存档数据损坏' : data
        ? '已有存档 · ' + fmtSize(data) + (ts ? ' · ' + new Date(Number(ts)).toLocaleString('zh-CN', {hour12:false}) : '')
        : '空档案';
      copy.appendChild(title);
      copy.appendChild(detail);
      card.appendChild(num);
      card.appendChild(copy);
      card.appendChild(makeSlotMore(slot, !!data));
      if (screenshot) {
        const preview = document.createElement('img');
        preview.className = 'save-slot-preview';
        preview.src = screenshot;
        preview.alt = '存档槽 ' + (slot + 1) + ' 的画面预览';
        preview.width = 159;
        preview.height = 96;
        card.appendChild(preview);
      }
      card.appendChild(makeSlotActions(slot, !!data));
      frag.appendChild(card);
    }
    saveSlotList.appendChild(frag);
  }

  /* ---------- Save manager: slot actions ---------- */
  // 读档时画布仍停在读档前。首次重绘前使用原槽截图，无图时留空。
  let pendingScreenPreview = '';
  function captureScreenPreview() {
    if (!started || exited || !canvas.width || !canvas.height) return '';
    if (pendingScreenPreview !== null) return pendingScreenPreview;
    try {
      const screenshot = canvas.toDataURL('image/png');
      return BBK.isValidScreenshotDataUrl(screenshot) ? screenshot : '';
    } catch (err) {
      console.warn('Save screenshot capture failed:', err);
      return '';
    }
  }

  function saveToSlot(slot) {
    const cap = captureState();
    if (!cap) { setSaveMsg('error', '没有可保存的游戏进度。'); return; }
    try {
      if (!writeSlot(slot, cap.b64, captureScreenPreview(), currentRomFingerprint)) return;
      renderSaveSlots();
      setSaveMsg('status', '当前进度已保存到槽位 ' + (slot + 1) + '。');
    } catch (err) {
      setSaveMsg('error', err.message);
    }
  }

  function loadFromSlot(slot) {
    const record = readSlot(slot);
    if (!record) return;
    if (record.romFingerprint && record.romFingerprint !== currentRomFingerprint) {
      setSaveMsg('error', '存档与当前游戏版本不匹配，请使用原版本读取。');
      return;
    }
    if (gameLoaded && currentRom.id === nativeSaveRomId && !record.invalid && restoreState(record, true)) {
      pendingScreenPreview = record.screenshot || '';
      setSaveMsg('status', '已读取槽位 ' + (slot + 1) + ' 的存档。');
    } else {
      setSaveMsg('error', '读取失败：设备未运行或存档数据损坏。');
    }
  }

  function safeFilePart(value) {
    return String(value || 'game').replace(/[^0-9A-Za-z㐀-鿿_-]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
  }

  function exportSlot(slot) {
    const record = readSlot(slot);
    if (!record) return;
    try {
      const payload = BBK.buildSavePayload(
        currentRom.id,
        record.romName || currentRom.name,
        slot,
        record.data,
        undefined,
        record.screenshot,
        record.romFingerprint
      );
      if (record.checksum !== undefined && payload.checksum !== record.checksum) {
        throw new Error('存档校验失败，无法导出。');
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'bbk-' + safeFilePart(currentRom.name) + '-save-' + (slot + 1) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setSaveMsg('status', '槽位 ' + (slot + 1) + ' 已导出。');
    } catch (e) {
      setSaveMsg('error', e && e.message ? e.message : '导出失败。');
    }
  }

  let importSlotTarget = null;
  function chooseImport(slot) {
    importSlotTarget = { slot, romId: currentRom.id, session: nativeSaveSession };
    setSaveMsg('', '');
    saveInput.value = '';
    saveInput.click();
  }

  function importSaveFile(file) {
    if (!file || importSlotTarget === null) return;
    const target = importSlotTarget;
    file.text().then(function (src) {
      if (target !== importSlotTarget || target.session !== nativeSaveSession || target.romId !== currentRom.id) return;
      const parsed = BBK.parseSavePayload(src, target.romId);
      if (!parsed.ok) throw new Error(parsed.error);
      if (!Module || !gameLoaded || !BBK.decodeSnapshot(parsed.payload, Module._web_save_size(), currentRomFingerprint)) {
        throw new Error('备份数据损坏或与当前游戏版本不匹配，原存档已保留。');
      }
      const { data, screenshot, romFingerprint } = parsed.payload;
      if (!writeSlot(target.slot, data, screenshot, romFingerprint, true)) return;
      renderSaveSlots();
      setSaveMsg('status', '备份已导入到槽位 ' + (target.slot + 1) + '。');
    }).catch(function (e) {
      if (target === importSlotTarget) setSaveMsg('error', e && e.message ? e.message : '导入失败。');
    }).finally(function () { if (target === importSlotTarget) importSlotTarget = null; });
  }

  /* ---------- Save manager: dialog open/close ---------- */
  function openSaveManager() {
    if (!currentRom.id) return;
    pauseEmulator();
    picker.opener = document.activeElement;
    setSaveMsg('', '');
    renderSaveSlots();
    saveManager.hidden = false;
    saveManagerOpen.setAttribute('aria-expanded', 'true');
    document.body.classList.add('dialog-open');
    saveManagerClose.focus();
  }
  function closeSaveManager() {
    saveManager.hidden = true;
    saveManagerOpen.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('dialog-open');
    importSlotTarget = null;
    if (picker.opener && picker.opener.focus) picker.opener.focus();
    navigatingPageControls = false;
    resumeEmulator();
  }

  /* ---------- Canvas rendering ----------
     wasm 直接维护紧凑 RGBA 帧缓冲；ImageData 引用同一块内存，正常帧不再复制 61KB。
     若 wasm memory 因增长而换 buffer，只重建一次视图。 */
  let fbW = 0;
  let fbH = 0;
  let screenImg = null;
  let screenHeapBuffer = null;

  function render() {
    const ptr = Module._web_get_framebuffer_rgba();
    if (!screenImg || screenHeapBuffer !== Module.HEAPU8.buffer) {
      screenHeapBuffer = Module.HEAPU8.buffer;
      screenImg = new ImageData(
        new Uint8ClampedArray(screenHeapBuffer, ptr, fbW * fbH * 4),
        fbW,
        fbH
      );
    }
    ctx.putImageData(screenImg, 0, 0);
    pendingScreenPreview = null;
  }

  function dialogIsOpen() {
    return !gamePicker.hidden || !saveManager.hidden || !!guide?.open;
  }

  function pauseEmulator() {
    stopDictionarySpeech();
    stopSpeaker();
    if (!running) return;
    running = false;
    cancelEmulatorFrame();
  }

  function scheduleEmulatorFrame() {
    backgroundFrame = BBK.isDictionarySystem(nativeSaveRomId) && document.hidden;
    animId = backgroundFrame
      ? global.setTimeout(function () { frame(global.performance.now()); }, 100)
      : requestAnimationFrame(frame);
  }

  function cancelEmulatorFrame() {
    if (!animId) return;
    if (backgroundFrame) global.clearTimeout(animId);
    else cancelAnimationFrame(animId);
    animId = 0;
  }

  let dictionaryClockReady = false;
  let lastDictionaryClockTick = 0;

  function localClockSeconds(timestamp) {
    const date = new Date(timestamp);
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(),
      date.getHours(), date.getMinutes(), date.getSeconds()) / 1000);
  }

  function dictionaryClockOffset(timestamp) {
    const clock = Module._web_get_clock();
    if (!clock) return null;
    const packedDay = Math.floor(clock / 86400);
    const year = Math.floor(packedDay / 512);
    const day = packedDay % 512;
    return Date.UTC(year, 0, 1) / 1000 + day * 86400 + clock % 86400 -
      localClockSeconds(timestamp);
  }

  function setDictionaryClock(timestamp, offset) {
    const seconds = localClockSeconds(timestamp) + offset;
    const year = new Date(seconds * 1000).getUTCFullYear();
    const day = Math.floor((seconds - Date.UTC(year, 0, 1) / 1000) / 86400) + 1;
    return !!Module._web_set_clock(year, day, ((seconds % 86400) + 86400) % 86400);
  }

  function advanceDictionaryClock(now) {
    if (!dictionaryClockReady) {
      const offset = Number(readLS(DICTIONARY_CLOCK_KEY));
      dictionaryClockReady = (offset && Number.isSafeInteger(offset) && setDictionaryClock(now, offset)) ||
        setDictionaryClock(now, 0);
      lastDictionaryClockTick = now - now % 1000;
      return;
    }
    if (now < lastDictionaryClockTick) lastDictionaryClockTick = now;
    const seconds = Math.floor((now - lastDictionaryClockTick) / 1000);
    if (seconds <= 0) return;
    if (seconds > 86400) {
      // 跳过离线多日的历史闹钟，直接把时钟拨到当前时间。
      const offset = dictionaryClockOffset(lastDictionaryClockTick);
      if (offset !== null) setDictionaryClock(now, offset);
      lastDictionaryClockTick = now - now % 1000;
    } else {
      Module._web_tick_rtc(seconds);
      lastDictionaryClockTick += seconds * 1000;
    }
  }

  function saveDictionaryClock() {
    if (!dictionaryClockReady || nativeSaveResetPending || nativeSaveGuard?.conflict ||
        !BBK.isDictionarySystem(nativeSaveRomId)) return;
    const now = Date.now();
    advanceDictionaryClock(now);
    const offset = dictionaryClockOffset(now);
    if (offset !== null) writeLS(DICTIONARY_CLOCK_KEY, String(offset));
  }

  function resumeEmulator() {
    if (!started || exited || (deviceAsleep && !BBK.isDictionarySystem(nativeSaveRomId)) || running || dialogIsOpen()) return;
    lastFrameTs = 0;
    frameAcc = 0;
    running = true;
    scheduleEmulatorFrame();
  }

  /* ---------- Power on: show canvas + start the frame loop ---------- */
  function startEmulator() {
    if (started) return;
    started = true;
    fbW = Module._web_get_fb_width();
    fbH = Module._web_get_fb_height();
    canvas.width  = fbW;
    canvas.height = fbH;
    placeholder.classList.remove('show');
    canvas.classList.add('show');
    resumeEmulator();
  }

  function showDevicePowerState(asleep) {
    deviceAsleep = asleep;
    wrapper.classList.toggle('is-asleep', asleep);
    devicePowerStatus.textContent = asleep ? '设备已关机，按开关继续' : '设备已开机';
    clearPressedKeys();
    if (asleep) stopDictionarySpeech();
  }

  function toggleDevicePower() {
    if (dialogIsOpen() || powerStarting) return;
    if (exited) { location.reload(); return; }
    if (!started) {
      unlockSpeaker();
      powerStarting = true;
      const request = picker.request = {};
      ensureModule().then(function() {
        if (request === picker.request) return loadHomeSystem(request);
      }).catch(function() {}).finally(function() { powerStarting = false; });
      return;
    }
    if (BBK.isDictionarySystem(nativeSaveRomId)) {
      unlockSpeaker();
      Module._web_keydown(KEY_ON_OFF);
      return;
    }
    showDevicePowerState(!deviceAsleep);
    if (deviceAsleep) {
      pauseEmulator();
      handleAutoSave();
    } else {
      resumeEmulator();
    }
  }

  function resetDevice() {
    if (dialogIsOpen()) return;
    if (BBK.saveManagerEnabledFor(currentRom.id)) {
      resetCurrentGame();
    } else if (global.confirm('重新启动电子词典？')) {
      location.reload();
    }
  }

  /* ---------- Main loop ----------
     固定 60fps 逻辑步进：按墙钟时间累积，每满 1000/60 ms 才调一次 web_run_frame，
     与 requestAnimationFrame 的显示器刷新率解耦（否则 120Hz 屏会跑成约 2 倍速）。
     仅在 wasm 报告 LCD RAM 变化时提交 canvas。 */
  let lastFrameTs = 0;
  let lastRtcTs = 0;
  let frameAcc = 0;
  function frame(ts) {
    if (!running || !started) return;
    const dictionarySystem = BBK.isDictionarySystem(nativeSaveRomId);
    let frameChanged = false;
    try {
      if (dictionarySystem) {
        advanceDictionaryClock(Date.now());
      } else {
        if (!lastRtcTs || ts < lastRtcTs) lastRtcTs = ts;
        const rtcSeconds = Math.min(86400, Math.floor((ts - lastRtcTs) / 1000));
        if (rtcSeconds > 0) {
          Module._web_tick_rtc(rtcSeconds);
          lastRtcTs += rtcSeconds * 1000;
        }
      }
      if (!lastFrameTs) lastFrameTs = ts;
      const plan = planLogicSteps(ts - lastFrameTs, frameAcc, { speed: speedRate });
      lastFrameTs = ts;
      frameAcc = plan.acc;
      for (let i = 0; i < plan.steps; i += 1) {
        frameChanged = !!Module._web_run_frame() || frameChanged;
      }
    } catch (e) {
      if (e && e.name === 'ExitStatus' && e.status === 0) {
        fatalError('设备已关机', '模拟器已停止运行，点击下方按钮重新开机。');
      } else {
        fatalError('运行出错', (e && e.message) ? String(e.message) : String(e));
      }
      return;
    }
    if (dictionarySystem) {
      const asleep = !!Module._web_device_asleep();
      if (asleep !== deviceAsleep) {
        showDevicePowerState(asleep);
        if (asleep) handleAutoSave();
      }
    }
    scheduleNativeSaveIfDirty();
    // 高刷空步进和 LCD RAM 未变化时都不触碰 canvas。
    if (frameChanged) {
      render();
      if (recoveryHasRendered || recoveryNeedsInitialCheckpoint) {
        recoveryCheckpointReady = true;
      }
      recoveryHasRendered = true;
      recoveryNeedsInitialCheckpoint = false;
    }
    scheduleEmulatorFrame();
  }

  /* ---------- Fatal error / power-off: stop the loop and surface in the UI ---------- */
  function fatalError(title, detail) {
    if (exited) return;
    stopDictionarySpeech();
    stopSpeaker();
    flushRecoveryCheckpoints();
    persistNativeSave();
    exited = true;
    running = false;
    started = false;
    cancelEmulatorFrame();
    canvas.classList.remove('show');
    errorTitle.textContent = title;
    errorDetail.textContent = detail;
    errorOverlay.classList.add('show');
  }

  /* ---------- Native game save RAM ---------- */
  function captureNativeSave() {
    if (exited || !gameLoaded || !Module || !nativeSaveRomId) return null;
    const revision = Module._web_save_ram_revision() >>> 0;
    if (revision === nativeSavePersistedRevision) return null;
    const size = Module._web_save_ram_size();
    const ptr = Module._malloc(size);
    let bytes;
    try {
      Module._web_save_ram(ptr);
      bytes = new Uint8Array(Module.HEAPU8.buffer, ptr, size).slice();
    } finally {
      Module._free(ptr);
    }
    return {
      romId: nativeSaveRomId,
      session: nativeSaveSession,
      revision: revision,
      bytes: bytes
    };
  }

  function persistNativeSave() {
    /* 恢复出厂流程进行中（或已完成待刷新）：不再把内存中的 Flash 写回存储。 */
    if (nativeSaveResetPending) return nativeSaveWriteChain;
    const guard = nativeSaveGuard;
    if (guard?.conflict) return Promise.resolve(false);
    const cap = captureNativeSave();
    if (!cap) return nativeSaveWriteChain;
    const updatedAt = Date.now();
    // 两份记录必须共享采集时刻和同毫秒内的顺序，排队后写入的旧记录不能反超。
    const sequence = ++nativeSaveMirrorSequence;
    // 写入期间跳过同一会话的同一版 Flash，不在重试记录中保留 2 MiB 的快照。
    const attempt = { session: cap.session, revision: cap.revision, retryAt: Infinity };
    nativeSaveAttempt = attempt;
    const mirrorToken = guard.writer + ':' + sequence;
    const mirrored = writeNativeSaveFallback(cap.romId, cap.bytes, updatedAt, sequence, mirrorToken, guard);
    if (mirrored) nativeSavePersistedRevision = cap.revision;
    nativeSaveWriteChain = nativeSaveWriteChain
      .catch(function () {})
      .then(function () { return writeNativeSaveRecord(cap.romId, cap.bytes, updatedAt, sequence, guard, mirrorToken); })
      .then(function (written) {
        if (mirrored && (written || guard.conflict)) removeNativeSaveFallback(cap.romId, mirrorToken);
        if (guard.conflict) {
          if (guard === nativeSaveGuard) reportNativeSaveConflict();
          return false;
        }
        if (nativeSaveAttempt === attempt && nativeSaveSession === cap.session) {
          if (written || mirrored) {
            nativeSavePersistedRevision = cap.revision;
            nativeSaveAttempt = null;
          } else {
            // 两处都不可写时延后自动重试。新进度、切换游戏和离开页面仍立即保存。
            attempt.retryAt = Date.now() + 5000;
          }
        }
        return written || mirrored;
      });
    return nativeSaveWriteChain;
  }

  function scheduleNativeSaveIfDirty() {
    if (exited || !gameLoaded || !Module || !nativeSaveRomId || nativeSaveGuard?.conflict) return;
    const revision = Module._web_save_ram_revision() >>> 0;
    if (revision === nativeSavePersistedRevision) return;
    if (nativeSaveAttempt?.session === nativeSaveSession && nativeSaveAttempt.revision === revision &&
        Date.now() < nativeSaveAttempt.retryAt) return;
    persistNativeSave();
  }

  const SAVE_CONFLICT = '其他页面已更新资料，本页已停止保存。请刷新后再操作。';

  function reportNativeSaveConflict() {
    setGameError(SAVE_CONFLICT, gameDropError);
    resetGameBtn.disabled = true;
    if (BBK.isDictionarySystem(nativeSaveRomId)) {
      setGameError(SAVE_CONFLICT, dictionaryFileStatus);
      dictionaryFileButton.disabled = true;
    }
  }

  function readNativeSave(romId, expected = BBK.isDictionarySystem(romId) ? 0x200000 : 0x14000) {
    return nativeSaveWriteChain.catch(function () {}).then(function () {
      return readNativeSaveRecord(romId);
    }).then(function (indexedRecord) {
      const fallback = readNativeSaveFallback(romId);
      const guard = {
        writer: Date.now() + '-' + Math.random().toString(36).slice(2),
        committed: nativeSaveVersion(indexedRecord),
        mirror: nativeSaveVersion(fallback),
        conflict: false
      };
      let record = indexedRecord;
      if (fallback) {
        // 若页面在事务完成前关闭，镜像只能接续它读过的版本或本页在排队时
        // 刚提交的中间版本。其他页面的陈旧镜像不能凭较新的时间戳胜出。
        const time = indexedRecord?.updatedAt || 0;
        const newer = fallback.base === undefined
          ? !indexedRecord || fallback.updatedAt > time ||
            (fallback.updatedAt === time && fallback.sequence >= (indexedRecord.sequence || 0))
          : fallback.base === guard.committed || fallback.loadedMirror === guard.committed ||
            (fallback.writer === indexedRecord?.writer && fallback.sequence > indexedRecord?.sequence);
        if (!global.indexedDB || newer) {
          record = fallback;
          guard.loadedMirror = fallback.token;
          if (!global.indexedDB && fallback.base) guard.committed = fallback.base;
        }
      }
      // 在切换 ROM、改动当前设备前检查长度，损坏的记录也不能当作空档。
      const bytes = !record ? null : typeof record.data === 'string'
        ? BBK.base64ToBytes(record.data) : new Uint8Array(record.data);
      if (bytes && bytes.length !== expected) throw new Error('原生存档长度异常');
      return { romId, bytes, guard };
    }).catch(function (err) {
      console.warn('Native save read failed:', err);
      throw new Error('读取本地资料失败，已保留原有资料。请重试。');
    });
  }

  function restoreNativeSave(record) {
    nativeSaveGuard = record?.guard;
    if (!record?.bytes || record.romId !== nativeSaveRomId) return;
    const bytes = record.bytes;
    const ptr = Module._malloc(bytes.length);
    try {
      Module.HEAPU8.set(bytes, ptr);
      if (!Module._web_load_save_ram(ptr, bytes.length)) throw new Error('恢复本地资料失败。');
      nativeSavePersistedRevision = 0;
    } finally {
      Module._free(ptr);
    }
  }

  function loadHomeSystem(request) {
    if (exited) return Promise.resolve(false);
    return readNativeSave(BBK.HOME_ROM_ID).then(function (record) {
      if (request !== picker.request || exited) return false;
      currentRomData = null;
      currentRomFingerprint = '';
      nativeSaveSession += 1;
      nativeSaveRomId = BBK.HOME_ROM_ID;
      nativeSavePersistedRevision = Module._web_save_ram_revision() >>> 0;
      restoreNativeSave(record);
      setCurrentRom(BBK.HOME_ROM_ID, BBK.HOME_ROM.name);
      gameLoaded = true;
      startEmulator();
      return true;
    }).catch(function (err) {
      if (request !== picker.request) return false;
      setGameError(err.message, request.fromPicker ? gamePickerError : gameDropError);
      if (request.fromPicker) setPickerBusy(false);
      return false;
    });
  }

  /* ---------- Load game from buffer ---------- */
  function loadGame(data, name, romId, snapshots, request) {
    if (exited) return Promise.resolve(false);   /* runtime already torn down — ignore until reload */
    if (!request) request = picker.request = {}; // 显式重置也会取消正在等待的旧请求。
    pauseEmulator();
    saveDictionaryClock();

    // 完成所有异步 I/O 后再替换核心，避免关闭选择器或切换选择后旧请求仍篡改当前游戏。
    const switching = !gameLoaded ? migrateLegacySnapshots(romId)
      : suppressSnapshotAutosave ? Promise.resolve() : saveBeforeSwitch();
    return switching.then(() => persistNativeSave()).then(function (saved) {
      if (request !== picker.request) return;
      if (saved === false) throw new Error(nativeSaveGuard?.conflict ? SAVE_CONFLICT : '当前资料尚未保存，请稍后再试。');
      return Promise.all([readNativeSave(romId), readSnapshotArchive(romId)]);
    }).then(function (records) {
      if (request !== picker.request || exited) return false;
      const [record, archive] = records;
      if (snapshotSession && !ownsSnapshots(currentRom.id)) throw new Error(SNAPSHOT_CONFLICT);
      const resume = snapshots && readResumeSnapshots(romId, snapshots.isReload, archive);
      const size = data.byteLength;
      const now = new Date();
      const ptr = Module._malloc(size);
      if (!ptr) throw new Error('载入游戏时内存不足。');
      let loaded = false;
      try {
        Module.HEAPU8.set(new Uint8Array(data), ptr);
        loaded = !!Module._web_start_game(ptr, size, now.getSeconds());
      } finally {
        Module._free(ptr);
      }
      if (!loaded) throw new Error('ROM 文件无效或格式不受支持');

      currentRomData = data.slice(0);
      currentRomFingerprint = BBK.romStorageId(new Uint8Array(data));
      // 少量游戏向固件传常数，首次取数时才替换它。恢复续玩快照会清除此请求。
      if (randomStates.get(currentRomFingerprint)?.fixedSeed) Module._web_defer_game_seed(now.getTime() >>> 0);
      if (deviceAsleep) showDevicePowerState(false);

      nativeSaveSession += 1;
      nativeSaveRomId = romId || '';
      nativeSavePersistedRevision = Module._web_save_ram_revision() >>> 0;
      restoreNativeSave(record);
      if (resume) BBK.chooseLaunchSnapshot(resume, restoreState);
      snapshotSession = null;
      if (BBK.shouldAutosave(romId)) {
        const writer = Date.now() + '-' + Math.random().toString(36).slice(2);
        const previous = readLS(ownerKey(romId));
        const claimed = writeLS(ownerKey(romId), writer);
        snapshotSession = { id: romId, writer, archive, previous, claimed };
      }
      setCurrentRom(romId, name);
      if (snapshotSession && !snapshotSession.claimed) setGameError(SNAPSHOT_FAILED, gameDropError);
      gameLoaded = true;
      resetRecoveryTracking(nativeSaveRomId);
      startEmulator();
      resumeEmulator();
      console.log('Loaded game:', name, '(' + (size / 1024).toFixed(1) + ' KB)');
      return true;
    }).catch(function (err) {
      if (request === picker.request) resumeEmulator();
      throw err;
    });
  }

  /* ---------- Save/Load state (via wasm _web_save / _web_load) ---------- */
  function captureStateBytes() {
    if (exited || !gameLoaded || !Module) return null;
    const size = Module._web_save_size();
    const ptr = Module._malloc(size);
    Module._web_save(ptr);
    const bytes = new Uint8Array(Module.HEAPU8.buffer, ptr, size).slice();
    Module._free(ptr);
    return { bytes: bytes, size: size };
  }

  function captureState() {
    const cap = captureStateBytes();
    return cap ? { b64: BBK.bytesToBase64(cap.bytes), size: cap.size } : null;
  }

  function restoreState(snapshot, manual = false) {
    if (exited || !Module) return false;
    const bytes = BBK.decodeSnapshot(snapshot, Module._web_save_size(), currentRomFingerprint);
    if (!bytes) return false;
    const deferSeed = manual && BBK.reseedGameSnapshot(bytes, currentRomFingerprint);
    const ptr = Module._malloc(bytes.byteLength);
    try {
      Module.HEAPU8.set(bytes, ptr);
      if (!Module._web_load(ptr, bytes.byteLength)) return false;
      if (deferSeed) Module._web_defer_game_seed(Math.random() * 0x100000000);
      return true;
    } finally {
      Module._free(ptr);
    }
  }

  function readSlot(slot) {
    if (!currentRom.id) return null;
    const key = BBK.slotKey(currentRom.id, slot);
    const raw = readLS(key);
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const { payload } = BBK.parseSavePayload(raw, currentRom.id);
      return payload?.slot === slot && payload.checksum ? payload : { invalid: true };
    }
    // 旧槽只存 Base64，时间和截图另存。无法追溯 ROM 时不补写当前版本的指纹。
    if (!BBK.isValidBase64(raw)) return { invalid: true };
    const screenshot = readLS(BBK.slotScreenshotKey(currentRom.id, slot));
    return {
      data: raw,
      savedAt: Number(readLS(key + '.ts')),
      screenshot: BBK.isValidScreenshotDataUrl(screenshot) ? screenshot : ''
    };
  }
  function writeSlot(slot, b64, screenshot, romFingerprint, imported = false) {
    const key = BBK.slotKey(currentRom.id, slot);
    const keys = [key, key + '.ts', BBK.slotScreenshotKey(currentRom.id, slot)];
    // 列表读取失败可以暂时留空，覆盖前必须确认实际内容，不能把读取失败当作空槽。
    let previous;
    try {
      previous = keys.map(function (k) { return localStorage.getItem(k); });
    } catch (err) {
      throw new Error('无法读取原存档，已停止写入。请重试。');
    }
    if (previous[0]) {
      const prefix = imported ? '用导入的备份覆盖' : '覆盖';
      if (!confirm(prefix + '存档槽 ' + (slot + 1) + ' 的现有存档？')) return false;
      if (keys.some((k, i) => localStorage.getItem(k) !== previous[i]))
        throw new Error('确认期间存档槽已更新，已停止写入。请重新查看存档。');
    }
    // 数据、校验、时间和截图只写一个键。写失败时原值仍在，不能先删除再尝试回滚。
    const record = buildSlotRecord(currentRom.id, currentRom.name, slot, b64, screenshot, romFingerprint);
    record.savedAt = Date.now();
    if (!writeLS(key, JSON.stringify(record))) {
      throw new Error('存档写入失败：浏览器存储空间不足或存储被禁用，请导出备份后重试。');
    }
    // 确认新记录已提交后才清理旧格式的辅助键，清理失败也不影响完整记录。
    for (let i = 1; i < keys.length; i++) if (previous[i] !== null) removeLS(keys[i]);
    return true;
  }

  /* ---------- Event bindings ---------- */
  speedSelect.addEventListener('change', function () {
    setSpeedRate(speedSelect.value, true);
  });

  gamePickerOpen.addEventListener('click', openPicker);
  gamePickerClose.addEventListener('click', closePicker);
  gamePickerUse.addEventListener('click', useSelectedGame);
  gameList.addEventListener('click', function (e) {
    const card = e.target.closest('.rom-card');
    if (!card || !gameList.contains(card)) return;
    if (picker.request?.fromPicker) {
      picker.request = null;
      setPickerBusy(false);
    }
    picker.selectedId = card.dataset.romId || '';
    setGameError('');
    updateSelection();
  });

  if (gamePickerSearch) {
    let filterRaf = 0;
    function scheduleFilter() {
      // 目录到达前也保留已提交的查询，避免覆盖加载中或加载失败的提示。
      picker.query = gamePickerSearch.value.trim().toLowerCase();
      if (!picker.games.length || filterRaf) return;
      filterRaf = requestAnimationFrame(function () {
        filterRaf = 0;
        applyFilter();
      });
    }
    gamePickerSearch.addEventListener('input', function () {
      if (composing) return;
      scheduleFilter();
    });
    gamePickerSearch.addEventListener('compositionstart', function () { composing = true; });
    gamePickerSearch.addEventListener('compositionend', function () {
      composing = false;
      scheduleFilter();
    });
  }

  gamePicker.addEventListener('click', function (e) {
    if (e.target === e.currentTarget) closePicker();
  });
  [gamePickerOpen, gamePicker].forEach(function (el) {
    el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    el.addEventListener('pointerup', function (e) { e.stopPropagation(); });
  });

  saveManagerOpen.addEventListener('click', openSaveManager);
  resetGameBtn.addEventListener('click', handleResetAction);
  saveManagerClose.addEventListener('click', closeSaveManager);
  saveManager.addEventListener('click', function (e) {
    if (e.target === e.currentTarget) closeSaveManager();
  });
  [saveManagerOpen, saveManager].forEach(function (el) {
    el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    el.addEventListener('pointerup', function (e) { e.stopPropagation(); });
  });

  saveSlotList.addEventListener('click', function (e) {
    const moreToggle = e.target.closest('.slot-more-toggle');
    if (moreToggle) {
      const current = moreToggle.parentElement;
      saveSlotList.querySelectorAll('.slot-more[open]').forEach(function (menu) {
        if (menu !== current) menu.removeAttribute('open');
      });
      return;
    }
    const btn = e.target.closest('[data-save-action]');
    if (!btn) {
      saveSlotList.querySelectorAll('.slot-more[open]').forEach(function (menu) {
        menu.removeAttribute('open');
      });
      return;
    }
    const openMenu = btn.closest('.slot-more');
    if (openMenu) openMenu.removeAttribute('open');
    const slot = Number(btn.dataset.slot);
    switch (btn.dataset.saveAction) {
      case 'save':   saveToSlot(slot); break;
      case 'load':   loadFromSlot(slot); break;
      case 'export': exportSlot(slot); break;
      case 'import': chooseImport(slot); break;
    }
  });

  saveInput.addEventListener('change', function () {
    if (saveInput.files.length) importSaveFile(saveInput.files[0]);
  });

  function openLocalGame(file, fromPicker) {
    const errorTarget = fromPicker ? gamePickerError : gameDropError;
    if (exited) { setGameError('设备已关机，请重新开机后再导入。', errorTarget); return; }
    // 与核心 valid_game 的容量限制保持一致，避免为过大的拖入文件分配 WASM 内存。
    if (file.size === 0 || file.size > 0x1e0000) {
      setGameError('文件为空或超出词典容量。', errorTarget);
      return;
    }
    const request = picker.request = { fromPicker };
    setGameError('', errorTarget);
    if (fromPicker) setPickerBusy(true, '正在启动…');
    return Promise.all([file.arrayBuffer(), ensureModule()]).then(function ([data]) {
      if (request !== picker.request) return;
      return loadGame(data, file.name.replace(/\.gam$/i, ''), BBK.romStorageId(data), null, request);
    }).then(function (loaded) {
      if (loaded && request === picker.request && fromPicker) {
        setPickerBusy(false);
        closePicker();
      }
    }).catch(function (err) {
      if (request !== picker.request) return;
      if (fromPicker) setPickerBusy(false);
      setGameError(err.message || '游戏载入失败。', errorTarget);
    });
  }

  fileInput.addEventListener('change', function () {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (file) openLocalGame(file, true);
  });

  let dictionaryImportPending = false;
  let gbkIndexPromise = null;

  function loadGbkIndex() {
    if (!gbkIndexPromise) gbkIndexPromise = new Promise(function(resolve, reject) {
      const script = document.createElement('script');
      script.src = '../js/encoding-indexes.js';
      script.onload = function() { resolve(global['encoding-indexes'].gb18030); };
      script.onerror = function() {
        gbkIndexPromise = null;
        reject(new Error('中文字库编码表读取失败。'));
      };
      document.head.appendChild(script);
    });
    return gbkIndexPromise;
  }

  async function dictionaryFileBytes(file) {
    if (!/\.(gam|txt)$/i.test(file.name)) throw new Error('请选择 .gam 游戏或 .txt 电子图书。');
    if (!file.size || file.size > 0x1e0000) throw new Error('文件为空或超出词典容量。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.gam$/i.test(file.name)) {
      if (bytes[0] !== 0x47 || bytes[1] !== 0x41 || bytes[2] !== 0x4d || bytes[3] !== 0)
        throw new Error('请选择朗文 4988 支持的 .gam 游戏。');
      return bytes;
    }
    if (bytes[0] === 0x54 && bytes[1] === 0x58 && bytes[2] === 0x54 && bytes[3] === 0) return bytes;
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (err) {
      try {
        text = new TextDecoder('gbk', { fatal: true }).decode(bytes);
      } catch (err) {
        throw new Error('请使用 UTF-8 或 GBK 编码的纯文本文件。');
      }
    }
    const title = file.name.slice(0, -4);
    const index = /[^\x00-\x7f]/.test(title) || /[^\x00-\x7f]/.test(text) ? await loadGbkIndex() : null;
    return BBK.makeDictionaryBook(title, text, index);
  }

  async function importDictionaryFile(file) {
    if (dictionaryImportPending || nativeSaveGuard?.conflict) return;
    const session = nativeSaveSession;
    if (exited || !started || !gameLoaded || nativeSaveResetPending ||
        !BBK.isDictionarySystem(nativeSaveRomId)) return;
    dictionaryImportPending = true;
    dictionaryFileButton.disabled = true;
    dictionaryFileStatus.textContent = '正在传入词典…';
    dictionaryFileStatus.hidden = false;
    try {
      const bytes = await dictionaryFileBytes(file);
      if (nativeSaveSession !== session || exited || nativeSaveResetPending || nativeSaveGuard?.conflict) return;
      const ptr = Module._malloc(bytes.length);
      if (!ptr) throw new Error('词典内存不足。');
      let result;
      try {
        Module.HEAPU8.set(bytes, ptr);
        result = Module._web_install_file(ptr, bytes.length);
      } finally {
        Module._free(ptr);
      }
      if (result === -1) throw new Error('文件格式无效或超出词典容量。');
      if (result === -2) throw new Error('词典空间不足，可在「存储」里删除旧资料或整理碎片。');
      if (result === -3) throw new Error('词典正在使用存储，请稍后重试。');
      const saved = await persistNativeSave();
      if (nativeSaveSession !== session || nativeSaveResetPending || nativeSaveGuard?.conflict) return;
      const place = /\.gam$/i.test(file.name) ? '游戏' : '下载 → 电子图书';
      const message = result === 0 ? '此文件已在词典中' : '已传入';
      dictionaryFileStatus.textContent = message + '，可在「' + place + '」中打开。' +
        (saved === false ? '浏览器存储写入失败，本次可用。' : '');
    } catch (err) {
      if (nativeSaveSession === session && !nativeSaveResetPending) dictionaryFileStatus.textContent = err.message;
    } finally {
      dictionaryImportPending = false;
      dictionaryFileButton.disabled = !!nativeSaveGuard?.conflict;
    }
  }

  restartBtn.addEventListener('click', function() { location.reload(); });
  openDictionary.addEventListener('click', toggleDevicePower);
  dictionaryFileButton.addEventListener('click', function() { dictionaryFileInput.click(); });
  dictionaryFileInput.addEventListener('change', function() {
    const file = dictionaryFileInput.files[0];
    dictionaryFileInput.value = '';
    if (file) importDictionaryFile(file);
  });

  document.addEventListener('pointerup', function(event) {
    if (event.isTrusted && BBK.isDictionarySystem(currentRom.id)) unlockSpeaker();
  }, true);

  function handleAutoSave() {
    if (!gameLoaded || exited) return;
    if (!suppressSnapshotAutosave && !autosaveCurrent()) {
      setGameError(snapshotFailure(currentRom.id), gameDropError);
    }
    saveDictionaryClock();
    persistNativeSave();
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) handleAutoSave();
    if (running && BBK.isDictionarySystem(nativeSaveRomId)) {
      cancelEmulatorFrame();
      scheduleEmulatorFrame();
    }
  });
  global.addEventListener('pagehide', handleAutoSave);

  /* ---------- Drag & drop ---------- */
  wrapper.addEventListener('dragover', function(e) {
    e.preventDefault();
    wrapper.classList.add('drag-over');
  });

  wrapper.addEventListener('dragleave', function() {
    wrapper.classList.remove('drag-over');
  });

  wrapper.addEventListener('drop', function(e) {
    e.preventDefault();
    wrapper.classList.remove('drag-over');
    const f = e.dataTransfer.files[0];
    if (!f) return;
    if (BBK.isDictionarySystem(currentRom.id)) {
      importDictionaryFile(f);
      return;
    }
    openLocalGame(f, false);
  });

  /* ---------- Display settings ---------- */
  function setInterfaceMode(value, storageKey = 'bbk4988.interfaceMode') {
    const realistic = value === 'realistic';
    interfaceToggle.checked = realistic;
    document.documentElement.classList.toggle('realistic-interface', realistic);
    if (realistic) {
      if (!deviceSkin) deviceSkin = global.BBK4988Skin.mount(realisticDevice);
      deviceSkin.layer.appendChild(wrapper);
    } else {
      gameScreenHost.appendChild(wrapper);
    }
    gameScreenHost.hidden = realistic;
    realisticDevice.hidden = !realistic;
    touchpad.hidden = realistic;
    if (realistic) deviceSkin.show();
    if (storageKey) writeLS(storageKey, realistic ? 'realistic' : 'game');
    clearPressedKeys();
  }
  function interfaceStorageKey() {
    return BBK.isDictionarySystem(currentRom.id) ? 'bbk4988.dictionaryInterfaceMode' : 'bbk4988.interfaceMode';
  }
  function syncInterfaceMode() {
    const fallback = BBK.isDictionarySystem(currentRom.id) ? 'realistic' : 'game';
    setInterfaceMode(readLS(interfaceStorageKey()) || fallback, null);
  }
  interfaceToggle.addEventListener('change', function() {
    setInterfaceMode(interfaceToggle.checked ? 'realistic' : 'game', interfaceStorageKey());
    // 鼠标和触摸切换后将按键还给模拟器，Tab 选中的开关保留原生键盘操作。
    if (!navigatingPageControls) interfaceToggle.blur();
  });

  /* ---------- Touchpad + physical keyboard ---------- */
  const touchpad = document.getElementById('touchpad');
  const pressedKeys = new Map();
  let navigatingPageControls = false;
  let dictionaryControlPending = false;

  // 只有 Tab 导航主动选中的按钮才接收 Enter / Space；点击或弹窗恢复的焦点
  // 不应抢走游戏输入。使用捕获阶段，以覆盖弹窗里停止冒泡的指针事件。
  document.addEventListener('pointerdown', function() {
    navigatingPageControls = false;
  }, true);

  function canAcceptKey() {
    return started && !exited && !deviceAsleep && !dialogIsOpen();
  }

  function syncPressedKeys() {
    const activeKeys = new Set(pressedKeys.values());
    [touchpad, realisticDevice].forEach(function(surface) {
      surface.querySelectorAll('[data-key]').forEach(function(btn) {
        btn.classList.toggle('is-pressed', activeKeys.has(Number(btn.dataset.key)));
      });
    });
  }

  function clearPressedKeys() {
    dictionaryControlPending = false;
    pressedKeys.clear();
    syncPressedKeys();
  }

  /* 普通按键按下即发送一次；click 支持键盘和辅助技术。
     电源、重置和词典发音通过 click 激活。 */
  const pointerActivatedKeys = new WeakSet();
  [touchpad, realisticDevice].forEach(function(surface) {
    const native = surface === realisticDevice;
    surface.addEventListener('pointerdown', function(e) {
      if (e.button !== 0) return;
      const btn = e.target.closest('[data-key]');
      if (!btn || !surface.contains(btn) || btn.disabled || btn.dataset.deviceAction) return;
      const key = Number(btn.dataset.key);
      // Touch browsers grant audio activation on release.
      if ((key === KEY_ENTER || key === KEY_0 || key === KEY_9 || key === KEY_LEFT || key === KEY_RIGHT) &&
          BBK.isDictionarySystem(currentRom.id)) return;
      pointerActivatedKeys.add(btn);
      e.preventDefault();
      btn.blur();
      if (!canAcceptKey()) return;
      if (Number.isInteger(key) && key > 0 && key <= 0x3b) sendEmulatorKey(key, { native });
    });
    surface.addEventListener('click', function(e) {
      const btn = e.target.closest('[data-key], [data-device-action]');
      if (!btn || !surface.contains(btn) || btn.disabled) return;
      if (e.detail > 0 && pointerActivatedKeys.has(btn)) {
        pointerActivatedKeys.delete(btn);
        btn.blur();
        return;
      }
      if (btn.dataset.deviceAction === 'power') {
        toggleDevicePower();
      } else if (btn.dataset.deviceAction === 'reset') {
        resetDevice();
      } else {
        if (!canAcceptKey()) return;
        const key = Number(btn.dataset.key);
        if (!Number.isInteger(key) || key <= 0 || key > 0x3b) return;
        sendEmulatorKey(key, { native });
      }
      // 指针点击后移开焦点，让下一次 Enter 恢复为模拟器的输入键。
      if (e.detail > 0) btn.blur();
    });
  });

  // 重绘槽位、过滤游戏后原按钮可能已经不在 DOM 里，在 document 层处理失焦和 Esc。
  function handleDialogKey(e, dialog) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (dialog === gamePicker) closePicker();
      else closeSaveManager();
      return;
    }
    if (e.key !== 'Tab') return;
    const controls = Array.from(dialog.querySelectorAll('button:enabled, input:enabled, summary'))
      .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (!controls.includes(e.target) || e.target === (e.shiftKey ? first : last)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  }

  document.addEventListener('keydown', function(e) {
    const dictionary = BBK.isDictionarySystem(currentRom.id);
    if (e.key !== 'Control') dictionaryControlPending = false;
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey && e.key !== 'Control') || e.altKey || e.metaKey) return;
    if (!gamePicker.hidden || !saveManager.hidden) {
      handleDialogKey(e, gamePicker.hidden ? saveManager : gamePicker);
      return;
    }
    if (e.key === 'Tab') {
      navigatingPageControls = true;
      return;
    }
    const target = e.target;
    if (target && (target.isContentEditable || target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) return;
    const control = target && target.closest('button, a, summary');
    if (navigatingPageControls && control && (e.key === 'Enter' || e.key === ' ')) return;
    if (e.key === 'F1' || (dictionary && e.key === 'Pause')) {
      e.preventDefault();
      if (!e.repeat) toggleDevicePower();
      return;
    }
    if (!canAcceptKey()) return;
    if (dictionary && e.key === 'Control') {
      dictionaryControlPending = !e.shiftKey;
      return;
    }
    const key = pcKeyToEmuKey(e, dictionary);
    if (key !== undefined && key !== 0) {
      e.preventDefault();
      navigatingPageControls = false;
      if (control) control.blur();
      pressedKeys.set(e.code || e.key, key);
      syncPressedKeys();
      // 功能快捷键是一次性动作；浏览器的按住自动连发会重复开关游戏功能。
      if (e.repeat && (key === 0x2a || key === 0x2d || key === KEY_SPK ||
        (dictionary && (key === KEY_INSERT || key === KEY_MODIFY || key === KEY_0 || key === KEY_9)))) return;
      const editDirection = dictionary && e.key !== 'Shift' && ({
        [KEY_SEARCH]: KEY_DOWN, [KEY_INSERT]: KEY_RIGHT,
        [KEY_MODIFY]: KEY_UP, [KEY_DEL]: KEY_LEFT,
      })[key];
      if (editDirection) sendEmulatorKey(KEY_SHIFT_4988, { nextKey: editDirection });
      else sendEmulatorKey(key);
    }
  });

  document.addEventListener('keyup', function(e) {
    if (e.key === 'Control' && dictionaryControlPending) {
      dictionaryControlPending = false;
      if (canAcceptKey()) sendEmulatorKey(KEY_SHIFT);
    }
    pressedKeys.delete(e.code || e.key);
    syncPressedKeys();
  });
  global.addEventListener('blur', clearPressedKeys);
  document.addEventListener('visibilitychange', function() {
    if (document.hidden) {
      clearPressedKeys();
      stopDictionarySpeech();
    }
  });

  /* ---------- Bootstrap ----------
     目录先独立加载；仅当需要进入词典或 ROM 时才下载核心、wasm 与完整 A4988 数据包。 */
  syncInterfaceMode();
  setSpeedRate(readLS(SPEED_STORAGE_KEY), false);
  restoreCurrentRomFromStorage();
  syncTouchpadMode();
  loadCatalog();

  const pendingId = readLS('pendingRomId');
  const pendingName = readLS('pendingRomName');
  let isReload = false;
  try {
    const nav = global.performance && global.performance.getEntriesByType
      ? global.performance.getEntriesByType('navigation')[0] : null;
    isReload = !!(nav && nav.type === 'reload') ||
      !!(global.performance && global.performance.navigation && global.performance.navigation.type === 1);
  } catch (e) {}
  const decision = BBK.decideLaunch({
    pendingId: pendingId,
    currentRomId: currentRom.id,
    hasAutosave: BBK.shouldAutosave(currentRom.id) // 归档在 loadGame 中异步读取
  });

  if (decision.action === 'home') {
    const request = picker.request = {};
    ensureModule().then(function () {
      if (request === picker.request) return loadHomeSystem(request);
    }).then(function (loaded) {
      if (!loaded || request !== picker.request) return;
      if (pendingId) { removeLS('pendingRomId'); removeLS('pendingRomName'); }
    }).catch(function () {});
  } else if (decision.action === 'rom') {
    const request = picker.request = {};
    const romId = decision.id;
    const romName = pendingId ? (pendingName || romId) : (currentRom.name || romId);
    const romPromise = fetch('roms/' + encodeURIComponent(romId) + '.gam')
      .then(function (r) { if (!r.ok) throw new Error('ROM 下载失败'); return r.arrayBuffer(); });

    Promise.all([ensureModule(), romPromise])
      .then(function (results) {
        if (request !== picker.request) return;
        const buf = results[1];
        const auto = decision.applyAutosave ? { isReload } : null;
        // 加载顺序：ROM → 原生 Flash 存档 → 可选的系统级快速快照。
        return loadGame(buf, romName, romId, auto, request);
      })
      .then(function (loaded) {
        if (!loaded || request !== picker.request) return;
        if (pendingId) { removeLS('pendingRomId'); removeLS('pendingRomName'); }
      })
      .catch(function (e) {
        if (request !== picker.request) return;
        console.warn('launch rom failed:', e);
        // 仅 ROM 拉取失败时清掉记住的选择；核心初始化失败会保留选择供重试。
        if (!exited && !pendingId) {
          removeLS('currentRomId');
          removeLS('currentRomName');
          setCurrentRom('', '');
        }
        if (!exited) setGameError(e.message || '游戏载入失败，请重试。', gameDropError);
      });
  }
  // placeholder：不下载模拟器运行时，保持占位画面。

}(typeof window !== "undefined" ? window : globalThis));
