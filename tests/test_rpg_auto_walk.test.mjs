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
    const buttons = Array.from({ length: 2 }, () => ({
        setAttribute(name, value) { this[name] = value; }
    }));
    sandbox.document.querySelectorAll = selector => selector === "[data-auto-walk]" ? buttons : [];
    const assertEnabled = enabled => {
        for (const button of buttons) assert.equal(button["aria-pressed"], String(enabled));
        assert.equal(!!sandbox.game.stopAutoWalk, enabled);
    };
    const key = keyCode => {
        body.onkeydown({ keyCode });
        body.onkeyup({ keyCode });
    };
    const tick = (count = 5) => {
        for (let i = 0; i < count; i++) fmj.game.update_s8cxhz$(sandbox.typescript.Long.fromInt(40));
    };
    const position = () => [player.posInMap.x, player.posInMap.y];
    return { fmj, scene, host: sandbox.game, body, key, tick, position, assertEnabled };
}

test("空格只切换连走，按方向键才起步，转向后沿新方向继续", () => {
    const { host, body, key, tick, position } = mapGame();
    key(32);
    body.onkeydown({ keyCode: 32, repeat: true });
    tick(13);
    assert.deepEqual(position(), [10, 10]);
    assert.ok(host.stopAutoWalk);
    key(38);
    body.onkeydown({ keyCode: 38, repeat: true });
    tick(4);
    assert.deepEqual(position(), [10, 9]);
    tick(5);
    assert.deepEqual(position(), [10, 8]);
    key(37);
    tick(1);
    assert.deepEqual(position(), [9, 8]);
    tick(10);
    assert.deepEqual(position(), [7, 8]);
    key(32);
    tick(10);
    assert.deepEqual(position(), [7, 8]);
    key(40);
    tick(10);
    assert.deepEqual(position(), [7, 9]);
});

test("触控和键盘共用连走开关，重新开启不会沿上次方向起步", () => {
    const { host, body, key, tick, position } = mapGame();
    host.toggleAutoWalk();
    tick(10);
    assert.deepEqual(position(), [10, 10]);
    body.onpointerdown({ target: { id: "4" } });
    body.onpointerup({ target: { id: "4" } });
    tick();
    assert.deepEqual(position(), [12, 10]);
    key(32);
    key(32);
    tick(10);
    assert.deepEqual(position(), [12, 10]);
    key(40);
    tick();
    host.toggleAutoWalk();
    tick(10);
    assert.deepEqual(position(), [12, 12]);
});

test("撞墙只停步，解除阻挡后等方向键重新连走", () => {
    const { assertEnabled, scene, key, tick, position } = mapGame();
    key(32);
    key(39);
    tick(20);
    assert.deepEqual(position(), [13, 10]);
    assertEnabled(true);
    scene.currentMap.canPlayerWalk_vux9f0$ = () => true;
    tick();
    assert.deepEqual(position(), [13, 10]);
    key(39);
    tick();
    assert.deepEqual(position(), [15, 10]);
    key(32);
    assertEnabled(false);
    tick();
    assert.deepEqual(position(), [15, 10]);
});

test("自动走到事件格会触发剧情，剧情结束后留在原地并保留连走", () => {
    const { assertEnabled, scene, key, tick, position } = mapGame();
    const events = [];
    scene.currentMap.getEventNum_vux9f0$ = x => x === 12 ? 3 : 0;
    scene.scriptProcess.triggerEvent_za3lpa$ = id => {
        events.push(id);
        scene.scriptProcess.start();
    };
    scene.scriptProcess.process = () => scene.scriptProcess.stop();
    key(32);
    key(39);
    tick(20);
    assert.deepEqual(events, [43]);
    assert.deepEqual(position(), [12, 10]);
    assertEnabled(true);
    key(37);
    tick();
    assert.deepEqual(position(), [10, 10]);
});

test("换地图只停步，不沿旧方向移动，按方向键仍能连走", () => {
    const { scene, key, tick, position, assertEnabled } = mapGame();
    key(32);
    key(39);
    const oldMap = scene.currentMap;
    scene.loadMap_tjonv8$(1, 1, 0, 0);
    assert.notEqual(scene.currentMap, oldMap);
    scene.currentMap.canPlayerWalk_vux9f0$ = () => true;
    scene.currentMap.getEventNum_vux9f0$ = () => 0;
    const arrival = position();
    tick(10);
    assert.deepEqual(position(), arrival);
    assertEnabled(true);
    key(37);
    tick();
    assert.deepEqual(position(), [arrival[0] - 2, arrival[1]]);
});

test("重建主场景保留连走，页面暂停回调作用于新场景", () => {
    const { fmj, host, scene, key, tick, position, assertEnabled } = mapGame();
    const { game } = fmj;
    const player = scene.player;
    key(32);
    key(39);
    game.changeScreen_gacx6e$(fmj.ScreenViewType.SCREEN_MAIN_GAME);
    assert.notEqual(game.mainScene, scene);
    game.mainScene.scriptProcess.stop();
    game.mainScene.currentMap_say9n7$_0 = scene.currentMap;
    game.playerList.add_11rb$(player);
    player.setPosInMap_vux9f0$(10, 10);
    tick();
    assert.deepEqual(position(), [10, 10]);
    key(40);
    tick();
    assert.deepEqual(position(), [10, 12]);
    host.stopAutoWalk();
    tick();
    assert.deepEqual(position(), [10, 12]);
    assertEnabled(true);
    key(32);
    assertEnabled(false);
});

test("剧情、战斗和菜单不处理连走开关，菜单保留方向键连按", () => {
    const { fmj, host, body, scene, key, tick, position, assertEnabled } = mapGame();
    scene.scriptProcess.start();
    key(32);
    assert.ok(!host.stopAutoWalk);
    scene.scriptProcess.stop();
    fmj.game.combat.IsActive = () => true;
    key(32);
    assert.ok(!host.stopAutoWalk);
    fmj.game.combat.IsActive = () => false;
    key(32);
    key(39);
    key(27);
    const menu = fmj.game.getCurScreen();
    assert.notEqual(menu, scene);
    key(32);
    assert.equal(fmj.game.getCurScreen(), menu);
    assertEnabled(true);
    const selected = menu.mSelIndex_0;
    body.onkeydown({ keyCode: 40, repeat: true });
    assert.equal(menu.mSelIndex_0, (selected + 1) % 4);
    key(27);
    assert.equal(fmj.game.getCurScreen(), scene);
    tick();
    assert.deepEqual(position(), [11, 10]);
    key(38);
    tick();
    assert.deepEqual(position(), [11, 8]);
});

test("网页弹窗关闭后，Esc 的连发和松键都不会打开游戏菜单", () => {
    const { fmj, body, scene, key, position } = mapGame();
    // 模拟网页拦截按下，关闭弹窗后松开。内核从未收到首次按下。
    body.onkeydown({ keyCode: 27, repeat: true });
    body.onkeyup({ keyCode: 27 });
    assert.equal(fmj.game.getCurScreen(), scene);
    assert.deepEqual(position(), [10, 10]);
    key(27);
    assert.notEqual(fmj.game.getCurScreen(), scene);
});
