// Isolated 1.3 decisions. Input: firmware, GAM banks 09/0b/0f/10, then rows.
#include "fmj_cpu.h"

static uint8_t banks[4][0x4000];
static const int player = 0x2100, monster = 0x1826 + 0x12, frame = 0x3000;

static int invoke(int bank, int pc) {
    memcpy(ram + 0x5000, banks[bank], 0x4000);
    put_word(0x28, frame);
    put_word(0x1fe, 0x03ff);
    s6502_t cpu = {.pc = pc, .sp = 0xfd};
    s6502_exec(&cpu, 200000);
    if (cpu.pc != 0x401) {
        fprintf(stderr, "%04x stopped at %04x\n", pc, cpu.pc);
        return -1;
    }
    return cpu.ac;
}

int main(void) {
    if (fread(ram + 0xd000, 1, 4096, stdin) != 4096 ||
        fread(banks, 1, sizeof banks, stdin) != sizeof banks) return 1;
    // Skip victory dialogs and stop before XP. A dead player skips recovery.
    memcpy(banks[1] + 0xc4, "\x4c\xf5\x50", 3);
    banks[1][0x10a] = banks[1][0x587] = 0x60;
    // Return the loot decision just before inventory and despawn calls.
    memcpy(banks[3] + 0x38bc, "\xa9\x01\x60", 3);
    memcpy(banks[3] + 0x38e5, "\xa9\x00\x60", 3);
    int roll, luck, speed, mluck, mspeed, hp, mp, defend;
    while (scanf("%d%d%d%d%d%d%d%d", &roll, &luck, &speed, &mluck, &mspeed, &hp, &mp, &defend) == 8) {
        memset(ram, 0, 0x5000);
        memcpy(ram + 0xd2f6, "\xa9\x00\x85\x20\xa9\x00\x85\x21\x60", 9);
        ram[0xd2f7] = roll;
        ram[0xd2fb] = roll >> 8;
        put_word(0x199b, player);
        ram[0x198b] = ram[0x1925] = 1;
        ram[player + 0x18] = luck;
        ram[player + 0x16] = speed;
        ram[monster + 4] = mluck;
        ram[monster + 1] = mspeed;
        put_word(player + 6, 5000);
        put_word(player + 8, hp);
        put_word(player + 10, 900);
        put_word(player + 12, mp);
        put_word(0x181e, 0x2200);
        ram[0x2200] = defend ? 5 : 1;
        ram[0x18f0] = ram[0x18f2] = 255;
        ram[frame] = 1;
        int status = invoke(3, 0x8153);
        if (status < 0 || invoke(0, 0x87dd) < 0 || invoke(2, 0x5fe5) < 0 ||
            invoke(1, 0x5065) < 0) return 2;
        ram[0x1827] = ram[0x1826 + 0x2d] = 1;
        int drop = invoke(3, 0x85d3);
        if (drop < 0) return 2;
        printf("%d %d %d %d %d %d\n", status, ram[0x1916], ram[0x1919], drop,
               word(player + 8), word(player + 12));
    }
}
