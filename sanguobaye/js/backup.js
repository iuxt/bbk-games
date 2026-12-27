// 三国霸业当前版本的存档备份 / 还原逻辑。
// 备份文件格式不变。浏览器内按版本、槽位整对存放，仍可读旧的双键存档。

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
            slotKey: function (slot) {
                return "baye/slot/" + libId + "/" + slot;
            },
            // 仅用于读取和迁移旧存档。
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

        var key = profile.slotKey(slot);
        var raw = readKey(key);
        if (raw == null) {
            var legacy = profile.slotKeys(slot).map(function (name) { return readKey(name); });
            if (areValidFiles(profile, legacy)) return legacy;
            // 读取两份旧文件期间，另一标签页可能刚迁移完该槽。
            raw = readKey(key);
            if (raw == null) return null;
        }
        // 已存在的新档损坏时不能静默回退到过时的旧档。
        try {
            var files = JSON.parse(raw);
            return areValidFiles(profile, files) ? files : null;
        } catch (error) {
            return null;
        }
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

    function applyRestore(profile, slot, files, writeKey, readKey, removeKey) {
        if (!isValidSlot(profile, slot) ||
                !areValidFiles(profile, files) ||
                typeof writeKey !== "function") {
            return false;
        }

        // 单次 localStorage 写入即提交整个槽。配额不足时原值不变，
        // 同槽并发写入也不会把两个进度各自的一半拼到一起。
        var key = profile.slotKey(slot);
        try {
            var migrate = typeof readKey === "function" && typeof removeKey === "function" &&
                readKey(key) == null;
            if (writeKey(key, JSON.stringify(files)) === false) return false;
        } catch (error) {
            return false;
        }
        if (migrate) {
            // 仅在提交成功后清理该槽的旧键，清理失败不影响新档。
            profile.slotKeys(slot).forEach(function (name) {
                try { removeKey(name); } catch (error) {}
            });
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
