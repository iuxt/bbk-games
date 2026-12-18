// 伏魔记 1.3: observe the original SRS player at $0d0c5 and render the
// currently visible frames with its masked LCD blitter at $18000.
#include "fmj_cpu.h"
#include <stdlib.h>

enum { ARGS = 0x3f00, LCD = 0x4000, IMAGE_TABLE = 0x4800, SRS = 0x9000 };
static uint8_t player_code[0x4000], blitter[0x4000], opaque_blitter[0x4000], formation[0x4000];

static s6502_t cpu_at(int address, int a) {
    put_word(0x28, ARGS);
    put_word(0x2a, 0x2900);
    put_word(0x1fe, 0x03ff);
    return (s6502_t){.pc = address, .sp = 0xfd, .ac = a};
}

static uint32_t visible_pixels(int sp) {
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
        s6502_exec(&cpu, 500000);
        if (cpu.pc == 0xd2f7 && word(0x26) == 0xeaec) {
            // Firmware helper for computing the row address.
            int offset = ram[0x2085] * ram[0x2087];
            ram[0x2089] = offset;
            ram[0x2085] = offset >> 8;
            cpu.pc = 0x4ff0;
            s6502_exec(&cpu, 500000);
        }
        if (cpu.pc != 0x401) {
            fprintf(stderr, "blitter stopped at %04x for SRS %d\n", cpu.pc, ram[SRS + 1]);
            exit(6);
        }
    }
    memcpy(ram, scratch, sizeof scratch);
    memcpy(ram + 0x5000, player_code, sizeof player_code);
    uint32_t hash = 2166136261u;
    for (int j = 0; j < 1920; j++) hash = (hash ^ ram[LCD + j]) * 16777619u;
    return hash;
}

int main(void) {
    if (fread(ram + 0xd000, 8192, 1, stdin) != 1 ||
        fread(player_code, sizeof player_code, 1, stdin) != 1 ||
        fread(blitter, sizeof blitter, 1, stdin) != 1 ||
        fread(opaque_blitter, sizeof opaque_blitter, 1, stdin) != 1 ||
        fread(formation, sizeof formation, 1, stdin) != 1) return 1;

    const uint8_t tick_start = player_code[0x170f];
    player_code[0x170f] = 0; // Stop at the SRS loop, before the next rendering pass.
    ram[0xd2f6] = ram[0xe889] = 0;

    uint8_t input[2];
    while (fread(input, sizeof input, 1, stdin) == 1) {
        if (fread(ram + SRS, 0x3000, 1, stdin) != 1) return 2;
        memset(ram, 0, 0x5000);
        ram[0x4ff0] = 0x60;
        put_word(0x1938, LCD);
        memcpy(ram + 0x5000, formation, sizeof formation);
        put_word(ARGS, 0x2500);
        put_word(ARGS + 2, 0x2501);
        ram[ARGS + 4] = input[0];
        s6502_t cpu = cpu_at(0x7e7b, input[1]);
        s6502_exec(&cpu, 500000);
        if (cpu.pc != 0x401) return 3;

        ram[ARGS] = ram[SRS + 1];
        ram[ARGS + 1] = 2;
        ram[ARGS + 2] = ram[0x2500];
        ram[ARGS + 3] = ram[0x2501];
        printf("%d %d", (int8_t)ram[0x2500], (int8_t)ram[0x2501]);
        memcpy(ram + 0x5000, player_code, sizeof player_code);
        cpu = cpu_at(0x60c5, 2);
        int heap = 0x3000;
        for (int i = 0; ; i++) {
            if (i == 40000) return 4;
            s6502_exec(&cpu, 500000);
            int sp = word(0x28);
            if (cpu.pc == 0x401) break;
            if (cpu.pc == 0x6710) {
                printf(" %u", visible_pixels(sp));
                ram[0x670f] = tick_start;
                cpu.pc = 0x670f;
                s6502_exec(&cpu, 1);
                ram[0x670f] = 0;
                continue;
            }
            if (cpu.pc == 0xd2f7) {
                int call = word(0x26);
                if (call == 0x8f0a) put_word(0x20, SRS);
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
