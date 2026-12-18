// Execute equipment, turn effects and joint attacks from the original FMJ banks.
// Input: firmware $d000, GAM banks 08/09/0f/10, then a stream of decimal cases.
#include "fmj_cpu.h"
#include <stdlib.h>

static uint8_t banks[4][0x4000];
enum { FRAME = 0x3000, PLAYER = 0x2100, MONSTER = 0x1838, COMMAND = 0x2400 };

static void run(int pc, int actor) {
    put_word(0x28, FRAME);
    put_word(0x1fe, 0x03ff);
    s6502_t cpu = {.pc = pc, .sp = 0xfd, .ac = actor};
    s6502_exec(&cpu, 500000);
    if (cpu.pc != 0x401) {
        fprintf(stderr, "entry %04x stopped at %04x\n", pc, cpu.pc);
        exit(2);
    }
}

static int number(void) {
    int v;
    if (scanf("%d", &v) != 1) exit(3);
    return v;
}

// FMJ 1.3 spell effect dispatch. Resolve the original banked calls for
// luck and status writes, leaving out the display and final attribute clamp.
static void spell_status(void) {
    int enemy = number(), luck = number(), roll = number(), flags = number();
    int immunity = number(), previous = number();
    int status = enemy ? 0x18ec : 0x1901;
    ram[status+3] = previous;
    ram[PLAYER+1] = ram[0x1829] = immunity;
    ram[PLAYER+24] = ram[MONSTER+4] = luck;
    put_word(PLAYER+8, 500);
    put_word(MONSTER+8, 500);
    put_word(FRAME, COMMAND);
    put_word(COMMAND, 20);
    ram[COMMAND+6] = flags;
    put_word(0x28, FRAME);
    put_word(0x1fe, 0x03ff);
    ram[0x4fff] = 0x60;
    ram[0xd2f6] = 0;
    memcpy(ram+0x5000, banks[0], 0x4000);
    s6502_t cpu = {.pc = enemy ? 0x5000 : 0x5874, .sp = 0xfd, .ac = 1};
    for (int i = 0; i < 12; i++) {
        s6502_exec(&cpu, 200000);
        if (cpu.pc == 0x401) {
            printf("%d %d %d %d\n", ram[status+3], ram[status+4], ram[status+5], ram[status+6]);
            return;
        }
        if (cpu.pc != 0xd2f7) break;
        int call = word(0x26);
        if (call == 0x8e51 || call == 0x8e27) {
            int offset = call - 0x5000;
            int bank = banks[0][offset+2] - 0xe0;
            memcpy(ram+0x5000, banks[bank == 16 ? 3 : 2], 0x4000);
            if (call == 0x8e51) {
                memcpy(ram+0xd2f6, "\xa9\x00\x85\x20\xa9\x00\x85\x21\x60", 9);
                ram[0xd2f7] = roll;
                ram[0xd2fb] = roll >> 8;
            } else ram[0xd2f6] = 0x60;
            ram[0x4ff8] = 0x20;
            put_word(0x4ff9, word(call));
            cpu.pc = 0x4ff8;
            s6502_exec(&cpu, 200000);
            if (cpu.pc != 0x4ffc) exit(7);
            memcpy(ram+0x5000, banks[0], 0x4000);
            ram[0xd2f6] = 0;
        }
        cpu.pc = 0x4fff;
    }
    fprintf(stderr, "status dispatch failed at %04x\n", cpu.pc);
    exit(8);
}

int main(void) {
    if (fread(ram + 0xd000, 1, 4096, stdin) != 4096 ||
        fread(banks, 1, sizeof banks, stdin) != sizeof banks) return 1;
    int old = banks[1][0x3459] == 0x20 && banks[1][0x3638] == 0x20;
    int toggle = banks[1][0x25b4] == 0xad;
    int players = old ? 0x1987 : toggle ? 0x198a : 0x1988;
    int variant = banks[2][0x120c] != 0x20;
    int kind;
    while (scanf("%d", &kind) == 1) {
        memset(ram, 0, 0x5000);
        memset(ram + 0x18ec, 255, 42);
        for (int i = 0; i < 3; i++) {
            put_word(players + 25*i + 17, PLAYER + 64*i);
            put_word(0x181e + 2*i, COMMAND + 64*i);
        }
        ram[players+1] = ram[0x1827] = 1;
        ram[0xd2f6] = 0x60; // skip display and banked calls
        if (kind == 1) {
            memcpy(ram + 0x5000, banks[0], 0x4000);
            int type = number();
            // Native stack arguments: previous item, new item, player record.
            put_word(FRAME, 0x2500);
            put_word(FRAME+2, 0x2600);
            put_word(FRAME+4, PLAYER);
            for (int j = 0; j < 8; j++) ram[0x2600+j] = number();
            put_word(PLAYER+6, 500);
            put_word(PLAYER+10, 300);
            put_word(PLAYER+12, 300);
            put_word(PLAYER+14, 180);
            put_word(PLAYER+16, 160);
            ram[PLAYER+22] = ram[PLAYER+23] = ram[PLAYER+24] = 60;
            // The sole banked call here is the native attribute clamp.
            ram[0xd2f6] = 0x4c;
            put_word(0xd2f7, ram[0x6fe3] == 8 ? 0x6fe3 : ram[0x6fea] == 8 ? 0x6fea : 0x6f58);
            run(ram[0x611f] == 0x20 ? 0x611f : 0x6126, type);
            printf("%d %d %d %d %d %d %d %d %d %d %d %d\n",
                word(PLAYER+6), word(PLAYER+10), word(PLAYER+14), word(PLAYER+16),
                ram[PLAYER+22], ram[PLAYER+23], ram[PLAYER+24],
                ram[PLAYER+2], ram[PLAYER+3], ram[PLAYER+4], ram[PLAYER+5], word(PLAYER+12));
        } else if (kind == 2) {
            memcpy(ram + 0x5000, banks[2], 0x4000);
            int enemy = number(), actor = enemy ? MONSTER : PLAYER;
            int status = (enemy ? 0x1901 : 0x18ec) + 3;
            put_word(actor+6, 500);
            put_word(actor+8, number());
            put_word(actor+10, 300);
            put_word(actor+12, number());
            ram[PLAYER+4] = number();
            ram[PLAYER+5] = number();
            ram[status] = number();
            if (!enemy) run(old ? 0x6148 : variant ? 0x6154 : 0x620c, 0);
            printf("%d %d ", word(actor+8), word(actor+12));
            ram[FRAME] = enemy ? 2 : 1;
            run(old ? 0x73d2 : variant ? 0x712c : 0x71e4, 0);
            ram[FRAME] = enemy ? 2 : 1;
            run(old ? 0x65bb : variant ? 0x6472 : 0x652a, 0);
            printf("%d %d\n", word(actor+8), ram[status]);
        } else if (kind == 3) {
            memcpy(ram + 0x5000, banks[1], 0x4000);
            int leader = number(), count = number(), roll = number();
            int all = number(), down = number();
            for (int i = 0; i < 3; i++) {
                ram[players+25*i+1] = i < count ? i+1 : 0;
                put_word(PLAYER+64*i+8, i == down ? 0 : 500);
                put_word(PLAYER+64*i+14, number());
                put_word(0x1800+5*i, number());
                ram[COMMAND+64*i] = i == leader ? 3 : 0xaa;
                ram[COMMAND+64*i+1] = all ? 0xaa : 0;
                ram[0x1827+51*i] = 1;
                put_word(MONSTER+51*i+8, 30000);
                put_word(MONSTER+51*i+16, 50 + 8*i);
            }
            memcpy(ram + 0xd2f6, "\xa9\x00\x85\x20\xa9\x00\x85\x21\x60", 9);
            ram[0xd2f7] = roll;
            ram[0xd2fb] = roll >> 8;
            ram[0xe901] = 0x60; // legacy display-buffer copy
            run(old ? 0x7f20 : toggle ? 0x7d3f : 0x7d37, leader);
            printf("%d %d %d\n", 30000-word(MONSTER+8), 30000-word(MONSTER+59), 30000-word(MONSTER+110));
        } else if (kind == 4) {
            // Execute command 4 up to the bank switch into spell resolution,
            // then run the actual player-spell routine with those stack arguments.
            int leader = number(), count = number(), roll = number(), all = number();
            int actor = PLAYER + leader*64, cmd = COMMAND + leader*64;
            for (int i = 0; i < 3; i++) {
                ram[players+25*i+1] = i < count ? i+1 : 0;
                put_word(PLAYER+64*i+12, number());
                ram[PLAYER+64*i+23] = 15 + i*5;
                ram[0x1827+51*i] = all || i == 0;
                put_word(MONSTER+51*i+8, 30000);
                ram[MONSTER+51*i+2] = 35;
            }
            ram[cmd] = 4;
            ram[cmd+1] = all ? 0xaa : 0;
            ram[cmd+3] = 1;
            ram[cmd+6] = all ? 128 : 0;
            ram[cmd+7] = number();
            put_word(cmd+21, number());
            memcpy(ram + 0x5000, banks[1], 0x4000);
            // Intercept external memcpy and cross-bank calls.
            ram[0xd2f6] = ram[0xe901] = 0;
            ram[0x4fff] = 0x60;
            put_word(0x28, FRAME);
            put_word(0x1fe, 0x03ff);
            s6502_t cpu = {.pc = old ? 0x5e7d : 0x5e75, .sp = 0xfd, .ac = leader};
            int dispatched = 0;
            for (int i = 0; i < 20; i++) {
                s6502_exec(&cpu, 200000);
                int sp = word(0x28);
                if (cpu.pc == 0xe902) {
                    if (word(sp+4) == 8) memcpy(ram+word(sp), ram+word(sp+2), 8);
                } else if (cpu.pc == 0xd2f7) {
                    // Match the command's far-call site. Some builds relocate the jump table.
                    if (word(0x26) == 0x8e00 + ram[old ? 0x62d9 : 0x625a]) {
                        memcpy(ram + 0x5000, banks[2], 0x4000);
                        memcpy(ram + 0xd2f6, "\xa9\x00\x85\x20\xa9\x00\x85\x21\x60", 9);
                        ram[0xd2f7] = roll;
                        ram[0xd2fb] = roll >> 8;
                        put_word(0x1fe, 0x03ff);
                        cpu.sp = 0xfd;
                        memset(ram+word(sp+2), 0, 6);
                        memset(ram+word(sp+4), 0, 6);
                        cpu.pc = old ? 0x7f0b : variant ? 0x7bf1 : 0x7ca9;
                        s6502_exec(&cpu, 200000);
                        if (cpu.pc != 0x401 || word(sp) == 0) return 5;
                        printf("%d %d %d %d %d %d\n", word(PLAYER+12), word(PLAYER+76), word(PLAYER+140),
                            word(word(sp+2)), word(word(sp+2)+2), word(word(sp+2)+4));
                        dispatched = 1;
                        break;
                    }
                } else break;
                cpu.pc = 0x4fff;
            }
            if (!dispatched) {
                fprintf(stderr, "spell dispatch failed at %04x, mp=%d\n", cpu.pc, word(actor+12));
                return 6;
            }
        } else if (kind == 5) {
            spell_status();
        } else return 4;
    }
}
