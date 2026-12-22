(function (global) {
    "use strict";

    // 两套模拟器的 ROM ID 不同，按显示名匹配正篇和修订版，排除续作与外传。
    function supportsGame(name) {
        return /^伏魔记(?:$|[\s_-]*v?1\.|完美版|怀旧终曲|经典版|WG版)/i.test(name);
    }

    function bind(onOpen, onClose) {
        var link = document.getElementById("fmj-guide-open");
        var dialog = document.createElement("dialog");
        if (dialog.showModal) {
            link.setAttribute("aria-haspopup", "dialog");
            link.addEventListener("keydown", function (event) {
                if (event.key === "Enter") event.stopPropagation();
            });
            link.addEventListener("click", function (event) {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                // 首次打开才加载，关闭后保留章节、搜索词与阅读位置。
                if (!dialog.isConnected) {
                    dialog.className = "about-dialog fmj-guide-dialog";
                    dialog.setAttribute("aria-label", "伏魔记攻略");
                    dialog.innerHTML =
                        '<form method="dialog"><strong>伏魔记攻略</strong>' +
                        '<button class="device-button" autofocus>返回游戏</button></form>' +
                        '<iframe title="伏魔记通关攻略"></iframe>';
                    dialog.querySelector("iframe").src = link.href;
                    document.body.appendChild(dialog);
                }
                // 关闭时浏览器会立即恢复原焦点，避免下一次 Enter 又打开攻略。
                link.blur();
                dialog.showModal();
                onOpen();
            });
            dialog.addEventListener("keydown", function (event) { event.stopPropagation(); });
            dialog.addEventListener("close", onClose);
        }
        return {
            setGame: function (name) { link.hidden = !supportsGame(name); },
            get open() { return dialog.open; }
        };
    }

    global.BBKFmjGuide = { bind: bind, supportsGame: supportsGame };
}(typeof window !== "undefined" ? window : globalThis));
