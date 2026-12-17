// Flat memory for isolated FMJ routines. A BRK terminates each test case.
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static uint8_t ram[65536];

static uint16_t word(uint16_t addr) {
    return ram[addr] | ram[(uint16_t)(addr + 1)] << 8;
}

static void put_word(uint16_t addr, uint16_t n) {
    ram[addr] = n;
    ram[addr + 1] = n >> 8;
}

#define READ8(a) ram[(uint16_t)(a)]
#define READX8 READ8
#define READ16 word
#define READX16 word
#define READ16W(a) (ram[(uint8_t)(a)] | ram[(uint8_t)((a) + 1)] << 8)
#define WRITE8(a, v) (ram[(uint16_t)(a)] = (v))
#define sys_halt_p() 0
#define BRK_HOOK executed = cycles
#include "../eebbk/src/s6502.c"
