import test from "node:test";
import assert from "node:assert/strict";
import { battle } from "./fmj-fixtures.mjs";

function mapGame() {
    const { fmj, sandbox } = battle();
    const { Player, WalkingSprite, Direction } = fmj.characters;
    const { mainScene: scene, playerList } = fmj.game;
    fmj.game.parent.changeScreen_2o7n0o$(scene);
    scene.scriptProcess.stop();
    const player = new Player();
    player.setWalkingSprite_arnj7f$(new WalkingSprite(2, 1));
    player.setPosInMap_vux9f0$(10, 10);
    player.direction = Direction.East;
    playerList.add_11rb$(player);
    scene.currentMap_say9n7$_0 = {
        mapWidth: 32, mapHeight: 32,
        canPlayerWalk_vux9f0$: x => x < 14,
        getEventNum_vux9f0$: () => 0
    };
    const { body } = sandbox.document;
    const key = keyCode => {
        body.onkeydown({ keyCode });
        body.onkeyup({ keyCode });
    };
    const tick = (count = 5) => {
        for (let i = 0; i < count; i++) fmj.game.update_s8cxhz$(sandbox.typescript.Long.fromInt(40));
    };
    const position = () => [player.posInMap.x, player.posInMap.y];
    return { fmj, scene, host: sandbox.game, body, key, tick, position };
}

test("空格沿当前朝向连续走，方向键转向，触控和键盘共用开关", () => {
    const { host, body, key, tick, position } = mapGame();
    key(32);
    body.onkeydown({ keyCode: 32, repeat: true });
    tick(10);
    assert.deepEqual(position(), [12, 10]);
    key(38);
    body.onkeydown({ keyCode: 38, repeat: true });
    tick();
    assert.deepEqual(position(), [12, 8]);
    host.toggleAutoWalk();
    tick(10);
    assert.deepEqual(position(), [12, 8]);
    host.toggleAutoWalk();
    tick();
    key(32);
    tick(10);
    assert.deepEqual(position(), [12, 7]);
});

test("撞墙自动停步，解除阻挡后不会自行恢复", () => {
    const { host, scene, key, tick, position } = mapGame();
    key(32);
    tick(20);
    assert.deepEqual(position(), [13, 10]);
    assert.equal(host.stopAutoWalk, null);
    scene.currentMap.canPlayerWalk_vux9f0$ = () => true;
    tick();
    assert.deepEqual(position(), [13, 10]);
    key(39);
    assert.deepEqual(position(), [14, 10]);
});

test("自动走到事件格会触发剧情，剧情结束后留在原地", () => {
    const { host, scene, key, tick, position } = mapGame();
    const events = [];
    scene.currentMap.getEventNum_vux9f0$ = x => x === 12 ? 3 : 0;
    scene.scriptProcess.triggerEvent_za3lpa$ = id => {
        events.push(id);
        scene.scriptProcess.start();
    };
    scene.scriptProcess.process = () => scene.scriptProcess.stop();
    key(32);
    tick(20);
    assert.deepEqual(events, [43]);
    assert.deepEqual(position(), [12, 10]);
    assert.equal(host.stopAutoWalk, null);
});

test("剧情、战斗和菜单不接收自动走路，Esc 仍能打开菜单", () => {
    const { fmj, host, scene, key, position } = mapGame();
    scene.scriptProcess.start();
    key(32);
    assert.ok(!host.stopAutoWalk);
    scene.scriptProcess.stop();
    fmj.game.combat.IsActive = () => true;
    key(32);
    assert.ok(!host.stopAutoWalk);
    fmj.game.combat.IsActive = () => false;
    key(32);
    key(27);
    const menu = fmj.game.getCurScreen();
    assert.notEqual(menu, scene);
    key(32);
    assert.equal(fmj.game.getCurScreen(), menu);
    assert.equal(host.stopAutoWalk, null);
    assert.deepEqual(position(), [10, 10]);
});
