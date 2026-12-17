// Execute the combat subroutines directly. No copy of the formulas lives here.
// Input: firmware $d000, game banks $09/$0f/$10, then decimal test vectors.
#include "fmj_cpu.h"

static uint8_t banks[3][0x4000];

int main(void) {
    if (fread(ram + 0xd000, 1, 4096, stdin) != 4096 ||
        fread(banks, 1, sizeof banks, stdin) != sizeof banks) return 1;
    int old = banks[0][0x3459] == 0x20 && banks[0][0x3638] == 0x20;
    int toggle = banks[0][0x25b4] == 0xad;
    int players = old ? 0x1987 : toggle ? 0x198a : 0x1988;
    const int p = 0x2100, m = 0x1826 + 0x12, args = 0x3000, spell = 0x2400;
    int magic, enemy, atk, def, hp, mp, sp, sm, vp, vm, guard, miss, roll;
    while (scanf("%d%d%d%d%d%d%d%d%d%d%d%d%d", &magic, &enemy, &atk, &def,
                 &hp, &mp, &sp, &sm, &vp, &vm, &guard, &miss, &roll) == 13) {
        memset(ram, 0, 0x5000);
        memcpy(ram + 0x5000, banks[magic ? 1 + enemy : 0], 0x4000);
        // Leave actual arithmetic in the firmware. Stub the far-call trampoline:
        // RNG returns the injected word, rendering and buffer clears are no-ops.
        memcpy(ram + 0xd2f6, "\xa9\x00\x85\x20\xa9\x00\x85\x21\x60", 9);
        ram[0xd2f7] = roll;
        ram[0xd2fb] = roll >> 8;
        put_word(0x28, args);
        put_word(0x1fe, 0x03ff); // RTS to BRK at $0400
        put_word(players + 0x11, p);
        ram[players + 1] = ram[0x1827] = 1;
        put_word(0x181e, 0x2200);
        put_word(0x1824, 0x2300);
        ram[0x2200] = guard ? 5 : 1;
        ram[0x1929] = miss;
        ram[p + 0x16] = vp;
        ram[m + 1] = vm;
        ram[p + 0x17] = sp;
        ram[m + 2] = sm;
        put_word(p + 8, 30000);
        put_word(m + 8, 30000);
        put_word(p + 12, 30000);
        put_word(m + 12, 30000);
        put_word((enemy ? m : p) + 14, atk);
        put_word((enemy ? p : m) + 16, def);
        int pc;
        if (magic) {
            put_word(args, spell);
            put_word(args + 2, 0x2500);
            put_word(args + 4, 0x2600);
            put_word(spell, hp);
            put_word(spell + 2, mp);
            pc = enemy ? (old ? 0x7736 : 0x7399)
                       : (old ? 0x7f0b : ram[0x7ca9] == 0x20 ? 0x7ca9 : 0x7bf1);
        } else if (enemy) {
            pc = old ? 0x7206 : 0x74fa;
        } else {
            put_word(args + (old ? 0 : 1), atk);
            put_word(args + (old ? 2 : 3), 0x2500);
            pc = old ? 0x8459 : toggle ? 0x8272 : 0x826a;
        }
        s6502_t cpu = {.pc = pc, .sp = 0xfd};
        s6502_exec(&cpu, 200000);
        if (cpu.pc != 0x401) {
            fprintf(stderr, "entry %04x stopped at %04x\n", pc, cpu.pc);
            return 2;
        }
        if (!magic && enemy) {
            // Nominal damage is a local word passed to the number renderer.
            printf("%d 0\n", word(args - (old ? 16 : 20) + (old ? 8 : 10)));
        } else {
            printf("%d %d\n", word(0x2500), word(0x2600));
        }
    }
}
