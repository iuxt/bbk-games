// 伏魔记 (addresses for 1.3): observe the original SRS player at $0d0c5 and render the
// currently visible frames with its masked LCD blitter at $18000.
#include "fmj_cpu.h"
#include <stdlib.h>

enum { ARGS = 0x3f00, LCD = 0x3200, IMAGE_TABLE = 0x4800, SRS = 0x9000 };
static uint8_t commands[0x4000], player_code[0x4000], blitter[0x4000], opaque_blitter[0x4000], formation[0x4000];

static s6502_t cpu_at(int address, int a) {
    put_word(0x28, ARGS);
    put_word(0x2a, 0x2900);
    put_word(0x1fe, 0x03ff);
    return (s6502_t){.pc = address, .sp = 0xfd, .ac = a};
}

static uint32_t visible_pixels(int sp) {
    // 纵向版 $1802e 的跳转跨过 0x48 字节。每 8 行占 159 字节，低位在上。
    const int vertical = blitter[0x2f] == 0x48;
    uint8_t scratch[0x200];
    memcpy(scratch, ram, sizeof scratch);
    memset(ram + LCD, 0, 160 * 96 / 8);
    const int first = ram[sp + 0x1e], last = first + ram[sp + 0x0d];
    for (int i = first; i <= last; i++) {
        if (ram[word(sp + 3) + i - first] <= 1) continue;
        const int frame = SRS + 6 + 5*i;
        int image = ram[frame + 4];
        if (image >= ram[SRS + 3]) continue;
        int header = word(IMAGE_TABLE + 2*image);
        const int masked = ram[header + 5] == 2;
        const int x = (uint8_t)(ram[frame] + ram[sp + 0x30]);
        int y = (int8_t)(ram[frame + 1] + ram[sp + 0x31]);
        int height = ram[header + 3], width = ram[header + 2];
        // 离屏数据不应改写隔离测试的图片地址表。
        if (y >= 96) continue;
        put_word(0x28, 0x4e00);
        put_word(0x4e03, header + 6);
        int routine;
        if (masked) {
            memcpy(ram + 0x5000, blitter, sizeof blitter);
            ram[0x4e01] = width;
            ram[0x4e02] = height;
            routine = 0x5000;
        } else {
            memcpy(ram + 0x5000, opaque_blitter, sizeof opaque_blitter);
            if (y < 0) { height += y; y = 0; }
            if (y + height > 96) height = 96 - y;
            if (height <= 0 || width <= 0) continue;
            ram[0x4e01] = x + width - 1;
            ram[0x4e02] = y + height - 1;
            put_word(0x4e05, LCD);
            ram[0x4e07] = 0;
            routine = 0x5b18;
        }
        ram[0x4e00] = y;
        put_word(0x1fe, 0x03ff);
        s6502_t cpu = {.pc = routine, .sp = 0xfd, .ac = x};
        s6502_exec(&cpu, 5000000);
        if (cpu.pc == 0xd2f7 && word(0x26) == 0xeaec) {
            // Firmware helper for computing the row address.
            int offset = ram[0x2085] * ram[0x2087];
            ram[0x2089] = offset;
            ram[0x2085] = offset >> 8;
            cpu.pc = 0x4ff0;
            s6502_exec(&cpu, 5000000);
        }
        if (cpu.pc != 0x401) {
            fprintf(stderr, "blitter stopped at %04x for SRS %d\n", cpu.pc, ram[SRS + 1]);
            exit(6);
        }
    }
    memcpy(ram, scratch, sizeof scratch);
    memcpy(ram + 0x5000, player_code, sizeof player_code);
    uint32_t hash = 2166136261u;
    for (int j = 0; j < 1920; j++) {
        uint8_t bits = ram[LCD + j];
        if (vertical) {
            int y = j / 20;
            bits = 0;
            for (int i = 0; i < 8; i++) {
                int x = j % 20 * 8 + i;
                bits <<= 1;
                if (x < 159) bits |= ram[LCD + y / 8 * 159 + x] >> (y % 8) & 1;
            }
        }
        hash = (hash ^ bits) * 16777619u;
    }
    return hash;
}

int main(void) {
    if (fread(ram + 0xd000, 8192, 1, stdin) != 1 ||
        fread(player_code, sizeof player_code, 1, stdin) != 1 ||
        fread(blitter, sizeof blitter, 1, stdin) != 1 ||
        fread(opaque_blitter, sizeof opaque_blitter, 1, stdin) != 1 ||
        fread(formation, sizeof formation, 1, stdin) != 1 ||
        fread(commands, sizeof commands, 1, stdin) != 1) return 1;

    // 1.0 and 1.2 use shorter stack frames and a later formation routine.
    const int legacy = !memcmp(commands + 0x11a9, "\xa9\xc8\x85\x23", 4);
    const int dispatch = legacy ? 0x61a9 : 0x612a;
    const int formation_entry = legacy ? 0x7f8c : 0x7e7b;
    // Resource lookup operand, tick loop and LCD pointer vary by build.
    const int lookup = 0x8f00 + player_code[0x111f];
    const int lcd_pointer = blitter[0x22] | blitter[0x23] << 8;
    const int tick = lookup == 0x8f3d ? 0x6729 : player_code[0x170f] == 0xa0 ? 0x670f : 0x676a;
    const uint8_t tick_start = player_code[tick - 0x5000];
    player_code[tick - 0x5000] = 0; // Stop at the SRS loop, before the next rendering pass.
    ram[0xd2f6] = ram[0xe889] = 0;

    uint8_t input[3];
    while (fread(input, sizeof input, 1, stdin) == 1) {
        if (fread(ram + SRS, 0x4000, 1, stdin) != 1) return 2;
        memset(ram, 0, 0x5000);
        ram[0x4ff0] = 0x60;
        put_word(lcd_pointer, LCD);
        s6502_t cpu;
        int x = 0, y = 0, use_formation = 1;
        if (input[2] == 1) {
            // Run the player's actual offset decision up to its first far
            // call. This may invoke the SRS player directly, skipping $7e7b.
            memcpy(ram + 0x5000, commands, sizeof commands);
            const int locals = ARGS + (legacy ? 0x16 : 0x18);
            ram[locals] = input[1]; // target slot
            ram[locals + 2] = input[0]; // target side
            ram[locals + 5] = ram[SRS + 1];
            cpu = cpu_at(dispatch, 0);
            s6502_exec(&cpu, 500000);
            if (cpu.pc != 0xd2f7) return 7;
            int dest = word(word(0x26)), sp = word(0x28);
            if (dest == 0x60c5) {
                use_formation = 0;
                x = ram[sp + 2];
                y = ram[sp + 3];
            } else if (dest != formation_entry || cpu.ac != input[1] || ram[sp + 4] != input[0]) {
                fprintf(stderr, "unexpected formation call %04x for SRS %d\n", dest, ram[SRS + 1]);
                return 8;
            }
        }
        if (use_formation) {
            memcpy(ram + 0x5000, formation, sizeof formation);
            put_word(ARGS, 0x2500);
            put_word(ARGS + 2, 0x2501);
            ram[ARGS + 4] = input[0];
            cpu = cpu_at(formation_entry, input[1]);
            s6502_exec(&cpu, 500000);
            if (cpu.pc != 0x401) return 3;
            x = ram[0x2500];
            y = ram[0x2501];
        }
        // An action code above 1 requests the actual physical joint attack
        // selector. Supply the formation result and check what it sends to SRS.
        if (input[2] > 1) {
            memcpy(ram + 0x5000, commands, sizeof commands);
            int start = legacy ? 0x8013 : commands[0x25b4] == 0xad ? 0x7e07 : 0x7dff;
            ram[0x1900 + ram[start + 0x25] + 1] = input[2] - 1;
            ram[ARGS + 15] = 0;
            ram[ARGS + 7] = input[1];
            ram[ARGS + 8] = y;
            ram[ARGS + 9] = x;
            cpu = cpu_at(start, 0);
            s6502_exec(&cpu, 500000);
            int sp = word(0x28);
            if (cpu.pc != 0xd2f7 || word(word(0x26)) != 0x60c5 ||
                ram[sp] != ram[SRS+1] || ram[sp+1] != 2 || ram[sp+2] != x || ram[sp+3] != y) {
                fprintf(stderr, "unexpected joint effect %d at %04x (expected %d)\n",
                        ram[sp], cpu.pc, ram[SRS+1]);
                return 9;
            }
        }
        ram[ARGS] = ram[SRS + 1];
        ram[ARGS + 1] = 2;
        ram[ARGS + 2] = x;
        ram[ARGS + 3] = y;
        printf("%d %d", (int8_t)x, (int8_t)y);
        memcpy(ram + 0x5000, player_code, sizeof player_code);
        cpu = cpu_at(0x60c5, 2);
        int heap = 0x3000;
        for (int i = 0; ; i++) {
            if (i == 40000) return 4;
            s6502_exec(&cpu, 500000);
            int sp = word(0x28);
            if (cpu.pc == 0x401) break;
            if (cpu.pc == tick + 1) {
                printf(" %u", visible_pixels(sp));
                ram[tick] = tick_start;
                cpu.pc = tick;
                s6502_exec(&cpu, 1);
                ram[tick] = 0;
                continue;
            }
            if (cpu.pc == 0xd2f7) {
                int call = word(0x26);
                if (call == lookup) put_word(0x20, SRS);
                else if (call == 0xe947) {
                    put_word(0x20, heap);
                    heap += word(sp);
                } else if (call == 0xe94a) cpu.ac = 1;
                else if (call == 0xe700) memset(ram + word(sp), ram[sp+4], word(sp+2));
                else if (call == 0xe7c1) cpu.ac = 0;
                // Blitting, flushing and delays are omitted here. The hook
                // above composes a frame on a clean background each tick.
            } else if (cpu.pc != 0xe88a) {
                fprintf(stderr,"SRS %d stopped at %04x\n", ram[SRS + 1], cpu.pc);
                return 5;
            }
            cpu.pc = 0x4ff0;
        }
        puts("");
    }
}
