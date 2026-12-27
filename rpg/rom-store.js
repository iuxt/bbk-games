(function (global) {
    "use strict";

    function create(options) {
        var storage = options.storage;

        function read(key) {
            try { return storage.getItem(key) || ""; }
            catch (_) { return ""; }
        }

        function localRom(id, bytes) {
            return new Promise(function (resolve, reject) {
                if (!options.indexedDB) {
                    reject(new Error("浏览器不支持本地 ROM 存储（IndexedDB）"));
                    return;
                }
                var request = options.indexedDB.open("bbk-rpg-roms", 1);
                var finished = false;
                function fail(error) {
                    finished = true;
                    reject(error || new Error("本地 ROM 存储不可用"));
                }
                request.onupgradeneeded = function () {
                    var db = request.result;
                    if (!db.objectStoreNames.contains("roms")) db.createObjectStore("roms");
                };
                request.onerror = function () { fail(request.error); };
                request.onblocked = function () { fail(new Error("本地 ROM 数据库被其他页面占用")); };
                request.onsuccess = function () {
                    var db = request.result;
                    if (finished) { db.close(); return; }
                    try {
                        var tx = db.transaction("roms", bytes ? "readwrite" : "readonly");
                        var store = tx.objectStore("roms");
                        var operation = bytes ? store.put(bytes, id) : store.get(id);
                        tx.oncomplete = function () { db.close(); resolve(operation.result); };
                        tx.onabort = tx.onerror = function () { db.close(); fail(tx.error); };
                    } catch (error) { db.close(); fail(error); }
                };
            });
        }

        function select(id, catalogId, name) {
            // 旧版 hex 可能是仅存的一份 ROM。先提交选择信息，全部成功后再清理。
            var keys = ["gameRomStorageId", "gameRomId", "gameRomName"];
            var values = [id, catalogId || null, name || "本地 ROM"];
            var previous = keys.map(function (key) { return storage.getItem(key); });
            var changed = [];
            try {
                keys.forEach(function (key, i) {
                    if (values[i] === previous[i]) return;
                    if (values[i] === null) storage.removeItem(key);
                    else storage.setItem(key, values[i]);
                    changed.push(i);
                });
                storage.removeItem("gameRom");
            } catch (error) {
                changed.reverse().forEach(function (i) {
                    try {
                        if (previous[i] === null) storage.removeItem(keys[i]);
                        else storage.setItem(keys[i], previous[i]);
                    } catch (rollbackError) { console.warn("ROM 选择恢复失败:", rollbackError); }
                });
                throw new Error("游戏选择保存失败：浏览器存储空间不足或存储被禁用。");
            }
        }

        function decodeLegacy(hex) {
            if (!hex || hex.length % 2 || !/^[0-9a-f]+$/i.test(hex)) {
                throw new Error("旧版 ROM 数据不完整，请重新选择或导入游戏。");
            }
            var bytes = new Uint8Array(hex.length / 2);
            for (var i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
            return bytes.buffer;
        }

        // 所有共享选择项都在第一次 await 之前读取。运行中的页面只使用这个会话。
        async function loadSession(catalog) {
            var catalogId = read("gameRomId");
            var storedId = read("gameRomStorageId");
            var legacy = read("gameRom");
            var name = read("gameRomName");
            var id = catalogId || storedId || (legacy && String(legacy.length));
            function stillSelected() {
                return read("gameRomId") === catalogId && read("gameRomStorageId") === storedId &&
                    read("gameRom") === legacy;
            }
            function session(bytes) {
                return { id: id, name: name || id, bytes: bytes };
            }
            if (catalogId) {
                try {
                    // 只有内置游戏需要等目录。旧版离线目录仍按存档 ID 查找缓存。
                    var games = await catalog || [];
                    var game = games.find(function (item) { return item.id === catalogId; });
                    if (game && game.unsupported) throw new Error(game.unsupported);
                    if (game) name = game.name;
                    var gam = game && game.gam;
                    var file = gam || (game && game.file) || catalogId + ".lib";
                    var response = await options.fetch((gam ? "../eebbk/roms/" : "roms/") + encodeURIComponent(file));
                    if (!response.ok) throw new Error("ROM 下载失败，请检查网络后重试。");
                    var bytes = await response.arrayBuffer();
                    if (gam) bytes = options.extractLibFromGam(bytes).buffer;
                    try { if (legacy && stillSelected()) storage.removeItem("gameRom"); } catch (_) {}
                    return session(bytes);
                } catch (error) {
                    // 老用户首次离线升级时仍可使用尚未进入 HTTP/离线缓存的 ROM。
                    if (legacy && !(game && (game.unsupported || game.gam))) return session(decodeLegacy(legacy));
                    throw error;
                }
            }
            if (!id && !legacy) return null;
            try {
                if (storedId) {
                    var saved = await localRom(id);
                    if (saved) return session(saved);
                }
                if (!legacy) throw new Error("本地 ROM 不存在，请重新导入文件。");
                var migrated = decodeLegacy(legacy);
                // 最早版本按 hex 长度隔离存档，迁移时沿用该标识。
                await localRom(id, migrated);
                if (stillSelected()) select(id, "", name);
                return session(migrated);
            } catch (error) {
                if (!legacy) throw error;
                console.warn("旧版 ROM 暂未迁移，保留原数据:", error);
                return session(decodeLegacy(legacy));
            }
        }

        async function load(catalog) {
            var session = await loadSession(catalog);
            return session && session.bytes;
        }

        async function save(buffer, id, catalogId, name) {
            if (!catalogId) await localRom(id, buffer);
            select(id, catalogId, name);
        }

        return { load: load, loadSession: loadSession, save: save };
    }

    global.BBKRomStore = { create: create };
}(typeof window !== "undefined" ? window : globalThis));
