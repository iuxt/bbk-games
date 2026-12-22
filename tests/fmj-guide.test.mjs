import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

await import("../js/fmj-guide.js");

test("攻略覆盖两个目录中的伏魔记正篇，排除外传、续作和其他游戏", () => {
    const { supportsGame } = globalThis.BBKFmjGuide;
    for (const folder of ["rpg", "eebbk"]) {
        const catalog = JSON.parse(readFileSync(folder + "/roms/catalog.json", "utf8"));
        const games = catalog.filter(game => supportsGame(game.name));
        assert.deepEqual(games.map(game => game.id).sort(), folder === "rpg"
            ? ["fmj_zsb", "fmj_wmb", "fmj_rpg", "fmj-jdb", "fmj-wgb"].sort()
            : ["伏魔记-1.0", "伏魔记-1.2", "伏魔记-1.3", "伏魔记完美版1.0", "伏魔记怀旧终曲v1.0(原版精修)"].sort());
    }
    assert.ok(supportsGame("伏魔记-1.3"));
    assert.ok(supportsGame("伏魔记"));
});

test("搜索正文只展开匹配章节，清除后恢复阅读状态", () => {
    const html = readFileSync("fmj-guide.html", "utf8");
    function element() {
        return { addEventListener(type, handler) { this[type] = handler; } };
    }
    const chapters = Array.from(html.matchAll(/<details( open)?>([\s\S]*?)<\/details>/g),
        ([, open, textContent]) => ({ ...element(), open: !!open, textContent }));
    const nodes = { query: element(), toggle: element(), result: element() };
    const document = {
        ...element(),
        getElementById: id => nodes[id],
        querySelectorAll: () => chapters,
        querySelector: () => element()
    };
    let closed = false;
    const dialog = { close() { closed = true; } };
    vm.runInNewContext(html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>")),
        { document, window: { scrollTo() {}, frameElement: { closest: () => dialog } } });
    chapters[1].open = true;
    const previous = chapters.map(chapter => chapter.open);
    nodes.query.value = "  泽伟补命术 ";
    nodes.query.input();
    const visible = chapters.filter(chapter => !chapter.hidden);
    assert.equal(visible.length, 1);
    assert.ok(visible[0].open);
    assert.match(visible[0].textContent, /愚人居/);
    nodes.query.value = "不存在的法术";
    nodes.query.input();
    assert.ok(chapters.every(chapter => chapter.hidden));
    assert.match(nodes.result.textContent, /没有匹配/);
    const escape = { key: "Escape", target: nodes.query, preventDefault() {} };
    document.keydown(escape);
    assert.equal(closed, false);
    nodes.toggle.click();
    assert.ok(chapters.every(chapter => !chapter.hidden));
    assert.deepEqual(chapters.map(chapter => chapter.open), previous);
    document.keydown(escape);
    assert.equal(closed, true);
});
