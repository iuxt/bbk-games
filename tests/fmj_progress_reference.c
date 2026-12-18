// FMJ (addresses below refer to 伏魔记 1.3). Execute the original command, status, AI and victory routines.
// Firmware $d000..$efff, GAM banks 02 and 08..10, then decimal test cases.
#include "fmj_cpu.h"
#include <stdlib.h>

enum { P = 0x2100, M = 0x1838, CMD = 0x2400, DATA = 0x2600, FRAME = 0x3000, MLR = 0x3200 };
static uint8_t script[0x4000];
static uint8_t banks[9][0x4000];
static int roll, rollStep, kind, players, resourceCall;

static int number(void) {
    int n;
    if (scanf("%d", &n) != 1) exit(2);
    return n;
}

// Player and enemy spell routines shift between editions. Include damage,
// absorption and status writeback, skipping the separate animation routines.
static int spellRoutine(int page, int dest) {
    if (page == 15) return dest >= 0x7bf1 && dest < 0x899c;
    return page == 16 && (dest == 0x5000 || dest == 0x50c1 ||
                          (dest >= 0x7399 && dest <= 0x7fec));
}

// Each nested caller keeps its own hardware return address. $4ff0 is an RTS
// stub for the external calls and $4ff4 is a JSR/BRK for far calls.
static void execute(s6502_t *cpu, int bank, int depth) {
    if (depth > 6) exit(3);
    const uint8_t *code = bank == 2 ? script : banks[bank-8];
    memcpy(ram + 0x5000, code, 0x4000);
    for (int i = 0; i < 200; i++) {
        s6502_exec(cpu, 500000);
        int sp = word(0x28);
        if (cpu->pc == (depth ? 0x4ff8 : 0x401)) return;
        if (cpu->pc == 0xe902) {
            // Legacy spell commands also copy a 160x96 display buffer.
            if (kind != 7 || word(sp+4) == 8)
                memmove(ram+word(sp), ram+word(sp+2), word(sp+4));
        } else if (cpu->pc == 0xd2f7) {
            int call = word(0x26);
            int dest = word(call), page = ram[call+2]-0xe0;
            if (call == 0xe959) {
                put_word(0x20, roll);
                roll += rollStep;
            } else if (call == 0xe700) memset(ram+word(sp), ram[sp+4], word(sp+2));
            else if (call == resourceCall)
                put_word(0x20, cpu->ac == 12 ? MLR : DATA + 32*ram[sp+1]);
            else if ((kind == 7 && spellRoutine(page, dest)) ||
                     page == 8 || (page == 10 && dest >= 0x6400 && dest < 0x6900) ||
                     (page == 15 && dest >= 0x7600 && dest < 0x7d00) ||
                     (page == 16 && (dest == 0x8153 || dest == 0x814b || dest == 0x8425))) {
                // Attribute, targeting and status routines move with the jump table.
                ram[0x4ff4] = 0x20;
                put_word(0x4ff5, dest);
                cpu->pc = 0x4ff4;
                execute(cpu, page, depth+1);
                memcpy(ram+0x5000, code, 0x4000);
            } else if (page < 0 || page > 16) {
                fprintf(stderr, "unknown far call %04x, kind %d\n",call,kind);
                exit(4);
            } // Other calls here are display helpers.
        } else {
            fprintf(stderr, "unexpected stop bank %d pc=%04x sp=%04x kind=%d\n", bank,cpu->pc,sp,kind);
            exit(5);
        }
        cpu->pc = 0x4ff0;
    }
    exit(6);
}

static void run(int addr, int actor) {
    ram[0x4ff0] = 0x60;
    put_word(0x28, FRAME);
    put_word(0x2a, 0x2900);
    put_word(0x1fe, 0x03ff);
    s6502_t cpu = {.pc = 0x5000 + addr%0x4000, .sp = 0xfd, .ac = actor};
    execute(&cpu, addr/0x4000, 0);
}

// Resolve the full attack spell command including MP cost, target selection,
// damage writeback and absorption. Slot 0 casts on one enemy or on all three.
static void cast(int old) {
    int enemy = number(), target = number(), guard = number();
    ram[0x1929] = number();
    roll = number();
    rollStep = number();
    int caster = enemy ? M : P;
    put_word(0x1824, CMD);
    ram[CMD] = 2;
    ram[CMD+1] = target;
    for (int i=0; i<26; i++) ram[CMD+3+i] = number();
    put_word(caster+6, 999);
    put_word(caster+8, 100);
    put_word(caster+10, 999);
    put_word(caster+12, 300);
    ram[caster+(enemy ? 1 : 22)] = 30;
    ram[caster+(enemy ? 2 : 23)] = 15;
    for (int i=0; i<3; i++) {
        int c = enemy ? P+64*i : M+51*i;
        if (enemy) {
            ram[players+25*i+1] = i+1;
            put_word(players+25*i+17, c);
            put_word(0x181e + 2*i, DATA+64*i);
            ram[DATA+64*i] = guard & (1<<i) ? 5 : 1;
        } else ram[0x1827+51*i] = i+1;
        put_word(c+6, 999);
        put_word(c+10, 999);
        put_word(c+8, number());
        put_word(c+12, number());
        if (!word(c+8)) ram[enemy ? players+25*i+1 : 0x1827+51*i] = 0;
        ram[c+(enemy ? 22 : 1)] = number();
        ram[c+(enemy ? 23 : 2)] = number();
    }
    run(enemy ? (old ? 0x25853 : 0x259ac) : (old ? 0x24e7d : 0x24e75), 0);
    printf("%d %d", word(caster+8), word(caster+12));
    for (int i=0; i<3; i++) {
        int c = enemy ? P+64*i : M+51*i;
        printf(" %d %d", word(c+8), word(c+12));
    }
    puts("");
}

static void stats(void) {
    printf("%d %d %d %d %d %d %d %d %d", word(P+6),word(P+8),word(P+10),word(P+12),
        word(P+14),word(P+16),ram[P+22],ram[P+23],ram[P+24]);
}

int main(void) {
    if (fread(ram+0xd000, 1, 8192, stdin) != 8192 ||
        fread(script, 1, sizeof script, stdin) != sizeof script ||
        fread(banks, 1, sizeof banks, stdin) != sizeof banks) return 1;
    ram[0xd2f6] = ram[0xe901] = 0;
    // Skip victory dialog, level-up screens and the learn-magic dialog.
    memcpy(banks[3]+0xc4, "\x4c\xf5\x50", 3);
    players = 0x1900 + banks[3][0x13b];
    int old = players == 0x1987, v10 = banks[3][0x741] == 0x55;
    int delta = v10 ? 8 : 0;
    banks[3][0xfd6-delta] = banks[3][0x134b-delta] = 0x60;
    banks[3][old ? 0x3170-delta : 0x31d7] = 0x60;
    for (int i=0x1b40; i<0x1ba0; i++) {
        if (banks[3][i] == 0xa2 && banks[3][i+5] == 0x8f)
            resourceCall = 0x8f00 + banks[3][i+1];
    }
    while (scanf("%d", &kind) == 1) {
        memset(ram, 0, 0x5000);
        memset(ram+0x18ec, 255, 42);
        ram[players+1] = ram[0x1827] = ram[0x1925] = ram[0x1926] = 1;
        put_word(players+17, P);
        put_word(0x181e, CMD);
        put_word(0x1824, CMD);
        put_word(P+6, 500);
        put_word(P+8, 100);
        put_word(P+10, 300);
        put_word(P+12, 50);
        put_word(P+14, 183);
        put_word(P+16, 157);
        ram[P+22] = 63; ram[P+23] = 50; ram[P+24] = 35;
        roll = 50;
        rollStep = 0;
        if (kind == 1 || kind == 2 || kind == 5) {
            int type = number();
            int hp = number();
            if (hp > 500) {
                put_word(P+6, hp);
                put_word(P+10, hp);
            }
            put_word(P+8, hp);
            int rounds = number();
            for (int i=0; i<8; i++) ram[DATA+i] = number();
            memset(ram+0x18ef, 3, 4);
            if (kind == 5) {
                // Monster-side spell application has a separate target layout.
                for (int i=6;i<=16;i+=2) put_word(M+i, word(P+i));
                ram[M+1] = 63; ram[M+3] = 150;
                ram[M+4] = 35;
                memset(ram+0x1904, 3, 4);
                put_word(FRAME, DATA);
                run(0x20874, type);
                printf("%d ", ram[M+3]);
                for (int i=6;i<=16;i+=2) put_word(P+i, word(M+i));
                memcpy(ram+0x18ec, ram+0x1901, 7);
                memcpy(ram+0x1800, ram+0x180f, 5);
            } else if (kind == 1) {
                if ((type == 9 || type == 12) && (ram[DATA+6] & 16)) ram[CMD+1] = 0xaa;
                ram[CMD+29] = type;
                ram[CMD+31] = rounds;
                memcpy(ram+CMD+44, ram+DATA, 8);
                run(0x401ae, 0);
            } else {
                put_word(FRAME, DATA);
                run(0x20000, type);
            }
            stats();
            printf(" %d %d %d", (int16_t)word(0x1800), (int16_t)word(0x1802), (int8_t)ram[0x1804]);
            for (int i=0;i<7;i++) printf(" %d", ram[0x18ec+i]);
            puts("");
        } else if (kind == 3) {
            roll = number();
            ram[M+3] = number();
            put_word(M+12, number());
            ram[0x1906] = number() ? 2 : 255;
            int living = number(), allies = number(), n = number();
            for (int i=0;i<3;i++) {
                ram[players+1+25*i] = i+1;
                put_word(players+17+25*i, P+64*i);
                put_word(P+64*i+8, living & (1<<i) ? 100 : 0);
                ram[0x1827+51*i] = (allies >> i) & 1;
                put_word(M+51*i+8, ram[0x1827+51*i]*100);
            }
            ram[0x1828] = n;
            put_word(0x1857, MLR);
            for (int i=0;i<n;i++) {
                int type = number();
                ram[MLR+2*i] = ram[DATA+32*i] = type;
                ram[MLR+2*i+1] = ram[DATA+32*i+1] = i;
                ram[DATA+32*i+4] = number();
                ram[DATA+32*i+3] = number() ? 128 : 0;
            }
            run(old ? 0x24767 : 0x2475f, 0);
            printf("%d %d %d\n", ram[CMD], ram[CMD+1], ram[CMD]==2 ? ram[CMD+4] : -1);
        } else if (kind == 4) {
            roll = number();
            ram[P] = number();
            put_word(P+18, number());
            put_word(0x18e0, number());
            int count = number();
            ram[MLR+2] = count;
            for (int i=0;i<count*20;i++) ram[MLR+4+i] = number();
            int cur = MLR+4+(ram[P]-1)*20;
            put_word(P+20, word(cur+14));
            run(0x2c065, 0);
            stats();
            printf(" %d %d %d\n", ram[P],word(P+18),word(P+20));
        } else if (kind == 6) {
            int add = number(), type = number(), value = number();
            int entry = old ? (add ? 0xaad2 : 0xa5ab) : (add ? 0xa891 : 0xa2f8);
            // The first LDA in each handler reads the GUT instruction offset.
            int off = (entry % 0x4000) + 17;
            int ip = script[off] | (script[off+1] << 8);
            put_word(ip+2, DATA);
            ram[DATA+1] = 1;
            ram[DATA+3] = type;
            put_word(DATA+5, value);
            ram[P] = 3;
            put_word(P+18, 100);
            run(entry, 0);
            stats();
            printf(" %d %d %d %d %d %d %d %d\n", ram[P],word(P+18),ram[P+25],ram[P+1],
                ram[P+2],ram[P+3],ram[P+4],ram[P+5]);
        } else if (kind == 7) cast(old);
        else return 7;
    }
}
