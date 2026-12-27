#!/usr/bin/env python3
"""修改伏魔记存档中角色属性的工具。

支持修改: level(等级), exp(经验), maxHP(最大生命), hp(当前生命),
          maxMP(最大法力), mp(当前法力), attack(攻击), defend(防御),
          speed(速度), lingli(灵力), luck(运气)

支持第 4 至 11 版游戏存档。数值包含当前装备的加成，卸装时仍会扣除加成。
第 6 版起同步修改对应的总值。游戏内显示仍受当前属性上限设置影响。

用法:
  # 查看存档中所有角色属性
  python3 tools/change_stat.py bbk-伏魔记-正式版-save-1.json

  # 修改等级（简写形式）
  python3 tools/change_stat.py bbk-伏魔记-正式版-save-1.json 柳清风:50

  # 修改经验值
  python3 tools/change_stat.py bbk-伏魔记-正式版-save-1.json 柳清风:exp=9999

  # 同时修改多个角色、多个属性
  python3 tools/change_stat.py bbk-伏魔记-正式版-save-1.json 柳清风:50 柳清风:exp=9999 慕容小梅:level=45

  # 直接覆盖原文件
  python3 tools/change_stat.py bbk-伏魔记-正式版-save-1.json 柳清风:exp=5000 --in-place
"""

import json
import sys
import os
from pathlib import Path
from typing import List, Tuple

# 属性定义：字段名 → (中文名, 相对于 level 的字节偏移)
STATS = {
    "level":   ("等级",   0),
    "maxHP":   ("最大HP", +2),
    "hp":      ("当前HP", +4),
    "maxMP":   ("最大MP", +6),
    "mp":      ("当前MP", +8),
    "attack":  ("攻击",   +10),
    "defend":  ("防御",   +12),
    "speed":   ("速度",   +14),
    "lingli":  ("灵力",   +16),
    "luck":    ("运气",   +18),
    "exp":     ("经验",   +20),
}

# Player.encode 在三组 BuffMan 之后按此顺序另存总值，包含已穿戴装备。
TOTAL_STATS = ("maxHP", "maxMP", "attack", "defend", "speed", "lingli", "luck")


def validate_stat(stat_key: str, value: int) -> None:
    if stat_key not in STATS:
        raise ValueError(f"未知属性 '{stat_key}'，可用: {', '.join(STATS)}")
    # 存档按两字节写入。等级与 change_level 保持一致，三项次要属性使用原机字节范围。
    low, high = 0, 65535
    if stat_key == "level":
        low, high = 1, 99
    elif stat_key in ("speed", "lingli", "luck"):
        high = 255
    if not low <= value <= high:
        raise ValueError(f"{stat_key} 的值 {value} 超出范围 {low}–{high}")


def read_u16_le(raw: bytes, off: int) -> int:
    if off + 2 > len(raw):
        raise ValueError("存档的角色数据不完整")
    return raw[off] | (raw[off + 1] << 8)


def read_stats(raw: bytes, name_off: int) -> dict:
    length = read_u16_le(raw, name_off)
    level_off = name_off + 2 + length
    name = raw[name_off + 2:level_off].decode("gbk")
    char = {"name": name, "level_offset": level_off}
    for stat_key, (_, rel_off) in STATS.items():
        char[stat_key] = read_u16_le(raw, level_off + rel_off)
    return char


def read_player(raw: bytes, pos: int, version: int) -> Tuple[dict, int]:
    # Player.encode：前 8 个整数中最后一个是法术链编号，有链才写已学数量。
    chain = read_u16_le(raw, pos + 14)
    char = read_stats(raw, pos + (18 if chain else 16))
    char["version"] = version
    pos = char["level_offset"] + 22 + 8 * 4  # 11 项属性和 8 个装备槽
    pos += 2 + 4 * read_u16_le(raw, pos)     # 私有法术，每项 type 和 index
    for _ in range(3 * 2):  # buff、debuff、atbuff 各存 value 和 round 两个数组
        count = read_u16_le(raw, pos)
        if count != 8:
            raise ValueError(f"{char['name']} 的状态数组长度异常")
        pos += 2 + count * 2
    if version >= 6:
        char["total_offset"] = pos
        pos += len(TOTAL_STATS) * 2
    if pos > len(raw):
        raise ValueError(f"{char['name']} 的属性记录不完整")
    return char, pos


def find_characters(data: str) -> List[dict]:
    """按 SaveLoadGame.write 定位角色表，不扫描地图、NPC 等无关数据。"""
    raw = bytes.fromhex(data)
    if len(raw) * 2 != len(data):
        raise ValueError("存档必须是连续的十六进制字符串")
    party = 2 + read_u16_le(raw, 0)  # 场景名
    if party < len(raw):
        marker = party + 2 + 2 * read_u16_le(raw, party)
        if raw[marker:marker + 2] == b"\x76\x61":
            version = read_u16_le(raw, marker + 2)
            if not 4 <= version <= 11:
                raise ValueError(f"不支持第 {version} 版游戏存档")
            # 6 个地图和脚本字段、2 个开关、ScriptProcess（v10 起两个 32 位计时器）。
            pos = marker + 4 + 12 + 2 + (10 if version >= 10 else 6)
            count = read_u16_le(raw, pos)
            if count > 26:
                raise ValueError("存档的角色数量异常")
            pos += 2
            results = []
            for _ in range(count):
                char, pos = read_player(raw, pos, version)
                results.append(char)
            return results

    # 调试工具也接受单独的姓名+属性或完整的 Player.encode 记录。没有版本头时，
    # 仅当末尾恰好多出七个总值才视作新版，避免写到其他数据中。
    if party + 22 == len(raw):
        return [read_stats(raw, 0)]
    char, end = read_player(raw, 0, 0)
    if end + 2 * len(TOTAL_STATS) == len(raw):
        char["total_offset"] = end
    elif end != len(raw):
        raise ValueError("无法识别存档的角色记录")
    return [char]


def parse_changes(args: List[str]) -> List[Tuple[str, str, int]]:
    """解析命令行参数中的修改指令。

    返回: [(角色名, 属性key, 新值), ...]

    支持格式:
      角色名:数值           → level=数值 (简写)
      角色名:属性key=数值   → 指定属性
    """
    changes = []
    for arg in args:
        if ":" not in arg:
            raise ValueError(f"修改指令格式错误: {arg}")
        name, rest = arg.split(":", 1)
        if "=" in rest:
            stat_key, val_str = rest.split("=", 1)
        else:
            # 简写：直接数字 = 等级
            stat_key = "level"
            val_str = rest

        try:
            value = int(val_str)
        except ValueError:
            raise ValueError(f"无法解析数值: {val_str}") from None
        validate_stat(stat_key, value)
        changes.append((name, stat_key, value))
    return changes


def v6_combat_total(raw: bytes, equip_off: int, stat_key: str, value: int, rom_id: str) -> int:
    """反推 v6 旧装备总值，让读档时的 GoodsEquipment.correctLegacyStats 只修正一次。"""
    # v6 曾把装备副属性的负数读成无符号字节。主属性和小于 128 的值不触发迁移。
    if value < 128:
        return value
    slots = []
    for pos in range(equip_off, equip_off + 8 * 4, 4):
        kind = read_u16_le(raw, pos)
        index = read_u16_le(raw, pos + 2)
        if not kind or not index or (kind == 7 if stat_key == "attack" else kind <= 5):
            continue
        slots.append((6, kind, index))
    if not slots:
        return value

    if __package__:
        from .dump_lqf import parse_lib
    else:
        from dump_lqf import parse_lib
    roms = Path(__file__).resolve().parents[1] / "rpg" / "roms"
    catalog = json.loads((roms / "catalog.json").read_text(encoding="utf-8"))
    filename = next((g["file"] for g in catalog if g["id"] == rom_id), None)
    if not filename:
        raise ValueError("第 6 版存档需要对应的游戏资源来换算装备攻防，请先在游戏内重新保存。")
    lib, offsets = parse_lib(roms / filename)
    # 读档按槽位正序修正，写回时逆序撤销同一修正。
    for item in reversed(slots):
        if item not in offsets:
            raise ValueError("找不到第 6 版存档中的装备，请核对游戏版本。")
        legacy = lib[offsets[item] + (0x19 if stat_key == "attack" else 0x18)]
        if legacy >= 128 and value >= legacy:
            value += legacy + (legacy & 0x7f)
    if value > 65535:
        raise ValueError("换算装备后的总值超过第 6 版存档上限")
    return value


def set_stat(data: str, name: str, stat_key: str, new_value: int,
             chars: List[dict], rom_id: str = "") -> str:
    """修改指定角色的某个属性值"""
    validate_stat(stat_key, new_value)
    stat_name, rel_off = STATS[stat_key]
    for c in chars:
        if c["name"] == name:
            raw = bytes.fromhex(data)
            off = c["level_offset"] + rel_off
            old_value = read_u16_le(raw, off)
            updates = [(off, new_value)]
            if "total_offset" in c and stat_key in TOTAL_STATS:
                total = new_value
                if c["version"] == 6 and stat_key in ("attack", "defend"):
                    total = v6_combat_total(raw, c["level_offset"] + 22, stat_key, new_value, rom_id)
                updates.append((c["total_offset"] + 2 * TOTAL_STATS.index(stat_key), total))
            for offset, value in updates:
                if read_u16_le(raw, offset) != value:
                    encoded = value.to_bytes(2, "little").hex().upper()
                    data = data[:offset * 2] + encoded + data[offset * 2 + 4:]
            print(f"  {name}.{stat_name}: {old_value} → {new_value}")
            return data
    print(f"  ⚠ 未找到角色: {name}")
    return data


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)

    save_path = sys.argv[1]

    with open(save_path) as f:
        save = json.load(f)

    data = save["data"]

    # 解析参数
    in_place = "--in-place" in sys.argv
    try:
        chars = find_characters(data)
        changes = parse_changes([a for a in sys.argv[2:] if a != "--in-place"])
    except ValueError as error:
        sys.exit(f"未修改存档。{error}")

    # 显示当前状态
    print("=== 当前存档角色 ===")
    for c in chars:
        print(f"\n  【{c['name']}】")
        print(f"    等级: {c['level']:>4}    经验: {c['exp']:>6}")
        print(f"    HP:   {c['hp']:>4} / {c['maxHP']:<4}   MP: {c['mp']:>4} / {c['maxMP']:<4}")
        print(f"    攻击: {c['attack']:>4}    防御: {c['defend']:>4}    速度: {c['speed']:>4}")
        print(f"    灵力: {c['lingli']:>4}    运气: {c['luck']:>4}")

    if not changes:
        print("\n─" * 50)
        print("用法示例:")
        print("  python3 tools/change_stat.py save.json 柳清风:50          # 改等级")
        print("  python3 tools/change_stat.py save.json 柳清风:exp=9999    # 改经验")
        print("  python3 tools/change_stat.py save.json 柳清风:hp=999      # 改当前HP")
        print(f"  可用属性: {', '.join(STATS.keys())}")
        return

    # 应用修改
    print("\n=== 修改属性 ===")
    new_data = data
    try:
        for name, stat_key, value in changes:
            new_data = set_stat(new_data, name, stat_key, value, chars, save.get("romId", ""))
    except (ValueError, OSError) as error:
        sys.exit(f"未修改存档。{error}")

    if new_data == data:
        print("\n没有发生变化。")
        return

    # 保存
    if in_place:
        out_path = save_path
        print(f"\n⚠ 直接覆盖原文件: {save_path}")
    else:
        base, ext = os.path.splitext(save_path)
        out_path = f"{base}-modified{ext}"
        print(f"\n保存到新文件: {out_path}")

    save["data"] = new_data
    save["exportedAt"] = None
    with open(out_path, "w") as f:
        json.dump(save, f, ensure_ascii=False, separators=(",", ":"))
    print("完成！")


if __name__ == "__main__":
    main()
