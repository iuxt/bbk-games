// 伏魔记 1.3 map-event and script routines, using the same firmware RNG as the emulator.
#include "fmj_cpu.h"
#include <stdlib.h>

enum { SYSTEM, MAP, COMMANDS };
enum { FRAME = 0x3000, SEED = 0x192a, NPCS = 0x19d5, NPC_SIZE = 24,
       NPC = 0x2200, CODE = 0x3200, MAP_DATA = 0x9012, MAP_SIZE = 32 };
static uint8_t banks[3][0x4000];
static unsigned draws;
static int fired;

static void run(s6502_t *cpu, int bank, int depth) {
    if (depth > 3) exit(2);
    memcpy(ram + 0x5000, banks[bank], 0x4000);
    for (int i = 0; i < 100; i++) {
        s6502_exec(cpu, 500000);
        if (cpu->pc == (depth ? 0x4ff8 : 0x401)) return;
        if (cpu->pc == 0xd2f7) {
            int call = word(0x26);
            int targetBank = -1;
            if (call == 0xe959) {
                targetBank = SYSTEM;
                draws++;
            }
            if (call == 0x8db4) fired = cpu->ac;
            // Other far calls in these routines update the display.
            if (targetBank >= 0) {
                ram[0x4ff4] = 0x20;
                put_word(0x4ff5, word(call));
                cpu->pc = 0x4ff4;
                run(cpu, targetBank, depth + 1);
                memcpy(ram + 0x5000, banks[bank], 0x4000);
            }
        } else if (cpu->pc == 0xe908) {
            // The test supplies the active map directly in the mapped window.
        } else {
            fprintf(stderr, "bank %d pc %04x\n", bank, cpu->pc);
            exit(3);
        }
        cpu->pc = 0x4ff0;
    }
    exit(4);
}

static void invoke(int bank, int addr) {
    put_word(0x28, FRAME);
    put_word(0x2a, 0x2900);
    put_word(0x1fe, 0x03ff);
    s6502_t cpu = {.pc = addr, .sp = 0xfd};
    run(&cpu, bank, 0);
}

int main(void) {
    if (fread(ram + 0xd000, 1, 8192, stdin) != 8192 ||
        fread(banks, 0x4000, 3, stdin) != 3) return 1;
    ram[0xd2f6] = ram[0xe907] = 0;
    // Return after the time-event check of $14277. Drawing is outside the comparison.
    banks[MAP][0x02de] = banks[MAP][0x02e4] = 0x60;
    int seed;
    while (scanf("%d", &seed) == 1) {
        memset(ram, 0, 0x5000);
        ram[0x4ff0] = 0x60;
        draws = 0;
        put_word(FRAME, SEED);
        put_word(FRAME+2, seed);
        put_word(FRAME+4, 2000);
        invoke(SYSTEM, 0x7093);
        memset(ram + MAP_DATA, 0x80, MAP_SIZE * MAP_SIZE * 2);
        // Two gaps in the open area. The NPCs may also block each other.
        ram[MAP_DATA + 2*(8*MAP_SIZE + 9)] = 0;
        ram[MAP_DATA + 2*(10*MAP_SIZE + 7)] = 0;
        ram[0x1980] = ram[0x1985] = ram[0x1986] = MAP_SIZE;
        ram[0x198a+5] = ram[0x198a+6] = 11;

        for (int i = 0; i < 4; i++) {
            int npc = NPC + NPC_SIZE*i;
            put_word(NPCS + 2*i, npc);
            ram[npc+2] = 2;
            ram[npc+4] = i == 2 ? 0 : i == 3 ? 4 : 3;
            ram[npc+5] = ram[npc+7] = 8 + i;
            ram[npc+6] = ram[npc+8] = 8 + (i & 1);
            ram[npc+21] = ram[npc+22] = 1+i;
        }
        ram[0x1a9e] = 7;
        put_word(0x1a9f, 4);
        put_word(0x1aa4, CODE);
        for (int event = 0; event < 32; event++) {
            fired = 0;
            if (event == 8 || event == 24 || event == 28) {
                put_word(0x1aa2, 0);
                put_word(CODE+1, 3);
                put_word(CODE+3, event == 8 ? 1 : event == 24 ? 2 : 0);
                invoke(COMMANDS, 0x70d3);
            }
            if (event % 4 != 0) invoke(MAP, 0x5270);
            // Exercise RANDRADE in the same stream after both kinds of update.
            int jumped = -1;
            if (fired || event % 4 == 0) {
                put_word(0x1aa2, 0);
                put_word(CODE+1, event == 0 && seed == 0 ? 0 : event == 0 && seed == 1 ? 830 : 500);
                put_word(CODE+3, 11);
                invoke(COMMANDS, 0x8213);
                jumped = word(0x1aa2) == 11;
            }
            printf("%u %u %d %d", draws, (unsigned)word(SEED) | ((unsigned)word(SEED+2) << 16),
                   jumped, fired);
            for (int i = 0; i < 4; i++) {
                int npc = NPC + NPC_SIZE*i;
                for (int field = 2; field <= 6; field++) printf(" %d", ram[npc+field]);
            }
            puts("");
        }
    }
}
