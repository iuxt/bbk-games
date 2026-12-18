import assert from "node:assert/strict";
import test from "node:test";
import { equipmentMenu } from "./fmj-fixtures.mjs";

test("属性穿戴可按任意顺序戴两件长命锁，每件各扣一件库存、加三点防御", () => {
    for (const first of [0, 1]) {
        const { player, bag, press, slots, messages } = equipmentMenu();
        const base = player.defend;
        bag.addGoods_vux9f0$(6, 3);
        bag.addGoods_vux9f0$(6, 3);
        if (first) press("DOWN");
        press("ENTER", "ENTER", "ENTER");
        assert.equal(slots()[first], 3);
        assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 1);
        press(first ? "UP" : "DOWN", "ENTER", "ENTER", "ENTER");
        assert.deepEqual(messages, []);
        assert.deepEqual(slots(), [3, 3]);
        assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 0);
        assert.equal(player.defend, base + 6);
        player.takeOff_6sxnot$(6, first);
        assert.equal(slots()[1 - first], 3);
        assert.equal(player.defend, base + 3);
    }
});

test("同一位置重复选择仍提示已装备，换掉另一位置的饰品会归还旧件", () => {
    const { bag, press, slots, messages } = equipmentMenu();
    bag.addGoods_vux9f0$(6, 3);
    bag.addGoods_vux9f0$(6, 1);
    press("ENTER", "ENTER", "ENTER");
    press("DOWN", "ENTER", "ENTER", "ENTER");
    assert.deepEqual(slots(), [3, 1]);
    bag.addGoods_vux9f0$(6, 3);
    press("UP");
    press("ENTER", "ENTER", "ENTER");
    assert.deepEqual(messages, ["已装备!"]);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 1);
    press("CANCEL", "DOWN", "ENTER", "ENTER", "ENTER", "ENTER");
    assert.deepEqual(slots(), [3, 3]);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 0);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 1), 1);
});

test("物品菜单在两个位置都满时替换不同款，两个同款时不再消耗第三件", () => {
    const { bag, press, slots, messages } = equipmentMenu("ScreenMenuGoods");
    bag.addGoods_vux9f0$(6, 3);
    bag.addGoods_vux9f0$(6, 3);
    bag.addGoods_vux9f0$(6, 3);
    bag.addGoods_vux9f0$(6, 1);
    press("DOWN", "ENTER", "ENTER", "ENTER");
    press("DOWN", "ENTER", "ENTER");
    assert.deepEqual(slots(), [3, 1]);
    press("ENTER", "ENTER");
    assert.deepEqual(slots(), [3, 3]);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 1), 1);
    press("ENTER");
    assert.deepEqual(messages, ["已装备!"]);
    assert.equal(bag.getGoodsNum_vux9f0$(6, 3), 1);
});

test("单槽武器仍拒绝重复装备同一把木剑", () => {
    const { player, bag, press, messages } = equipmentMenu("ScreenMenuGoods");
    const sword = player.equipmentsArray[4];
    bag.addGoods_vux9f0$(7, sword.index);
    press("DOWN", "ENTER", "ENTER");
    assert.deepEqual(messages, ["已装备!"]);
    assert.equal(player.equipmentsArray[4], sword);
    assert.equal(bag.getGoodsNum_vux9f0$(7, sword.index), 1);
});
