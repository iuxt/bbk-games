// 三国霸业当前版本的存档备份 / 还原逻辑。
// 只处理现行的按版本隔离格式，不兼容已下线游戏或历史备份格式。

(function (global) {
    "use strict";

    var BAYE_LIBS = [
        { id: "SGBY", name: "三国霸业-原版精修" },
        { id: "whxf", name: "无痕修复版" },
        { id: "sc-mod", name: "霸哥自制版" }
    ];
    var PAYLOAD_TYPE = "bbk-save-slot";
    var PAYLOAD_VERSION = 2;

    function bayeProfile(lib) {
        var libId = lib.id;
        return {
            id: "baye/" + libId,
            name: lib.name,
            slots: 3,
            slotKeys: function (slot) {
                return [
                    "baye//data//sango" + (slot * 2) + ".sav@" + libId,
                    "baye//data//sango" + (slot * 2 + 1) + ".sav@" + libId
                ];
            }
        };
    }

    var SAVE_PROFILES = {};
    for (var index = 0; index < BAYE_LIBS.length; index++) {
        var lib = BAYE_LIBS[index];
        SAVE_PROFILES["baye/" + lib.id] = bayeProfile(lib);
    }

    function libIdFromPath(path) {
        if (!path) return "";
        return path.split("/").pop().replace(/\.lib$/i, "");
    }

    function getProfile(id) {
        return SAVE_PROFILES[id] || null;
    }

    function isValidSlot(profile, slot) {
        return !!profile &&
            typeof slot === "number" &&
            isFinite(slot) &&
            Math.floor(slot) === slot &&
            slot >= 0 &&
            slot < profile.slots;
    }

    // 内置三个 LIB 各时期的 _bayeGetPersonCount()，决定首文件的实际长度。
    var PERSON_COUNTS = {
        "baye/SGBY": [200, 200, 200, 200],
        "baye/whxf": [188, 184, 189, 176],
        "baye/sc-mod": [227, 215, 214, 249]
    };

    function byteAt(hex, offset) {
        return parseInt(hex.slice(offset * 2, offset * 2 + 2), 16);
    }

    function wordAt(hex, offset) {
        return byteAt(hex, offset) + byteAt(hex, offset + 1) * 256;
    }

    function isModData(hex) {
        // 霸哥版的 willSaveGame 追加 UTF-8 JSON，didLoadGame 要求 author 为 bage。
        try {
            var json = decodeURIComponent(hex.replace(/../g, "%$&"));
            return JSON.parse(json).author === "bage";
        } catch (error) {
            return false;
        }
    }

    function areValidFiles(profile, files) {
        if (!Array.isArray(files) || files.length !== 2) return false;
        for (var index = 0; index < files.length; index++) {
            var hex = files[index];
            if (typeof hex !== "string" || !hex.length || hex.length % 2 || /[^0-9a-f]/i.test(hex)) return false;
        }
        var first = files[0], second = files[1];
        if (byteAt(first, 0) !== 0x93 || second.length !== 4540 * 2) return false;
        var period = byteAt(first, 1);
        var count = wordAt(first, 2);
        var counts = PERSON_COUNTS[profile.id];
        if (!counts || counts[period - 1] !== count) return false;
        var month = byteAt(first, 11);
        if (wordAt(first, 4) >= count || month < 1 || month > 12) return false;
        // 16 字节头，每人 19 字节记录和 2 字节队列索引，2000 字节物品队列。
        var end = (16 + 21 * count + 2000) * 2;
        if (profile.id === "baye/sc-mod") {
            if (!isModData(first.slice(end))) return false;
        } else if (first.length !== end) return false;

        // 第二份没有单独的标识。检查 38 条 37 字节城市记录引用的两个队列。
        var hasCity = false;
        for (var city = 3130; city < 4536; city += 37) {
            var persons = wordAt(second, city + 31);
            var tools = wordAt(second, city + 35);
            if (persons && wordAt(second, city + 29) + persons > count) return false;
            if (tools && wordAt(second, city + 33) + tools > 2000) return false;
            // 空城也有农业上限，不依赖当前归属或驻军数量。
            if (wordAt(second, city + 5)) hasCity = true;
        }
        return hasCity;
    }

    function readSlotFiles(profile, slot, readKey) {
        if (!isValidSlot(profile, slot) || typeof readKey !== "function") {
            return null;
        }

        var keys = profile.slotKeys(slot);
        var files = [];
        for (var index = 0; index < keys.length; index++) {
            files.push(readKey(keys[index]));
        }
        return areValidFiles(profile, files) ? files : null;
    }

    function buildExportPayload(profile, slot, readKey) {
        if (!isValidSlot(profile, slot)) return null;
        var files = readSlotFiles(profile, slot, readKey);
        if (!files) return null;

        return {
            app: "bbk-games",
            type: PAYLOAD_TYPE,
            ver: PAYLOAD_VERSION,
            game: profile.id,
            gameName: profile.name,
            slot: slot,
            files: files
        };
    }

    function parseBackup(data) {
        if (!data ||
                typeof data !== "object" ||
                data.app !== "bbk-games" ||
                data.type !== PAYLOAD_TYPE ||
                data.ver !== PAYLOAD_VERSION) {
            return null;
        }

        var profile = SAVE_PROFILES[data.game];
        if (!isValidSlot(profile, data.slot) ||
                !areValidFiles(profile, data.files)) {
            return null;
        }

        return {
            profileId: profile.id,
            slot: data.slot,
            files: data.files.slice()
        };
    }

    function canRestore(parsed, profile) {
        return !!parsed && !!profile && parsed.profileId === profile.id;
    }

    function restorePrevious(entries, completed, previous, writeKey, removeKey) {
        for (var index = completed - 1; index >= 0; index--) {
            try {
                if (previous[index] === null && typeof removeKey === "function") {
                    removeKey(entries[index].key);
                } else if (previous[index] !== null) {
                    writeKey(entries[index].key, previous[index]);
                }
            } catch (error) {
                // 回滚只能尽力完成；调用方仍会收到失败结果。
            }
        }
    }

    function applyRestore(profile, slot, files, writeKey, readKey, removeKey) {
        if (!isValidSlot(profile, slot) ||
                !areValidFiles(profile, files) ||
                typeof writeKey !== "function") {
            return false;
        }

        var keys = profile.slotKeys(slot);
        var entries = [];
        for (var index = 0; index < keys.length; index++) {
            entries.push({ key: keys[index], value: files[index] });
        }

        var previous = [];
        if (typeof readKey === "function") {
            try {
                for (var readIndex = 0; readIndex < entries.length; readIndex++) {
                    previous.push(readKey(entries[readIndex].key));
                }
            } catch (error) {
                return false;
            }
        }

        for (var writeIndex = 0; writeIndex < entries.length; writeIndex++) {
            try {
                if (writeKey(entries[writeIndex].key, entries[writeIndex].value) === false) {
                    if (previous.length) {
                        restorePrevious(
                            entries,
                            writeIndex,
                            previous,
                            writeKey,
                            removeKey
                        );
                    }
                    return false;
                }
            } catch (error) {
                if (previous.length) {
                    restorePrevious(
                        entries,
                        writeIndex,
                        previous,
                        writeKey,
                        removeKey
                    );
                }
                return false;
            }
        }
        return true;
    }

    function fileName(profile, slot, stamp) {
        var id = profile.id.replace(/\//g, "-");
        return "bbk-" + id + "-save-" + (slot + 1) + "-" + stamp + ".json";
    }

    global.BBKBackup = {
        BAYE_LIBS: BAYE_LIBS,
        getProfile: getProfile,
        libIdFromPath: libIdFromPath,
        readSlotFiles: readSlotFiles,
        buildExportPayload: buildExportPayload,
        parseBackup: parseBackup,
        canRestore: canRestore,
        applyRestore: applyRestore,
        fileName: fileName
    };
})(typeof window !== "undefined" ? window : globalThis);
