import assert from "node:assert/strict";
import test from "node:test";
import { equipmentMenu } from "./fmj-fixtures.mjs";

test("物品菜单自动选中第二个空位，取消或扣除失败只撤销该位置的预览", () => {
    const { player, bag, press, slots, messages } = equipmentMenu("ScreenMenuGoods");
    bag.addGoods_vux9f0$(6, 3);
    bag.addGoods_vux9f0$(6, 3);
    press("DOWN", "ENTER", "ENTER", "ENTER");
    const magic = player.coopMagicIndex;
    const defense = player.defend;
    press("ENTER");
    assert.deepEqual(slots(), [3, 3]);
    press("CANCEL");
    assert.deepEqual(slots(), [3, undefined]);
    assert.equal(player.coopMagicIndex, magic);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 1);
    press("ENTER");
    bag.deleteGoods_vux9f0$(6, 3);
    press("ENTER");
    assert.deepEqual(messages, []);
    assert.deepEqual(slots(), [3, undefined]);
    assert.equal(player.defend, defense);
    assert.equal(player.coopMagicIndex, magic);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 0);
});

test("打开穿戴列表后库存耗尽，不能凭列表里的旧条目再戴一件", () => {
    const { bag, press, slots, messages } = equipmentMenu();
    bag.addGoods_vux9f0$(6, 3);
    press("ENTER");
    bag.deleteGoods_vux9f0$(6, 3);
    press("ENTER");
    assert.deepEqual(messages, ["没有该装备!"]);
    assert.deepEqual(slots(), [undefined, undefined]);
});

test("替换预览期间库存耗尽，旧装备留在原位且不会复制到背包", () => {
    const { player, bag, press, slots, messages } = equipmentMenu();
    bag.addGoods_vux9f0$(6, 1);
    press("ENTER", "ENTER", "ENTER");
    const defense = player.defend;
    const magic = player.coopMagicIndex;
    bag.addGoods_vux9f0$(6, 3);
    press("ENTER", "ENTER", "ENTER");
    assert.deepEqual(slots(), [3, undefined]);
    bag.deleteGoods_vux9f0$(6, 3);
    press("ENTER");
    assert.deepEqual(messages, []);
    assert.deepEqual(slots(), [1, undefined]);
    assert.equal(player.defend, defense);
    assert.equal(player.coopMagicIndex, magic);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 1), 0);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 0);
});
