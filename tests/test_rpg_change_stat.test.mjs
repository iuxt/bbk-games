import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { battle } from "./fmj-fixtures.mjs";

function setup(t) {
    const { sandbox, settings, fmj } = battle();
    settings.extendedStats = true;
    const { ObjectInputStream, ObjectOutputStream } = sandbox["game.core"].java;
    const db = fmj.scene.SaveLoadGame;
    db.loadPlayers();
    const player = i => db.getPlayerByIndex_za3lpa$(i);
    const game = fmj.game;
    game.mainScene.scriptProcess = game.vm.loadScript_vux9f0$(1, 1);
    game.playerList.add_11rb$(player(1));
    const D = fmj.lib.DatLib;
    const resource = (type, id, index) => D.Companion.getRes_2et8c9$(D.ResType[type], id, index);
    const dir = mkdtempSync(join(tmpdir(), "fmj-change-stat-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "save.json");
    function encode(p) {
        let data;
        const out = new ObjectOutputStream({ wholeWrite_fqrh44$(buf) { data = Buffer.from(buf); }, close() {} });
        if (p) p.encode_vcd9jg$(out);
        else {
            db.write_bvlcvx$(game, out);
            fmj.script.ScriptResources.write_vcd9jg$(out);
        }
        out.close();
        return data;
    }
    function edit(raw, ...changes) {
        assert.ok(sandbox.BBKValidateSave(raw.toString("hex")));
        writeFileSync(file, JSON.stringify({ romId: "fmj_zsb", version: 1, data: raw.toString("hex") }));
        execFileSync("python3", ["tools/change_stat.py", file, ...changes, "--in-place"]);
        const { data } = JSON.parse(readFileSync(file));
        assert.ok(sandbox.BBKValidateSave(data));
        const bytes = Buffer.from(data, "hex");
        const input = new ObjectInputStream({ readAll: () => bytes });
        assert.ok(db.read_r7hctu$(game, input));
        fmj.script.ScriptResources.read_setnfj$(input);
        assert.equal(input.remaining, 0);
        return bytes;
    }
    return { player, encode, resource, edit };
}

test("属性工具同步修改含装备的总值，变长法术表、其他角色和剧情数据保持不变", t => {
    const { player, encode, resource, edit } = setup(t);
    const p = player(1);
    p.privateLearntMagics.add_11rb$(resource("MRS", 3, 1));
    p.putOn_sp4jd8$(resource("GRS", 3, 15), 3); // 乾坤游步 +24/+12/+10
    const raw = encode();
    const changes = { maxHP: 120, hp: 90, maxMP: 80, mp: 60, attack: 30, defend: 20,
        speed: 30, lingli: 21, luck: 12, exp: 321 };
    // 让真实 Player 编码出期望的完整存档，以字节比较其余字段是否被误改。
    for (const [key, value] of Object.entries(changes)) {
        p[key === "exp" ? "currentExp" : key] = value;
        const total = "total" + key[0].toUpperCase() + key.slice(1);
        if (total in p) p[total] = value;
    }
    player(2).speed = player(2).totalSpeed = 1;
    const expected = encode();
    const result = edit(raw, ...Object.entries(changes).map(([key, value]) => p.name + ":" + key + "=" + value),
        player(2).name + ":speed=1");
    assert.deepEqual(result, expected);
    assert.equal(player(2).speed, 1);
    const restored = player(1);
    assert.deepEqual([restored.speed, restored.lingli, restored.luck], [30, 21, 12]);
    restored.takeOff_6sxnot$(3, 3);
    assert.deepEqual([restored.speed, restored.lingli, restored.luck], [6, 9, 2]);
});

test("属性工具兼容 v4/v5 无总值的角色和 v6 的负攻防装备迁移", t => {
    const { player, encode, resource, edit } = setup(t);
    const p = player(1);
    p.takeOff_6sxnot$(7, 4);
    p.putOn_sp4jd8$(resource("GRS", 7, 13), 4); // 嗜血剑，旧防御 +158，新防御 -30
    p.putOn_sp4jd8$(resource("GRS", 1, 6), 7);  // 紫金冠，旧攻击 +132，新攻击 -4
    const header = encode().subarray(0, 24); // 空场景名，一位队员，截止到两个布尔开关
    const actor = encode(p);
    for (const version of [4, 5, 6]) {
        header.writeUInt16LE(version, 8);
        const raw = Buffer.concat([
            header, Buffer.alloc(6), Buffer.from([1, 0]), // 旧版计时器和角色总数
            version < 6 ? actor.subarray(0, -14) : actor,
            Buffer.alloc((version === 4 ? 2 : 4) + 4 + 2 + 1 + 2880), // 金币、背包、NPC、战斗、剧情
        ]);
        edit(raw, "柳清风:speed=1", "柳清风:attack=200", "柳清风:defend=250");
        const restored = player(1);
        assert.deepEqual([restored.speed, restored.totalSpeed], [1, 1]);
        assert.deepEqual([restored.attack, restored.defend], [200, 250]);
        restored.takeOff_6sxnot$(7, 4);
        assert.equal(restored.defend, 280);
    }
});
