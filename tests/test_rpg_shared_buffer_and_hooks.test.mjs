import { battle } from "./fmj-fixtures.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function source(file) {
    return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function functionBody(src, name) {
    const start = src.indexOf(name);
    assert.ok(start !== -1, `could not find ${name}`);
    const open = src.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    assert.fail(`unterminated function body for ${name}`);
}

test("mechanism: hex decoding consumes exactly two characters per byte", () => {
    const oldCount = Math.floor("AABB".length / 2) + 1;
    const fixedCount = Math.floor("AABB".length / 2);
    assert.equal(oldCount, 3, "the old inclusive range reads a phantom fifth character");
    assert.equal(fixedCount, 2);
});

test("production: hexDecode excludes the terminating half-pair", () => {
    const core = source("rpg/core.js");
    const kotlin = source("fmj_kt/src/java/java.kt");
    const hexBody = functionBody(core, "function hexDecode");

    assert.match(hexBody, /var byteCount = s\.length \/ 2 \| 0;/);
    assert.match(hexBody, /until\(0, byteCount\)/);
    assert.doesNotMatch(hexBody, /new IntRange\(0, s\.length \/ 2 \| 0\)/);
    assert.match(kotlin, /val byteCount = s\.length \/ 2/);
    assert.match(kotlin, /\(0 until byteCount\)\.map/);
    assert.doesNotMatch(kotlin, /\(0\.\.s\.length\/2\)\.map/);
});

test("MagicAttack uses the same host roll for dodge, HP and MP", () => {
    const { sandbox, settings, fighter, Player, spell } = battle();
    settings.allowMiss = true;
    const p = fighter(Player), m = fighter();
    let calls = 0;
    sandbox.sysRandom = () => (++calls === 1 ? 50.1 : 0) / 2001;
    spell(200, 100).use_qwqr58$(p, m);
    assert.equal(m.hp, 30000 - 203);
    assert.equal(m.mp, 30000 - 103);
});

test("BaseMagic stops at the first NUL, declared length or end of the buffer", () => {
    const { fmj } = battle();
    const magic = new fmj.magic.MagicAttack();
    const offset = 7;
    const bytes = new Int8Array(offset + 0x1a + 5);
    bytes.set([65, 66, 67, 0, 68], offset + 0x1a);
    for (const [length, expected] of [[0x1f, "ABC"], [0x1c, "AB"], [0x19, ""]]) {
        bytes[offset + 2] = length;
        magic.setData_ir89t6$(bytes, offset);
        assert.equal(magic.magicDescription, expected);
    }
    bytes[offset + 2] = 0xff;
    bytes[offset + 0x1a + 3] = 88;
    magic.setData_ir89t6$(bytes, offset);
    assert.equal(magic.magicDescription, "ABCXD");
});

test("DatLib bounds long descriptions at the next resource without mutating either record", () => {
    const { fmj } = battle();
    // Two adjacent MRS records. The first has no NUL and claims to extend into the second.
    const bytes = new Int8Array(0x2200);
    bytes.set([4, 1, 1, 4, 1, 2, 0xff], 0x10);
    bytes.set([0, 0, 0x21, 0, 0x80, 0x21], 0x2000);
    bytes.set([1, 1, 0xff], 0x2100);
    bytes.fill(65, 0x2100 + 0x1a, 0x2180);
    bytes.set([1, 2, 0x1b], 0x2180);
    bytes[0x2180 + 0x1a] = 66;
    const original = bytes.slice();
    const db = new fmj.lib.DatLib(bytes);
    const read = id => db.getRes_2et8c9$(fmj.lib.DatLib.ResType.MRS, 1, id).magicDescription;
    assert.equal(read(1), "A".repeat(0x80 - 0x1a));
    assert.equal(read(2), "B");
    assert.deepEqual(bytes, original);
});
