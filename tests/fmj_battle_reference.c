// 伏魔记 1.3. Execute the round dispatcher and its nested game/firmware calls.
// Input: firmware $d000, system bank 08, GAM banks 08..10, MRS, GRS, battle cases.
#include "fmj_cpu.h"
#include <stdlib.h>

enum { P=0x2100, M=0x1838, CMD=0x2400, AI=0x2600, SPELL=0x2700,
       SEED=0x192a, FRAME=0x3000, SYSTEM=17 };
static uint8_t banks[10][0x4000], spell[26], item[30];
static int count;

static int gameCall(int page, int call) {
    // Page 0a includes target selection and the monster animation prologue.
    // Omit drawing, delays and inventory insertion after the loot roll.
    if (page == 10) return call == 0x8e63 || call == 0x8e66 || call == 0x8e69;
    return page >= 8 && page <= 16 && call != 0x8e33 && call != 0x8e12;
}

static void execute(s6502_t *cpu, int bank, int depth) {
    if (depth > 8) exit(3);
    memcpy(ram+0x5000, banks[bank-8], 0x4000);
    for (int i=0; i<600; i++) {
        s6502_exec(cpu, 1000000);
        if (cpu->pc == (depth ? 0x4ff8 : 0x401)) return;
        int sp = word(0x28);
        if (cpu->pc == 0xe902) {
            memmove(ram+word(sp), ram+word(sp+2), word(sp+4));
        } else if (cpu->pc == 0xd2f7) {
            int call = word(0x26), dest = word(call), page = ram[call+2]-0xe0;
            if (call == 0xe700) memset(ram+word(sp), ram[sp+4], word(sp+2));
            else if (call == 0x8ecd) cpu->ac = 1; // Consumable exists in the party bag.
            else if (call == 0x8f0a) put_word(0x20, cpu->ac == 4 ? SPELL : 0x2800);
            else if (call == 0xe959 || gameCall(page, call)) {
                // $e959 is a real system call: run its firmware code and record
                // the returned value without substituting a test RNG.
                if (call == 0xe959) page = SYSTEM;
                ram[0x4ff4] = 0x20;
                put_word(0x4ff5, dest);
                cpu->pc = 0x4ff4;
                execute(cpu, page, depth+1);
                memcpy(ram+0x5000, banks[bank-8], 0x4000);
                if (call == 0xe959) {
                    count++;
                    printf(" %d", word(0x20));
                }
            }
        } else {
            fprintf(stderr,"bank %d pc %04x sp %04x\n",bank,cpu->pc,sp);
            exit(4);
        }
        cpu->pc = 0x4ff0;
    }
    exit(5);
}

static int run(int bank, int addr) {
    put_word(0x28, FRAME);
    put_word(0x2a, 0x2900);
    put_word(0x1fe, 0x03ff);
    s6502_t cpu = {.pc = addr, .sp = 0xfd};
    execute(&cpu, bank, 0);
    return cpu.ac;
}

static void snapshot(int result) {
    printf(" | %d %d %u", result, count, (unsigned)word(SEED) | ((unsigned)word(SEED+2)<<16));
    for (int i=0;i<6;i++) {
        int c = i<3 ? P+64*i : M+51*(i-3);
        printf(" %d %d",word(c+8),word(c+12));
    }
    puts("");
}

int main(void) {
    if (fread(ram+0xd000,1,8192,stdin)!=8192 ||
        fread(banks[SYSTEM-8],1,16384,stdin)!=16384 ||
        fread(banks,16384,9,stdin)!=9 || fread(spell,1,26,stdin)!=26 ||
        fread(item,1,30,stdin)!=30) return 1;
    ram[0xd2f6] = ram[0xe901] = 0;
    // Keep $29d17's animation table pointer on the software stack. Skip the
    // drawing loop only after this write: $429e8 reads it when dodge is off.
    memcpy(banks[2]+0x1d41,"\x4c\x58\x70",3);
    // Skip victory dialogs. No experience reward in these fixtures.
    memcpy(banks[3]+0xc4, "\x4c\xf5\x50", 3);
    int seed, players, enemies, iq, miss, mode;
    while (scanf("%d%d%d%d%d%d",&seed,&players,&enemies,&iq,&miss,&mode)==6) {
        memset(ram,0,0x5000);
        ram[0x4ff0]=0x60;
        count=0;
        put_word(FRAME,SEED);
        put_word(FRAME+2,seed);
        put_word(FRAME+4,2000);
        run(SYSTEM,0x7093);
        memset(ram+0x18ec,255,42);
        ram[0x1925]=enemies;
        ram[0x1926]=players;
        ram[0x1929]=miss;
        put_word(0x1824,AI);
        memcpy(ram+SPELL,spell,26);
        ram[SPELL+32]=spell[0];
        ram[SPELL+33]=spell[1];
        for (int i=0;i<3;i++) {
            int p=P+64*i, m=M+51*i;
            put_word(0x181e + 2*i,CMD+64*i);
            put_word(0x199b+25*i,p);
            if (i<players) {
                ram[0x198b+25*i]=i+1;
                put_word(p+6,999); put_word(p+8,790);
                put_word(p+10,300); put_word(p+12,mode==3 ? 30 : 250);
                put_word(p+14,180); put_word(p+16,50);
                ram[p+22]=40-10*i; ram[p+23]=15; ram[p+24]=35;
            }
            if (i<enemies) {
                ram[0x1827+51*i]=i+1;
                put_word(m+6,360); put_word(m+8,360);
                put_word(m+10,100); put_word(m+12,100);
                put_word(m+14,150); put_word(m+16,50);
                ram[m+1]=mode==3 ? 55 : 35-10*i; ram[m+2]=35; ram[m+4]=25;
                ram[m+3]=iq;
                if (spell[0]==5) memcpy(ram+m+22, "\x08\x01\x01", 3);
                if (mode==2) memcpy(ram+m+25, "\x08\x01\x01", 3);
                ram[0x1828+51*i]=1;
                put_word(0x1857+51*i,SPELL+32);
            }
        }
        for (int r=0;r<60;r++) {
            for (int i=0;i<players;i++) {
                int cmd=CMD+64*i;
                memset(ram+cmd,0,64);
                if (!word(P+64*i+8)) continue;
                ram[cmd]=1;
                if (mode==2 && r==0) {
                    ram[cmd]=9;
                    memcpy(ram+cmd+29,item,2);
                    ram[cmd+31]=item[4];
                    memcpy(ram+cmd+44,item+22,8);
                } else if ((mode==1 || mode==3) && r%3==0 && word(P+64*i+12)>=spell[4]) {
                    ram[cmd]=2;
                    ram[cmd+1]=(spell[3]&128) ? 170 : 0;
                    while (ram[cmd+1]+1 < enemies && !word(M+51*ram[cmd+1]+8)) ram[cmd+1]++;
                    memcpy(ram+cmd+3,spell,26);
                } else if (mode==1 && r%3==1 && i==0) ram[cmd]=5;
            }
            // $24000 sorts the queue, runs both sides and decides win/loss.
            int result=run(9,0x5000);
            snapshot(result);
            if (result) {
                if (result==1) {
                    run(11,0x5065);
                    snapshot(4);
                }
                break;
            }
        }
        puts("end");
    }
}
