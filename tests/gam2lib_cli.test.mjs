import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync,
    readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const gam = readFileSync(new URL("../eebbk/roms/伏魔记-1.3.gam", import.meta.url));
const catalog = "rpg/roms/catalog.json";
const nativeCatalog = "eebbk/roms/catalog.json";

function fixture(t) {
    const dir = mkdtempSync(join(tmpdir(), "bbk-convert-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = name => join(dir, name);
    mkdirSync(file("rpg/roms"), { recursive: true });
    mkdirSync(file("eebbk/roms"), { recursive: true });
    mkdirSync(file("scripts"));
    copyFileSync(new URL("../scripts/gam2lib.mjs", import.meta.url), file("scripts/gam2lib.mjs"));
    copyFileSync(new URL("../" + catalog, import.meta.url), file(catalog));
    copyFileSync(new URL("../" + nativeCatalog, import.meta.url), file(nativeCatalog));
    function run(...args) {
        return spawnSync(process.execPath, ["scripts/gam2lib.mjs", ...args], { cwd: dir, encoding: "utf8" });
    }
    function rejects(message, ...args) {
        const result = run(...args);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, message);
    }
    return { file, run, rejects };
}

test("实际游戏目录展开后，RPG 和电子词典的游戏 ID、存档及截图键互不冲突", async () => {
    await import("../rpg/app.js");
    await import("../eebbk/glue.js");
    const rpg = globalThis.BBKSimulator;
    const emulator = globalThis.BBK4988Glue;
    const entries = JSON.parse(readFileSync(new URL("../" + catalog, import.meta.url)));
    const native = JSON.parse(readFileSync(new URL("../" + nativeCatalog, import.meta.url)));
    const keys = new Set();
    const ids = new Set();
    function claim(id, ...slots) {
        assert.equal(typeof id, "string");
        assert.ok(id && id.trim() === id && !id.startsWith("local-"), id);
        assert.ok(!ids.has(id), "重复游戏 ID " + id);
        ids.add(id);
        for (const key of slots) {
            assert.ok(!keys.has(key), "重复存储键 " + key);
            keys.add(key);
        }
    }
    for (const { id } of emulator.buildPickerGames(native)) {
        claim(id, emulator.slotKey(id, 0), emulator.slotKey(id, 0) + ".ts", emulator.slotScreenshotKey(id, 0));
    }
    // 曾收录的旧版仍可能有用户存档，暂停展示的游戏也应保留原 ID。
    for (const { id } of [...rpg.playableCatalog(entries), ...entries.filter(g => g.unsupported)]) {
        claim(id, rpg.saveStorageKey(id, 0));
    }
});

test("gam2lib 安装前拒绝动态 4988、跨模块和保留 ID，不写入目录与资源", t => {
    const { file, run, rejects } = fixture(t);
    const before = readFileSync(file(catalog));
    const nativeBefore = readFileSync(file(nativeCatalog));
    writeFileSync(file("source.gam"), gam);
    for (const id of ["yxzs-4988", "魔塔", "魔塔.screenshot", "魔塔.ts", "伏魔记-1.3", "__home__", "local-123-abcd1234", "local-custom", " "]) {
        rejects(/ID/, "source.gam", "--install", id, "测试");
        assert.equal(existsSync(file("rpg/roms/测试.lib")), false);
        assert.deepEqual(readFileSync(file(catalog)), before);
        assert.deepEqual(readFileSync(file(nativeCatalog)), nativeBefore);
    }
    const result = run("source.gam", "--install", "custom-4988", "测试");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(readFileSync(file(catalog))).at(-1).id, "custom-4988");
});

test("gam2lib 更新已有游戏前，检查手工收录导致的最终 ID 重复", t => {
    const { file, rejects } = fixture(t);
    const entries = JSON.parse(readFileSync(file(catalog)));
    const old = entries.find(g => g.id === "yxzs");
    const target = file("rpg/roms/" + old.file);
    writeFileSync(file("source.gam"), gam);
    writeFileSync(target, "KEEP");
    for (const id of ["yxzs", "yxzs-4988"]) {
        const before = JSON.stringify([{ id, name: "重复", file: "冲突.lib" }, ...entries]);
        writeFileSync(file(catalog), before);
        rejects(/ID 冲突/, "source.gam", "--install", "yxzs", "新名字");
        assert.equal(readFileSync(file(catalog), "utf8"), before);
        assert.equal(readFileSync(target, "utf8"), "KEEP");
        assert.equal(existsSync(file("rpg/roms/冲突.lib")), false);
    }
});

test("gam2lib 不覆盖任意后缀的输入或其软硬链接", t => {
    const { file, run, rejects } = fixture(t);
    writeFileSync(file("game.bin"), gam);
    rejects(/指定输出路径/, "game.bin");
    symlinkSync("game.bin", file("symlink.lib"));
    linkSync(file("game.bin"), file("hardlink.lib"));
    for (const output of ["./game.bin", "symlink.lib", "hardlink.lib", "missing/../game.bin"]) {
        rejects(/覆盖输入/, "game.bin", "-o", output);
    }
    assert.equal(existsSync(file("missing")), false);
    assert.deepEqual(readFileSync(file("game.bin")), gam);
    assert.equal(run("game.bin", "-o", "output/game.lib").status, 0);
    assert.ok(readFileSync(file("output/game.lib")).equals(gam.subarray(0x48000)));
});

test("gam2lib 展开所有目录后再校验单一输出，整批路径有冲突时任何文件都不写", t => {
    const { file, rejects } = fixture(t);
    const before = readFileSync(file(catalog));
    mkdirSync(file("games"));
    for (const name of ["a", "b", "c"]) writeFileSync(file("games/" + name + ".gam"), gam);
    rejects(/单个输入/, "games", "-o", "out.lib");
    rejects(/单个输入/, "games", "--install", "example", "测试");
    assert.equal(existsSync(file("out.lib")), false);
    assert.equal(existsSync(file("rpg/roms/测试.lib")), false);
    assert.deepEqual(readFileSync(file(catalog)), before);

    rejects(/同一文件/, "games/a.gam", "./games/a.gam");
    symlinkSync("b.gam", file("games/c.lib"));
    rejects(/覆盖输入/, "games/a.gam", "games/c.gam", "games/b.gam");
    assert.deepEqual(readFileSync(file("games/b.gam")), gam);
    assert.equal(existsSync(file("games/a.lib")), false);
});

test("gam2lib 更新目录保留 4988 版和旧文件名，阻止安装目标指向自己的输入", t => {
    const { file, run, rejects } = fixture(t);
    const entry = () => JSON.parse(readFileSync(file(catalog))).find(g => g.id === "yxzs");
    const old = entry();
    assert.equal(old.nativeGam, "英雄战士.gam");
    copyFileSync(new URL("../eebbk/roms/英雄战士.gam", import.meta.url), file("source.gam"));
    const result = run("source.gam", "--install", "yxzs", "新显示名");
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(entry(), { ...old, name: "新显示名" });
    const target = "rpg/roms/" + old.file;
    assert.ok(existsSync(file(target)));
    writeFileSync(file(target), gam);
    rejects(/覆盖输入/, target, "--install", "yxzs", "不应更名");
    assert.equal(entry().name, "新显示名");
    assert.deepEqual(readFileSync(file(target)), gam);
});
