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

function fixture(t) {
    const dir = mkdtempSync(join(tmpdir(), "bbk-convert-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = name => join(dir, name);
    mkdirSync(file("rpg/roms"), { recursive: true });
    mkdirSync(file("scripts"));
    copyFileSync(new URL("../scripts/gam2lib.mjs", import.meta.url), file("scripts/gam2lib.mjs"));
    copyFileSync(new URL("../" + catalog, import.meta.url), file(catalog));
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
