#!/usr/bin/env node
// gam2lib.mjs — 从步步高原生 .gam 包中提取内嵌的 fmj 引擎 .lib 资源库。
//
// .gam 内部在某个偏移处内嵌了一个完整、标准的 .lib（与 rpg/roms/*.lib 同源，
// 实测与 fmj.kt 自带的 fmj.lib 逐字节相同）。本脚本动态定位并截取它，无需
// 逆向任何资源格式。提取算法与 rpg/app.js 的 extractLibFromGam 保持一致。
import { readFile, writeFile, readdir, stat, lstat, realpath, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---- 提取算法 ----
// lib 布局：头部 0x10 字节；索引表 @0x10 每条 3 字节(resType,type,index)遇 0xff 止；
// 偏移表 @0x2000 每条 3 字节(block,low,high)；定位 offset=block*0x4000+(high<<8|low)。
// ResType 取值 1-12。
function validateEmbeddedLib(u, base) {
    const libLen = u.length - base;
    if (libLen < 0x4000) return false;
    let i = base + 0x10;
    let j = base + 0x2000;
    let count = 0;
    while (i < u.length && u[i] !== 0xff) {
        const resType = u[i];
        if (resType < 1 || resType > 12) return false;
        i += 3;
        if (j + 3 > u.length) return false;
        const block = u[j];
        const low = u[j + 1];
        const high = u[j + 2];
        j += 3;
        if (block * 0x4000 + ((high << 8) | low) >= libLen) return false;
        count += 1;
        if (count > 10000) return false;
    }
    return count > 0;
}

export function extractLibFromGam(bytes) {
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 4; i + 3 <= u.length; i += 1) {
        if (u[i] === 0x4c && u[i + 1] === 0x49 && u[i + 2] === 0x42 &&
                validateEmbeddedLib(u, i)) {
            return u.slice(i);
        }
    }
    throw new Error("未找到有效的内嵌 lib（可能不是 fmj 引擎的 .gam）");
}

// 统计资源条数（用于日志）
function countResources(u) {
    let i = 0x10;
    let n = 0;
    while (i < u.length && u[i] !== 0xff) {
        i += 3;
        n += 1;
    }
    return n;
}

// ---- CLI ----
const HELP = `gam2lib — 从 .gam 提取内嵌 .lib

用法:
  node scripts/gam2lib.mjs <input.gam> [更多.gam ...]   转换为同名 .lib（同目录）
  node scripts/gam2lib.mjs <input.gam> -o <out.lib>     指定输出路径
  node scripts/gam2lib.mjs <目录>                       批量处理目录下所有 .gam
  node scripts/gam2lib.mjs <input.gam> --install <id> <名称>
        按名称生成中文 .lib 文件，登记到 rpg/roms/catalog.json。更新已有 ID 时保留文件名。
        ID 不得使用 local- 前缀，也不能与已生成的 4988 版或电子词典存档冲突。`;

async function expandInput(p) {
    const s = await stat(p);
    if (!s.isDirectory()) return [p];
    const entries = await readdir(p, { withFileTypes: true });
    const out = [];
    for (const e of entries) {
        const sub = path.join(p, e.name);
        if (e.isDirectory()) {
            out.push(...(await expandInput(sub)));
        } else if (/\.gam$/i.test(e.name)) {
            out.push(sub);
        }
    }
    return out;
}

function defaultOutput(inputGam) {
    if (!/\.gam$/i.test(inputGam)) throw new Error(`非 .gam 输入请用 -o 指定输出路径：${inputGam}`);
    return inputGam.replace(/\.gam$/i, ".lib");
}

// 目标已存在时按设备及 inode 区分，以识别软链接、硬链接及路径别名。
// 新目标则展开父目录软链接，以便在写出首个文件前发现整批的重名冲突。
async function fileIdentity(file) {
    let parent = file;
    const suffix = [];
    while (!existsSync(parent)) {
        const link = await lstat(parent).catch(error => {
            if (error.code !== "ENOENT") throw error;
        });
        if (link?.isSymbolicLink()) throw new Error("输出路径包含失效的符号链接：" + parent);
        suffix.unshift(path.basename(parent));
        parent = path.dirname(parent);
    }
    // mkdir -p 创建目录后，原本不存在的 out/../a.gam 也会指回现有的 a.gam。
    const resolved = suffix.length ? path.join(await realpath(parent), ...suffix) : file;
    if (!existsSync(resolved)) return "path:" + resolved;
    const info = await stat(resolved, { bigint: true });
    if (!info.isFile()) throw new Error("不是普通文件：" + file);
    return `file:${info.dev}:${info.ino}`;
}

async function checkOutputs(inputs, outputs) {
    const sources = new Set();
    const targets = new Set();
    const newFiles = new Set();
    for (const input of inputs) sources.add(await fileIdentity(input));
    for (const output of outputs) {
        const key = await fileIdentity(output);
        if (sources.has(key)) throw new Error("输出将覆盖输入文件：" + output);
        if (targets.has(key)) throw new Error("多个输出指向同一文件：" + output);
        targets.add(key);
        if (key.startsWith("path:")) newFiles.add(output);
    }
    return newFiles;
}

// 两个引擎共享 sav/gamesave<槽位>-<ID>，旧版 4988 还会追加 .ts 和 .screenshot。
// 在更新后的目录上校验，既允许原 ID 更新，又能识别手工添加的重复项。
function validateCatalogIds(rpg, eebbk) {
    const owners = new Map();
    function reserve(id, source) {
        if (typeof id !== "string" || !id || id.trim() !== id) {
            throw new Error(`无效的游戏 ID：${source}，请检查空白字符`);
        }
        if (id.startsWith("local-")) throw new Error(`游戏 ID 使用了本地导入保留前缀 local-：${id}`);
        if (owners.has(id)) throw new Error(`存档 ID 冲突：${id}（${owners.get(id)} 与 ${source}）`);
        owners.set(id, source);
    }
    for (const { id } of [{ id: "__home__" }, ...eebbk]) {
        reserve(id, id === "__home__" ? "电子词典系统" : "eebbk/roms/catalog.json");
        reserve(id + ".ts", "电子词典存档时间");
        reserve(id + ".screenshot", "电子词典截图");
    }
    for (const { id, nativeGam, unsupported } of rpg) {
        reserve(id, "rpg/roms/catalog.json");
        // 与 rpg/app.js 的 playableCatalog 一致，旧版和 4988 版各自占用独立 ID。
        if (nativeGam && !unsupported) reserve(id + "-4988", id + " 的 4988 版");
    }
}

async function planInstall(id, name) {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const romsDir = path.join(root, "rpg", "roms");
    const catPath = path.join(romsDir, "catalog.json");
    const catalog = JSON.parse(await readFile(catPath, "utf8"));
    const idx = catalog.findIndex((g) => g.id === id);
    const file = catalog[idx]?.file ?? name.trim().replace(/（/g, "(").replace(/）/g, ")")
        .replace(/——|－/g, "-") + ".lib";
    if (/[\\/]/.test(file) || file === ".lib") throw new Error("无效的游戏文件名");
    const libPath = path.join(romsDir, file);
    if (idx < 0 && existsSync(libPath)) throw new Error("游戏文件已存在：" + file);
    const entry = { ...catalog[idx], id, name, file };
    if (idx >= 0) catalog[idx] = entry;
    else catalog.push(entry);
    const nativeCatalog = path.join(root, "eebbk", "roms", "catalog.json");
    validateCatalogIds(catalog, JSON.parse(await readFile(nativeCatalog, "utf8")));
    const body = catalog.map((g) => "  " + JSON.stringify(g)).join(",\n");
    return { libPath, catPath, catalogText: "[\n" + body + "\n]\n" };
}

async function convertOne(inputGam, outputLib, createOnly) {
    const gam = new Uint8Array(await readFile(inputGam));
    const lib = extractLibFromGam(gam);
    await mkdir(path.dirname(outputLib), { recursive: true });
    await writeFile(outputLib, lib, { flag: createOnly ? "wx" : "w" });
    return { lib, outputLib };
}

async function main() {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
        console.log(HELP);
        return;
    }

    let output = null;
    let install = null;
    const inputs = [];
    for (let k = 0; k < argv.length; k += 1) {
        const a = argv[k];
        if (a === "-o" || a === "--output") {
            if (output !== null || !argv[k + 1]) throw new Error("-o 需要且只接受一个输出路径");
            output = argv[++k];
        } else if (a === "--install") {
            if (install) throw new Error("--install 只能指定一次");
            install = { id: argv[++k], name: argv[++k] };
        } else {
            inputs.push(a);
        }
    }

    if (install && (!install.id || !install.name)) {
        console.error("--install 需要提供 <id> 和 <名称> 两个参数");
        process.exit(2);
    }
    if (install && output) throw new Error("--install 与 -o 不能同时使用");

    let files = [];
    for (const p of inputs) {
        if (!existsSync(p)) throw new Error(`找不到: ${p}`);
        files.push(...(await expandInput(p)));
    }
    files = [...new Set(files)];
    if (files.length === 0) {
        console.error("没有可处理的 .gam 文件");
        process.exit(1);
    }
    if ((output || install) && files.length !== 1) {
        console.error(`${install ? "--install" : "-o/--output"} 仅支持单个输入 .gam`);
        process.exit(2);
    }
    const plan = install && await planInstall(install.id, install.name);
    const outputs = files.map(file => plan?.libPath || output || defaultOutput(file));
    const newFiles = await checkOutputs(files, plan ? [...outputs, plan.catPath] : outputs);

    let failures = 0;
    for (const [i, inputGam] of files.entries()) {
        try {
            const { lib, outputLib } = await convertOne(inputGam, outputs[i], newFiles.has(outputs[i]));
            if (plan) await writeFile(plan.catPath, plan.catalogText, "utf8");
            console.log(
                `${inputGam} -> ${outputLib} (${lib.length} 字节, ${countResources(lib)} 资源)${plan ? " [已收录]" : ""}`
            );
        } catch (e) {
            console.error(`失败: ${inputGam} — ${e.message}`);
            failures += 1;
        }
    }
    if (failures > 0) process.exitCode = 1;
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
