// Run just the native 伏魔记 throw calculation with the A4988 CPU and firmware.
// The Node test supplies the game bank, firmware page, then (type, GRS +22..29).
#include "fmj_cpu.h"

int main(void) {
    if (fread(ram + 0x5000, 1, 0x4000, stdin) != 0x4000 ||
        fread(ram + 0xd000, 1, 0x1000, stdin) != 0x1000) return 1;

    // Begin after the menu has copied the item to the action frame. Stop
    // before the status rolls. The 1.2 code is shifted relative to 1.3.
    int shift = ram[0x5968] == 0xa0 ? 0 : 0x56;
    int start = 0x5968 + shift, stop = 0x5e9f + shift;
    if (memcmp(ram + start, "\xa0\x12\xb1\x28\x38\xe9\x08", 7)) return 2;
    ram[stop] = 0; // BRK
    // Replace banked animation calls with the number of displayed targets.
    // Arithmetic helpers (compare, multiply, shift) run from the firmware.
    memcpy(ram + 0xd2f6, "\xa9\x01\x60", 3);

    uint8_t item[9];
    while (fread(item, 1, sizeof item, stdin) == sizeof item) {
        memset(ram, 0, 0x5000);
        const int frame = 0x3000, actor = 0x2100, target = 0x1826 + 0x12;
        put_word(0x28, frame);
        ram[frame + 0x12] = item[0];
        memcpy(ram + frame + 2, item + 1, 8);
        put_word(0x181e, 0x2000); // player zero's action
        // The menu uses target 0xaa when GRS +28 exceeds 0x0f.
        ram[0x2001] = ram[frame + 0x0f] = item[7] > 15 ? 0xaa : 0;
        ram[0xd2f7] = item[7] > 15 ? 3 : 1;
        // The player table base differs by edition (low byte of ADC).
        put_word(0x1900 + ram[0x5b2e + shift] + 0x11, actor);
        for (int i = 0; i < 3; i++) {
            put_word(target + i * 0x33 + 8, 30000);
            put_word(target + i * 0x33 + 12, 30000);
        }
        s6502_t cpu = {.pc = start, .sp = 0xff};
        s6502_exec(&cpu, 100000);
        if (cpu.pc != stop + 1) return 3;
        for (int i = 0; i < 3; i++) {
            printf("%d %d ", 30000 - word(target + i * 0x33 + 8),
                   30000 - word(target + i * 0x33 + 12));
        }
        printf("%d %d\n", word(actor + 8), word(actor + 12));
    }
    return 0;
}
