var lcdWidth = 16*10;
var lcdHeight = 16*6;
var dotSize = 2;

function getLCD() {
    var canvas = document.getElementById('lcd');
    if (canvas.getContext === undefined) {
        alert("你的浏览器不支持HTML5");
    }
    var ctx = canvas.getContext('2d');
    return ctx;
}

function lcdInit()
{
    var width = 16*10;
    var height = 16*6;

    bayeResizeScreen(width, height);

    if (bayeReadKey("baye/debug") === "1") {
        _bayeSetDebug(1);
    }
}

function bayeResizeScreen(width, height) {
    lcdWidth = width;
    lcdHeight = height;
    var canvas = document.getElementById('lcd');
    canvas.width = width * dotSize;
    canvas.height = height * dotSize
    _bayeSetLcdSize(lcdWidth, lcdHeight);
}

function lcdSetDotSize(s)
{
    dotSize = s;
}

/* 缓存 2D 上下文与 ImageData，避免每帧 getElementById/getContext/createImageData
   带来的分配与 GC；尺寸变化（bayeResizeScreen / lcdSetDotSize）时按需重建。 */
var lcdCtx = null;
var lcdImg = null;
var lcdImgW = 0;
var lcdImgH = 0;

/* 单色 LCD 位图纯变换：亮像素 src[i]!==0 → 不透明黑 (0,0,0,255)，
   灭像素 → 透明 (0,0,0,0)。rgba32 为 ImageData.data 的 Uint32 视图
   （小端：0xFF000000 即 R0 G0 B0 A255）。与旧逐像素 imageDot/imagePixel
   实现逐字节等价，抽成纯函数便于单测。 */
function lcdBlitMono(src, rgba32, len)
{
    for (var i = 0; i < len; i += 1) {
        rgba32[i] = src[i] ? 0xFF000000 : 0;
    }
}

function lcdFlushBuffer(buffer) {
    var w = lcdWidth * dotSize;
    var h = lcdHeight * dotSize;
    var len = w * h;

    if (!lcdCtx) lcdCtx = getLCD();

    if (!lcdImg || lcdImgW !== w || lcdImgH !== h) {
        lcdImg = lcdCtx.createImageData(w, h);
        lcdImgW = w;
        lcdImgH = h;
        lcdCtx.imageSmoothingEnabled = false;
    }

    // 整块读取 wasm 帧缓冲（typed-array view，零拷贝），单遍写入 RGBA：
    // 去掉每帧 len 次 getValue/imageDot 函数调用。步步高 dotSize=2 → 320×192≈6 万，
    // 魔塔 dotSize=1 → 160×96≈1.5 万。访问范围与旧逐像素实现完全一致，逐字节等价。
    var src = new Uint8Array(HEAPU8.buffer, buffer, len);
    var rgba32 = new Uint32Array(lcdImg.data.buffer);
    lcdBlitMono(src, rgba32, len);

    lcdCtx.putImageData(lcdImg, 0, 0);
}

function sendKey(key) {
    _bayeSendKey(key);
}

var 		VK_UP	=			0x22;
var 		VK_DOWN	=			0x23;
var 		VK_LEFT	=			0x24;
var 		VK_RIGHT=			0x25;
var 		VK_HELP	=			0x26;
var 		VK_ENTER=			0x27;
var 		VK_EXIT	=			0x28;

var 		VK_SEARCH	=		0x33;

function onKeyDown(e) {
    var event = e?e:window.event;
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    var target = event.target;
    if (target && (target.isContentEditable ||
        (target.closest && target.closest("input, textarea, select, [contenteditable=true]")))) return;
    if ((event.keyCode === 13 || event.keyCode === 32) && target &&
        (target.closest ? target.closest("a, button, summary") : /^(A|BUTTON|SUMMARY)$/i.test(target.tagName))) return;

    switch (event.keyCode) {
        case 13:
            sendKey(VK_ENTER);
            break;
        case 72:
            sendKey(VK_HELP);
            break;
        case 70:
            sendKey(VK_SEARCH);
            break;
        case 83:
            sendKey(VK_SEARCH);
            break;
        case 32:
            sendKey(VK_EXIT);
            break;
        case 27:
            sendKey(VK_EXIT);
            break;
        case 38:
            sendKey(VK_UP);
            break;
        case 40:
            sendKey(VK_DOWN);
            break;
        case 37:
            sendKey(VK_LEFT);
            break;
        case 39:
            sendKey(VK_RIGHT);
            break;
        default:
            return;
    }

    // 已映射的游戏按键阻止默认行为，避免方向键/空格滚动页面
    if (event.preventDefault) event.preventDefault();
    return false;
}

function bin2hex (s) {

  var i, l, o = "", n;

  s += "";

  for (i = 0, l = s.length; i < l; i++) {
    n = s.charCodeAt(i).toString(16)
    o += n.length < 2 ? "0" + n : n;
  }

  return o;
}

function getLibSelection(key) {
    // 新入口显式传递版本，避免受限存储、旧会话或其他标签页改变本次选择。
    // 只接受内置版本 ID，绝不把查询参数当作资源路径。
    if (window.BBKBackup && window.location.search) {
        var id = new URLSearchParams(window.location.search).get("lib");
        var profile = window.BBKBackup.getProfile("baye/" + id);
        if (profile) return key === "baye/libpath" ? "libs/" + id + ".lib" : profile.name;
    }
    // 标签页内的版本优先，首次访问时再使用上次选择。
    try {
        if (window.sessionStorage && window.sessionStorage[key]) return window.sessionStorage[key];
    } catch (e) {}
    try { return window.localStorage[key]; } catch (e) { return ""; }
}

function getLibPath() {
    return getLibSelection('baye/libpath') || "";
}

// 游戏页使用本页启动时加载的资源，不依赖共享设置或后续的版本选择。
var activeLibPath = "";

function getLibId(path) {
    path = path || activeLibPath || getLibPath();
    if (!path) return "";
    return path.split("/").pop().replace(/\.lib$/i, "");
}

// 存档按版本隔离：引擎的固定文件名映射为带版本后缀的 localStorage key，
// 让三个版本各自拥有独立的存档空间；版本设置项（baye/libname 等）不受影响
function bayeSaveKey(filename) {
    var libId = getLibId();
    if (!libId || filename.indexOf("baye//data//") !== 0) return filename;
    return filename + "@" + libId;
}

function setLibSelection(storage, title, path) {
    if (!storage) return;
    if (path) {
        storage['baye/libpath'] = path;
        storage['baye/libname'] = title;
    } else {
        storage.removeItem('baye/libpath');
        storage.removeItem('baye/libname');
    }
}

function getLibName() {
    return getLibSelection('baye/libname') || "步步高原版";
}

if (typeof(Storage) === "undefined") {
    alert("你的浏览器不支持存档");
}


String.prototype.format = function(args) {
    var result = this;
    if (arguments.length > 0) {
        if (arguments.length == 1 && typeof (args) == "object") {
            for (var key in args) {
                if(args[key]!=undefined){
                    var reg = new RegExp("({" + key + "})", "g");
                    result = result.replace(reg, args[key]);
                }
            }
        }
        else {
            for (var i = 0; i < arguments.length; i++) {
                if (arguments[i] != undefined) {
                    var reg = new RegExp("({[" + i + "]})", "g");
                    result = result.replace(reg, arguments[i]);
                }
            }
        }
    }
    return result;
}

function ajaxGet(path, callback, errorCallback) {
    var xhr = new XMLHttpRequest();
    var completed = false;

    function fail() {
        if (completed) return;
        completed = true;
        if (typeof errorCallback === "function") errorCallback();
    }

    xhr.open('GET', path, true);
    xhr.responseType = 'blob';
    xhr.timeout = 30000;

    xhr.onload = function(e) {
        if (this.status == 200) {
            completed = true;
            callback(this.response);
        } else {
            fail();
        }
    };
    xhr.onerror = fail;
    xhr.onabort = fail;
    xhr.ontimeout = fail;

    xhr.send();
}

var dynLib = null;

function loadLibFromUrl(url, then, errorCallback) {
    console.log("loading from " + url);
    ajaxGet(url, function(file){
        console.log("ajax ok");
        var reader = new FileReader();
        function failRead() {
            if (typeof errorCallback === "function") errorCallback();
        }
        reader.onload = function() {
            dynLib = bin2hex(reader.result);
            console.log("read ok");
            then();
        };
        reader.onerror = failRead;
        reader.onabort = failRead;
        try {
            reader.readAsBinaryString(file);
        } catch (error) {
            failRead();
        }
    }, errorCallback);
}

function showGameLoadError(message) {
    var element = document.getElementById("game-load-error");
    if (!element) {
        if (message) alert(message);
        return;
    }
    element.textContent = message || "";
    element.hidden = !message;
}

function bayeMain() {
    var url = getLibPath();
    if (!url) {
        window.location.href = "index.html";
        return;
    }
    activeLibPath = url;
    loadLibFromUrl(url, function(){
        // bridge.js 先注册了 DOM ready 回调。即使 ROM 已缓存，也要等桥接方法装好。
        $(function () { _main(); });
    }, function() {
        showGameLoadError("游戏数据载入失败，请检查网络后刷新重试。");
    });
}

function chooseLib(title, path, self_) {
    var self = $(self_);
    self.attr("disabled", "disabled");

    try {
        setLibSelection(window.sessionStorage, title, path);
    } catch (e) {
        // 配额耗尽时仍可能允许删除旧选择，备份页即可沿用本地选择。
        try { setLibSelection(window.sessionStorage, "", ""); } catch (ignored) {}
    }
    try { setLibSelection(window.localStorage, title, path); } catch (e) {}
    redirect(null, path);
}


function loadDetail(id, path) {
    var e = $(id);
    if (e.is(":hidden")) {
        if (e.html().length > 0) {
            e.show();
        } else {
            $.get(path, {}, function(text) {
                e.html(text.replace(/(?:\r\n|\r|\n)/g, '<br />'));
                e.show();
            });
        }
    } else {
        e.hide();
    }
}

function loadLibLists(container) {

    $.ajax({
         type:"GET",
         url:"libs.json",
         dataType:"json",
     }).success(function(json) {
        var tpl = $("#item_temp").html();

        html = "";
        for (i in json) {
            html += tpl.format(
            {
             title: json[i]["title"],
             num: ("0" + (parseInt(i, 10) + 1)).slice(-2),
             libpath: json[i]["path"],
             descid: i,
             descpath: json[i]["path"]+'.txt',
            }
            );
        }
        $(container).html(html);
    });
}

function redirect(page, path) {
    if (!path && !getLibPath()) {
        window.location.href = "index.html";
        return;
    }
    var isMobile = false;
    if(navigator.userAgent.match(/(iPhone|iPod|Android|ios|Mobile|ARM)/i)){
        // 移动端统一为 portal 虚拟按键页 m.html（与魔塔/RPG 同款），不再按操作模式分流
        page = page || "m.html";
        isMobile = true;
    } else {
        page = "pc.html";
        isMobile = false;
    }
    var now = new Date().getTime() / 1000;
    var hash = isMobile ? "#" + now : "";
    var query = path ? "?lib=" + encodeURIComponent(getLibId(path)) : "?name=" + getLibName();
    window.location.href = page + query + hash;
}

function goHome() {
    window.location.href = "../index.html";
}

// --------- Engine callbacks ---------

function bayeFlushLcdBuffer(buffer) {
    lcdFlushBuffer(buffer);
}

function bayeStart() {
    _bayeSetLcdSize(lcdWidth, lcdHeight);
}

function bayeExit() {
    // 某些独立游戏（如魔塔）会把 VK_EXIT 同时用于游戏内取消/返回。
    // 这些页面关闭自动导航后，按键仍会发送给引擎，但不会被带回门户首页。
    if (window.bayeExitToHome === false) return;
    goHome();
}

function bayeLoadFileContent(filename) {
    console.log("Loading " + filename);
    if (filename == 'baye//data/dat.lib') {
        return dynLib;
    }
    var part = bayeSavePart(filename);
    if (!part) return bayeReadKey(bayeSaveKey(filename));
    if (!part.profile) return null;
    // 引擎先读偶数文件，再读奇数文件。两次回调间可能有人在另一页还原。
    // 菜单单独预读偶数文件时，每次都重取快照，不会复用上次列档的内容。
    var key = part.profile.slotKey(part.slot);
    if (part.index === 1 && pendingLoads[key] !== undefined) {
        var snapshot = pendingLoads[key];
        delete pendingLoads[key];
        return snapshot && snapshot[1];
    }
    var files = window.BBKBackup.readSlotFiles(part.profile, part.slot, bayeReadKey);
    if (part.index === 0) pendingLoads[key] = files;
    return files && files[part.index];
}

// iBaye 按顺序写入 sango(2n) 和 sango(2n+1)。第一部分只暂存在本页，
// 收齐后复用备份还原的整槽提交。魔塔及其它文件仍按原来的方式写入。
var pendingLoads = Object.create(null);
var pendingSave = null;

function bayeSavePart(filename) {
    var match = /^baye\/\/data\/\/sango([0-5])\.sav$/.exec(filename);
    if (!activeLibPath || !match) return null;
    var profile = window.BBKBackup.getProfile("baye/" + getLibId());
    var number = Number(match[1]);
    return { profile: profile, slot: Math.floor(number / 2), index: number % 2 };
}

function bayeReadKey(key) {
    try {
        var value = window.localStorage[key];
        return value === undefined ? null : value;
    } catch (error) {
        showGameLoadError("浏览器存储不可用，无法读取或保存进度。");
        return null;
    }
}

function bayeSaveFileContent(filename, content) {
    console.log("Saving " + filename);
    try {
        var part = bayeSavePart(filename);
        if (!part) {
            window.localStorage[bayeSaveKey(filename)] = content;
            return;
        }
        if (part.index === 0) {
            pendingSave = { slot: part.slot, content: content };
            return;
        }
        var first = pendingSave;
        pendingSave = null;
        if (!first || first.slot !== part.slot || !window.BBKBackup.applyRestore(
            part.profile, part.slot, [first.content, content],
            function (key, value) { window.localStorage[key] = value; },
            bayeReadKey,
            function (key) { window.localStorage.removeItem(key); }
        )) throw new Error("未能写入完整存档");
        showGameLoadError("");
    } catch (e) {
        showGameLoadError("存档写入失败，请检查浏览器存储权限及剩余空间后重试。");
        console.warn("bayeSaveFileContent failed: " + e);
    }
}

Module = {};
Module.memoryInitializerPrefixURL = "../baye-engine/";
Module.TOTAL_MEMORY = 16777216 * 3;
Module.noInitialRun = true;
