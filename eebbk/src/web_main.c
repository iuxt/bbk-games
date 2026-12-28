#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
#include <emscripten.h>

#define _DATA1          0x00
#define _DATA2          0x01
#define _DATA3          0x02
#define _DATA4          0x03
#define _UART_STATUS    0x09
#define _ISR            0x04
#define _TISR           0x05
#define _BK_SEL         0x0c
#define _BK_ADRL        0x0d
#define _BK_ADRH        0x0e
#define _IRCNT          0x1b
#define __oper1         0x20
#define __oper2         0x23
#define __addr_reg      0x26
#define _SYSCON         0x200
#define _INCR           0x207
#define _ADDR1L         0x208
#define _ADDR1M         0x209
#define _ADDR1H         0x20a
#define _ADDR2L         0x20b
#define _ADDR2M         0x20c
#define _ADDR2H         0x20d
#define _ADDR3L         0x20e
#define _ADDR3M         0x20f
#define _ADDR3H         0x210
#define _ADDR4L         0x211
#define _ADDR4M         0x212
#define _ADDR4H         0x213
#define _PB             0x21b
#define _STCON          0x226
#define _ST1LD          0x227
#define _ST2LD          0x228
#define _ST3LD          0x229
#define _ST4LD          0x22a
#define _MTCT           0x22b
#define _ML1D           0x22c
#define _ML2D           0x22d
#define _STCTCON        0x22e
#define _CTLD           0x22f
#define _ALMMIN         0x230
#define _ALMHR          0x231
#define _ALMDAYL        0x232
#define _ALMDAYH        0x233
#define _RTCSEC         0x234
#define _RTCMIN         0x235
#define _RTCHR          0x236
#define _RTCDAYL        0x237
#define _RTCDAYH        0x238
#define _IER            0x23a
#define _TIER           0x23b
#define _AUDCON         0x23f
#define _URCON1         0x244
#define _KEYCODE        0x24e
#define _MACCTL         0x260
#define _KeyBuffTop     0x2003
#define _KeyBuffBottom  0x2004
#define _KeyBuffer      0x2008

#define LCD_WIDTH 159
#define LCD_HEIGHT 96
#define LCD_ROW_BYTES ((LCD_WIDTH + 7) / 8)
#define LCD_RAM_START 0x400
#define LCD_RAM_STRIDE 32
#define LCD_RAM_END (LCD_RAM_START + LCD_HEIGHT * LCD_RAM_STRIDE)
/* 碰碰车 takes up to 12 steps between polls. Allow a little headroom. */
#define LCD_SYNC_FRAMES 16
#define SAVE_RAM_SIZE 0x14000
#define FLASH_SIZE 0x200000
#define FLASH_SECTOR_SIZE 0x1000
#define FILE_ENTRY_SIZE 0x10
#define FILE_TYPE_GAME 0x3d
#define FILE_TYPE_BOOK 0x3f
#define CALENDAR_YEAR 0x2b04
#define LCD_VOLTAGE 0x202b
#define DEFAULT_LCD_VOLTAGE 30
#define SYSTEM_EVENTS 0x201e
#define SYSTEM_SLEEPING 0x08
#define AUDIO_FLAGS 0x201b
#define AUDIO_KEY_PENDING 0x01
#define AUDIO_KEY_ENABLED 0x04
#define AUTO_POWER_DELAY 0x2027
#define AUTO_POWER_COUNT 0x2028
#define DICTIONARY_HEADWORD 0x3a74
#define ENGLISH_ENTRY_TEXT 0x2df0
#define HEADWORD_CAPACITY 64
#define DIALOGUE_TEXT_START 0x1800
#define DIALOGUE_TEXT_LIMIT 0x2000
#define DIALOGUE_SELECTED_TURN 0x1754
#define DIALOGUE_ROW_BYTES 21
#define DICTATION_WORD_RECORD 0x1748
#define DICTATION_SCRIPT_BANK 0x0fe8
#define DICTATION_FIRST_READING 0x94de
#define IPA_EXAMPLE_RECORD 0x17a4
#define IPA_EXAMPLE_LINE 0x2c70
#define IPA_EXAMPLE_BYTES 26
#define PRACTICAL_VOCABULARY_RECORD 0x175b
#define DOCUMENT_TEXT_POINTER 0x17e7
#define VIEWER_TEXT_POINTER 0x1829
#define STUDY_ARTICLE_ROM_START 0x720000
#define STUDY_ARTICLE_ROM_LIMIT 0x742000
#define VOCABULARY_ROM_START 0x76e000
#define VOCABULARY_ROM_LIMIT 0x77a000
#define REFERENCE_TEXT_POINTER 0x16b7
#define REFERENCE_ROM_START 0x7bd000
#define REFERENCE_ROM_LIMIT 0x7fd000
#define REFERENCE_LINE_BYTES 20
#define BOOK_WINDOW_POINTER 0x1758
#define BOOK_WINDOW 0x2c00
#define BOOK_WINDOW_TEXT 0x2c0c
#define BOOK_SCROLL_ROW 0x1c76
#define BOOK_WINDOW_BYTES 252
#define BOOK_LINE_BYTES 20
#define BOOK_PAGE_BYTES (6 * BOOK_LINE_BYTES)
#define ROM_BANK_SIZE 0x200000
#define LEGACY_BIOS_SIZE (ROM_BANK_SIZE * 2)
#define A4988_BIOS_SIZE (ROM_BANK_SIZE * 13)
#define KEY_QUEUE_CAPACITY 32

/* ---- global state ---- */
static uint32_t rgba_fb[LCD_HEIGHT][LCD_WIDTH];
static uint32_t lcd_pixels[256][8];
static uint8_t  lcd_ram_snapshot[LCD_HEIGHT][LCD_ROW_BYTES];
static bool     lcd_snapshot_valid = false;
static uint8_t  lcd_before_draw[LCD_RAM_END - LCD_RAM_START];
static unsigned lcd_sync_frames;
static bool     lcd_redrawing;
static uint8_t  rendered_lcd_voltage;
static uint8_t  ghost_level[LCD_HEIGHT][LCD_WIDTH];
static uint32_t ghost_palette[256];
static uint8_t  fade_remaining[LCD_HEIGHT];
static uint32_t save_ram_revision = 0;
static bool game_seed_pending;
static uint32_t pending_game_seed;
static uint8_t key_queue[KEY_QUEUE_CAPACITY];
static uint8_t key_queue_head = 0;
static uint8_t key_queue_size = 0;
static uint8_t saved_headword[HEADWORD_CAPACITY];
static bool dialogue_speech_requested;
static bool speech_cancelled;
static unsigned headword_fallback_frames, headword_fallback_repeats;
static unsigned melody_counter;
static unsigned melody_ticks;
static unsigned speaker_voice[2];
static bool key_tone_irq;
static bool key_tone_active;
static struct frame_timing {
    uint32_t timers[5];
    int32_t cycles;
    uint32_t ticked;
} timing;

/* ---- forward declarations ---- */
static void sys_isr(void);
static bool sys_halt_p(void);
static void mem_bs(uint8_t sel);
static uint8_t mem_read(uint16_t addr);
static uint8_t mem_readx(uint16_t addr);
static uint16_t mem_read16(uint16_t addr);
static uint16_t mem_readx16(uint16_t addr);
static uint16_t mem_read16_wrapped(uint16_t addr);
static void mem_write(uint16_t addr, uint8_t val);
static bool firmware_call(uint16_t caller, uint16_t target);
static void dictionary_speech_key(uint8_t key);

#define READ8(addr)       mem_read(addr)
#define READX8(addr)      mem_readx(addr)
#define READ16(addr)      mem_read16(addr)
#define READX16(addr)     mem_readx16(addr)
#define READ16W(addr)     mem_read16_wrapped(addr)
#define WRITE8(addr, val) mem_write(addr, val)
#define JSR_HOOK(caller, target) firmware_call(caller, target)
#define BRK_HOOK                                      \
    {                                                 \
        executed = cycles;                            \
        pc = _MACCTL;                                 \
        emscripten_force_exit(0);                      \
    }
#include "s6502.c"

static struct {
    s6502_t      cpu;
    uint8_t     *mem_r[0x100];
    uint8_t    (*mem_ir[0x100])(uint16_t);
    void       (*mem_iw[0x100])(uint16_t, uint8_t);
    uint8_t      ram[0x8000];
    /* Match the on-disk order in build-4988.mjs so the browser can load
       both parts directly into their final banks, without a 26 MiB staging area. */
    union {
        uint8_t firmware[A4988_BIOS_SIZE];
        struct {
            uint8_t flash[FLASH_SIZE];
            uint8_t rom_8[ROM_BANK_SIZE];
            uint8_t rom_a[ROM_BANK_SIZE];
            uint8_t rom_c[ROM_BANK_SIZE];
            uint8_t rom_e[ROM_BANK_SIZE];
            uint8_t rom_46[4][2 * ROM_BANK_SIZE];
        };
    };
    uint8_t      flash_cmd;
    uint8_t      flash_cycles;
    bool         game_loaded;
    uint8_t      bk_sel;
    uint16_t     bk_tab[16];
    uint16_t     bk_sys_d;
} sys;

static bool native_device(void)
{
    return !sys.game_loaded && sys.bk_sys_d == 0x0e88;
}

static bool uart_enabled(void)
{
    return native_device() && (sys.ram[_URCON1] & 0x02);
}

static void reset_peripherals(void)
{
    lcd_sync_frames = 0;
    lcd_redrawing = false;
    melody_counter = melody_ticks = 0;
    speaker_voice[0] = speaker_voice[1] = 0;
    key_tone_irq = key_tone_active = false;
    dialogue_speech_requested = false;
    speech_cancelled = false;
    headword_fallback_frames = headword_fallback_repeats = 0;
}

static bool flash_change_is_persistent(uint32_t addr)
{
    return !sys.game_loaded || addr < SAVE_RAM_SIZE;
}

static uint8_t *channel_rom(uint32_t paddr)
{
    uint8_t channel = sys.ram[_PB] >> 6;
    if (paddr >= 0x400000 && paddr < 0x800000)
        return sys.rom_46[channel] + (paddr - 0x400000);
    return NULL;
}

static struct {
    float    cpu_rate;
    float    timer_rate;
    uint16_t lcd_bg;
    uint16_t lcd_fg;
    uint8_t  lcd_ghosting;
} vars = { 1.0, 1.0, 0x7C6D, 0x0000, 0 };  /* lcd_bg=0x7C6D 深灰绿底（替代偏淡的 0xd6da）；lcd_ghosting=0 关残影=锐利无拖影。均可经 web_set_lcd_bg / web_set_lcd_ghosting 运行时调 */

static void s6502_push(uint8_t val)
{
    mem_write(0x100 | sys.cpu.sp--, val);
}

static bool sys_halt_p(void)
{
    return sys.ram[_SYSCON] & 0x08;
}

static double speaker_frequency(unsigned divider)
{
    /* Each output toggles on overflow of its eight-bit divider. */
    return divider ? 65536.0 / (256 - divider) : 0;
}

static inline uint32_t PA(uint16_t addr)
{
    uint8_t bank = addr >> 12;
    return (sys.bk_tab[bank] << 12) | (addr & 0x0fff);
}

static double dictionary_speech_rate(void)
{
    /* Firmware stores a speed-shift amount and a separate direction bit. */
    switch (sys.ram[0x2053]) {
    case 2: return sys.ram[0x2054] ? 1.4 : 0.7;
    case 3: return 0.8;
    case 4: return sys.ram[0x2054] ? 1.2 : 0.9;
    default: return 1.0;
    }
}

enum speech_format { SPEECH_WORD, SPEECH_DIALOGUE, SPEECH_PASSAGE };

static unsigned ram_word(unsigned addr)
{
    return sys.ram[addr] | (sys.ram[addr + 1] << 8);
}

static void speak_text(const uint8_t *text, size_t length, enum speech_format format,
                       bool interrupt, bool american)
{
    unsigned volume = sys.ram[0x2059];
    if (!length || !volume || speech_cancelled) return;
    EM_ASM({
        if (Module.onDictionarySpeech)
            Module.onDictionarySpeech(HEAPU8.subarray($0, $0 + $1), $2, $3, $4, $5, $6);
    }, text, length, dictionary_speech_rate(), (double)volume / 6, format, interrupt, american);
}

static bool dialogue_speaker_at(unsigned addr)
{
    uint8_t role = sys.ram[addr];
    return (addr - DIALOGUE_TEXT_START) % DIALOGUE_ROW_BYTES == 0 &&
           role >= 'A' && role <= 'Z' && sys.ram[addr + 1] == 0xa3 && sys.ram[addr + 2] == 0xba;
}

static void speak_dialogue_line(void)
{
    unsigned volume = sys.ram[0x2059];
    if (!volume) return;
    unsigned start = DIALOGUE_TEXT_START;
    unsigned end = ram_word(0x2f);
    if (end > start + 3 && end <= DIALOGUE_TEXT_LIMIT) {
        /* Single and full playback leave this pointer at the end of the current turn. */
        start = end - 3;
        while (start > DIALOGUE_TEXT_START && !dialogue_speaker_at(start)) start -= 1;
        if (!dialogue_speaker_at(start)) return;
        start += 3;
    } else {
        /* The dedicated 0 key leaves the text pointer outside the buffer. Find
           the highlighted turn using the firmware's selection and text limit. */
        end = ram_word(0x31);
        if (end <= start + 3 || end > DIALOGUE_TEXT_LIMIT || !dialogue_speaker_at(start))
            return;
        unsigned selected = sys.ram[DIALOGUE_SELECTED_TURN];
        for (unsigned addr = start; addr + 3 < end; addr += DIALOGUE_ROW_BYTES) {
            if (!dialogue_speaker_at(addr)) continue;
            if (start != DIALOGUE_TEXT_START) {
                end = addr;
                break;
            }
            if (selected == 0) start = addr + 3;
            else selected -= 1;
        }
    }
    if (start == DIALOGUE_TEXT_START || start >= end) return;

    /* The firmware writes a NUL at the end of each displayed row. Bytes
       after it can still contain text from the previously opened lesson. */
    uint8_t text[DIALOGUE_TEXT_LIMIT - DIALOGUE_TEXT_START];
    memcpy(text, sys.ram + start, end - start);
    unsigned row_end = start - 3 + DIALOGUE_ROW_BYTES;
    for (unsigned addr = start; addr < end; addr = row_end, row_end += DIALOGUE_ROW_BYTES) {
        size_t length = (row_end < end ? row_end : end) - addr;
        uint8_t *row = text + (addr - start);
        uint8_t *padding = memchr(row, 0, length);
        if (padding) memset(padding, 0, length - (padding - row));
    }
    speak_text(text, end - start, SPEECH_DIALOGUE, false, false);
}

static void speak_ipa_example(void)
{
    /* Read the first example after 范例, skipping the $08/$09 highlight controls. */
    uint8_t text[IPA_EXAMPLE_BYTES];
    size_t length = 0;
    for (size_t i = 0; i < sizeof(text); i += 1) {
        uint8_t ch = sys.ram[IPA_EXAMPLE_LINE + i];
        if (ch == ',') break;
        if (ch >= 0x20 && ch <= 0x7e) text[length++] = ch;
    }
    speak_text(text, length, SPEECH_WORD, false, false);
}

static void speak_rom_text(unsigned addr, unsigned limit, bool first_line)
{
    const uint8_t *text = channel_rom(addr);
    size_t available = limit - addr;
    size_t length = 0;
    while (length < available && text[length] && (!first_line || text[length] != '\r'))
        length += 1;
    speak_text(text, length, SPEECH_PASSAGE, false, false);
}

static void speak_buffered_text(const uint8_t *text, size_t limit)
{
    const uint8_t *end = memchr(text, 0, limit);
    speak_text(text, end ? (size_t)(end - text) : limit, SPEECH_PASSAGE, false, false);
}

static bool english_entry_open(void)
{
    /* Entering from the menu and using the 双解 shortcut place the same
       viewer controls eight bytes apart. The title outlives the viewer. */
    return sys.bk_tab[9] == 0xfec &&
           ((ram_word(0x1741) == 0x2806 && ram_word(0x1747) == ENGLISH_ENTRY_TEXT) ||
            (ram_word(0x1739) == 0x2806 && ram_word(0x173f) == ENGLISH_ENTRY_TEXT));
}

static void read_entry_headword(void)
{
    /* The first/last entry alert and speed dialog reuse $3a74 as bitmap
       scratch space. Read the title between the viewer's two $09 markers. */
    const uint8_t *title = sys.ram + ENGLISH_ENTRY_TEXT;
    if (*title++ != 0x09) return;
    size_t length = 0;
    while (length < HEADWORD_CAPACITY - 1) {
        uint8_t ch = *title++;
        if (ch == 0x09) {
            saved_headword[length] = 0;
            return;
        }
        if (ch == 0x05) ch = '='; /* syllable break */
        if (ch < 0x20) break;
        if (ch == 0xfe && *title >= 0xea && *title <= 0xf2)
            ch = '1' + (*title++ - 0xea); /* numbered homograph */
        saved_headword[length++] = ch;
    }
    saved_headword[0] = 0;
}

static void speak_headword(const uint8_t *word, unsigned repeats)
{
    const uint8_t *end = memchr(word, 0, HEADWORD_CAPACITY);
    if (!end) return;
    enum speech_format format = SPEECH_WORD;
    for (const uint8_t *ch = word; ch < end; ch += 1) {
        if (*ch < 0x20) return;
        if (*ch < 0x80) continue;
        /* The common word viewer also hosts mixed GBK titles such as SIM卡. */
        format = SPEECH_PASSAGE;
    }
    for (unsigned i = 0; i < repeats; i += 1)
        speak_text(word, end - word, format, false, false);
}

static void speak_english_comparison(unsigned addr)
{
    /* 英美对照 opens a two-line entry prefixed by 英国英语： and 美国英语：. */
    static const uint8_t labels[2][10] = {
        { 0xd3, 0xa2, 0xb9, 0xfa, 0xd3, 0xa2, 0xd3, 0xef, 0xa3, 0xba },
        { 0xc3, 0xc0, 0xb9, 0xfa, 0xd3, 0xa2, 0xd3, 0xef, 0xa3, 0xba }
    };
    if (addr < 0x2c00 || addr > 0x3f00) return;
    for (unsigned line = 0; line < 2; line += 1) {
        const uint8_t *record = sys.ram + addr;
        bool american = memcmp(record, labels[1], sizeof(labels[1])) == 0;
        if (!american && memcmp(record, labels[0], sizeof(labels[0])) != 0) return;
        const uint8_t *text = record + sizeof(labels[0]);
        size_t length = 0;
        while (length < HEADWORD_CAPACITY && text[length] && text[length] != '\r') length += 1;
        speak_text(text, length, SPEECH_PASSAGE, false, american);
        if (text[length] != '\r') return;
        addr = (unsigned)(text + length + 1 - sys.ram);
    }
}

static void speak_open_dictionary_text(void)
{
    unsigned bank = sys.bk_tab[9];
    unsigned viewer_text = ram_word(VIEWER_TEXT_POINTER);
    unsigned viewer_addr = PA(viewer_text);
    if (bank == 0xfec && memcmp(sys.ram + 0x2c00, "un\0\x08\x09", 5) == 0) {
        /* The Hanzi entry title is bracketed by font controls. Stop before
           variant spellings and the firmware's encoded homograph number. */
        const uint8_t *word = sys.ram + 0x2c05;
        size_t length = 0;
        while (length < HEADWORD_CAPACITY && word[length] >= 0x81 &&
               word[length] < 0xfe && word[length + 1] >= 0x40)
            length += 2;
        speak_text(word, length, SPEECH_PASSAGE, false, false);
    } else if (bank == DICTATION_SCRIPT_BANK) {
        speak_english_comparison(viewer_text);
    } else if ((sys.ram[_PB] >> 6) == 1 && viewer_text == ram_word(DOCUMENT_TEXT_POINTER) &&
               viewer_addr >= STUDY_ARTICLE_ROM_START && viewer_addr < STUDY_ARTICLE_ROM_LIMIT) {
        /* 英语语法 and 社交礼仪 remap the ROM window for each open article. */
        speak_rom_text(viewer_addr, STUDY_ARTICLE_ROM_LIMIT, false);
    } else if (bank == 0x0fdc && ram_word(BOOK_WINDOW_POINTER) == BOOK_WINDOW) {
        /* The renderer draws six rows from this offset within the cached window. */
        unsigned offset = ram_word(BOOK_SCROLL_ROW) * BOOK_LINE_BYTES;
        if (offset <= BOOK_WINDOW_BYTES - BOOK_PAGE_BYTES)
            speak_buffered_text(sys.ram + BOOK_WINDOW_TEXT + offset, BOOK_PAGE_BYTES);
    } else if ((sys.ram[_PB] >> 6) == 3 &&
               bank >= (REFERENCE_ROM_START >> 12) && bank < (REFERENCE_ROM_LIMIT >> 12)) {
        /* The viewer updates this pointer and remaps its ROM window when
           moving to another article. The text starts after the line count. */
        unsigned addr = PA(ram_word(REFERENCE_TEXT_POINTER));
        if (addr < REFERENCE_ROM_START + 2 || addr >= REFERENCE_ROM_LIMIT) return;
        const uint8_t *record = channel_rom(addr - 2);
        unsigned lines = ram_word(DOCUMENT_TEXT_POINTER);
        unsigned length = lines * REFERENCE_LINE_BYTES;
        if (length && length <= REFERENCE_ROM_LIMIT - addr && (record[0] | (record[1] << 8)) == lines)
            speak_buffered_text(record + 2, length);
    }
}

/* A4988 games often draw directly into LCD RAM over several 60 Hz steps,
   then poll the keyboard or wait for the next event. Capture the complete
   image just before the next drawing sequence, even if the previous one
   finished in this same CPU step. Games without these calls stay live. */
static void game_lcd_service(uint16_t service)
{
    switch (service) {
    case 0xe7c1: /* poll key */
    case 0xe935: /* wait for event */
        lcd_redrawing = false;
        lcd_sync_frames = LCD_SYNC_FRAMES;
        break;
    case 0xe78e: /* bitmap */
    case 0xe79a: /* string */
    case 0xe85d: /* clear rectangle */
        if (lcd_sync_frames && !lcd_redrawing) {
            memcpy(lcd_before_draw, sys.ram + LCD_RAM_START, sizeof(lcd_before_draw));
            lcd_before_draw[0] = sys.ram[LCD_RAM_END];
            lcd_redrawing = true;
        }
        break;
    }
}

/* Some games put the six-byte RNG record on the software stack. Its address
   is only meaningful when the game actually passes it to A4988 Random. */
static void seed_next_game_roll(void)
{
    unsigned sp = ram_word(0x28);
    if (sys.bk_tab[1] != 1 || sp < 0x1000 || sp > 0x17fe) return;
    unsigned addr = ram_word(sp);
    if (addr < sp + 2 || addr > 0x1ffa || !ram_word(addr + 4)) return;
    /* Leave the upper bound, return value and firmware code untouched. */
    for (unsigned i = 0; i < 4; ++i)
        sys.ram[addr + i] = pending_game_seed >> (8 * i);
    game_seed_pending = false;
}

static bool firmware_call(uint16_t caller, uint16_t target)
{
    if (sys.game_loaded) {
        /* Observe the A4988 banked service dispatcher. Always let it run. */
        if (target == 0xd2f6 && PA(target) == 0xe882f6 && sys.bk_tab[0xe] == 0x0e89) {
            unsigned service = ram_word(__addr_reg);
            if (game_seed_pending && service == 0xe959)
                seed_next_game_roll();
            game_lcd_service(service);
        }
        return false;
    }
    if (sys.bk_sys_d != 0x0e88)
        return false;
    if (caller == 0x8450 && target == 0x7ce5 &&
        PA(caller) == 0xe9f450 && PA(target) == 0xe9ece5) {
        /* Always bypass the absent DSP, even if the displayed turn has no readable text. */
        if (dialogue_speech_requested) speak_dialogue_line();
        return true;
    }
    if (caller == 0x8453 && target == 0x7d57 &&
        PA(caller) == 0xe9f453 && PA(target) == 0xe9ed57)
        return true;

    /* A4988's word playback routine calls the external speech DSP setup at
       $E9F9DC, then starts playback at $E9F9DF. Hand the headword to the web
       frontend and skip both calls so the firmware won't wait for the DSP. */
    if (caller == 0x89dc && target == 0x7ce5 &&
        PA(caller) == 0xe9f9dc && PA(target) == 0xe9ece5) {
        unsigned volume = sys.ram[0x2059];
        if (!volume || !(sys.ram[0x2051] || sys.ram[0x2052])) return true;

        unsigned operand = ram_word(0x28);
        unsigned bank = sys.bk_tab[9];
        unsigned document_addr = PA(ram_word(DOCUMENT_TEXT_POINTER));
        if (bank == DICTATION_SCRIPT_BANK && operand == DICTATION_WORD_RECORD) {
            /* 听写测验 supplies the answer after a four-byte record header.
               Its script requests two readings of each question. */
            unsigned length = sys.ram[DICTATION_WORD_RECORD + 3];
            if (length <= HEADWORD_CAPACITY)
                speak_text(sys.ram + DICTATION_WORD_RECORD + 4, length, SPEECH_WORD,
                           ram_word(0x2f) == DICTATION_FIRST_READING, false);
        } else if (bank == DICTATION_SCRIPT_BANK && operand == IPA_EXAMPLE_RECORD) {
            speak_ipa_example();
        } else if (operand == PRACTICAL_VOCABULARY_RECORD && (sys.ram[_PB] >> 6) == 1 &&
                   document_addr >= VOCABULARY_ROM_START && document_addr < VOCABULARY_ROM_LIMIT) {
            speak_rom_text(document_addr, VOCABULARY_ROM_LIMIT, true);
        } else {
            const uint8_t *headword = saved_headword[0] ?
                                      saved_headword : sys.ram + DICTIONARY_HEADWORD;
            headword_fallback_frames = 0;
            speak_headword(headword, 1);
        }
        return true;
    }
    return caller == 0x89df && target == 0x7d57 &&
           PA(caller) == 0xe9f9df && PA(target) == 0xe9ed57;
}

static uint8_t flash_read(uint32_t addr)
{
    static uint8_t flash_info[0x35] = {
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x51, 0x52, 0x59, 0x01, 0x07, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x27, 0x36, 0x00, 0x00, 0x04,
        0x00, 0x04, 0x06, 0x01, 0x00, 0x01, 0x01, 0x15,
        0x00, 0x00, 0x00, 0x00, 0x02, 0xff, 0x01, 0x10,
        0x00, 0x1f, 0x00, 0x00, 0x01,
    };
    if (sys.flash_cmd == 0 || sys.flash_cmd == 1) {
        addr = (addr + 0x8000) % 0x200000;
        return sys.flash[addr];
    } else {
        if (addr >= sizeof(flash_info)) return 0x00;
        return flash_info[addr];
    }
}

static void flash_write(uint32_t addr, uint8_t val)
{
    switch (sys.flash_cycles) {
    case 0:
        if (addr == 0x5555 && val == 0xaa)
            sys.flash_cycles += 1;
        else if (val == 0xf0)
            sys.flash_cmd = 0;
        break;
    case 1:
    case 4:
        if (addr == 0x2aaa && val == 0x55)
            sys.flash_cycles += 1;
        break;
    case 2:
        if (addr != 0x5555)
            return;
        switch (val) {
        case 0xa0:
            sys.flash_cmd = 1;
            sys.flash_cycles += 1;
            break;
        case 0x80:
            sys.flash_cycles += 1;
            break;
        case 0x90:
            sys.flash_cmd = 2;
            sys.flash_cycles = 0;
            break;
        case 0x98:
            sys.flash_cmd = 3;
            sys.flash_cycles = 0;
            break;
        case 0xf0:
            sys.flash_cmd = 0;
            sys.flash_cycles = 0;
            break;
        }
        break;
    case 3:
        if (sys.flash_cmd == 1) {
            sys.flash_cmd = 0;
            sys.flash_cycles = 0;
            addr = (addr + 0x8000) % 0x200000;
            if (sys.flash[addr] != val) {
                sys.flash[addr] = val;
                if (flash_change_is_persistent(addr))
                    save_ram_revision += 1;
            }
        } else if ((addr == 0x5555) && (val == 0xaa)) {
            sys.flash_cycles += 1;
        }
        break;
    case 5:
        switch (val) {
        case 0x10:
            if (addr == 0x5555) {
                memset(sys.flash, 0xff, 0x200000);
                save_ram_revision += 1;
            }
            break;
        case 0x30:
            addr = (addr + 0x8000) % 0x200000;
            memset(sys.flash + (addr & 0x1ff000), 0xff, 0x1000);
            if (flash_change_is_persistent(addr & 0x1ff000))
                save_ram_revision += 1;
            break;
        case 0x50:
            addr = ((addr & 0x1f0000) + 0x8000) % 0x200000;
            memset(sys.flash + addr, 0xff, 0x8000);
            if (flash_change_is_persistent(addr))
                save_ram_revision += 1;
            addr = (addr + 0x8000) % 0x200000;
            memset(sys.flash + addr, 0xff, 0x8000);
            if (flash_change_is_persistent(addr))
                save_ram_revision += 1;
            break;
        }
        sys.flash_cmd = 0;
        sys.flash_cycles = 0;
        break;
    }
    if (sys.flash_cmd == 2 || sys.flash_cmd == 3) {
        for (int i = 0; i < 0x100; i += 1) {
            if (sys.mem_r[i] >= sys.flash && sys.mem_r[i] < sys.flash + 0x200000) {
                sys.mem_r[i] = 0;
            }
        }
    }
}

static uint8_t invalid_read(uint16_t addr)  { return 0x00; }
static void invalid_write(uint16_t addr, uint8_t val) {}

static uint8_t ram_read(uint16_t addr)
{
    /* The firmware still exposes the UART menu. Report an empty receiver. */
    if (addr == _URCON1 && uart_enabled()) return sys.ram[addr] | 0x01;
    return sys.ram[addr];
}

static void ram_write(uint16_t addr, uint8_t val)
{
    uint8_t old_channel = sys.ram[_PB] >> 6;
    /* Only decode the viewer when the firmware consumes the key. A lookup
       may still be filling its text buffer when the browser queues 0.
       The firmware increments Bottom, then masks it back to four bits. */
    if (addr == _KeyBuffBottom && native_device()) {
        uint8_t bottom = sys.ram[_KeyBuffBottom];
        if (bottom < 16 && bottom != sys.ram[_KeyBuffTop] && val == bottom + 1)
            dictionary_speech_key(sys.ram[_KeyBuffer + bottom]);
    }
    sys.ram[addr] = val;
    if (addr == _MTCT) {
        melody_counter = val;
        melody_ticks = 0;
        if (key_tone_irq) {
            key_tone_irq = false;
            key_tone_active = true;
            /* The key branch of the melody IRQ programs a complete short pulse.
               Report it here so consecutive pulses survive frame batching. */
            EM_ASM({
                if (Module.onKeyTone) Module.onKeyTone($0, $1);
            }, speaker_frequency(sys.ram[_ML1D]), (256 - val) / 1000.0);
        }
    }
    if (addr == _ML1D || (addr == _AUDCON && !(val & 0x80))) key_tone_active = false;
    if (addr == _PB && old_channel != (val >> 6)) {
        /* A4988 uses PB[7:6] to select one of four 4/6 MiB dictionary banks. */
        for (int i = 1; i < 16; i += 1)
            mem_bs(i);
    }
    if (addr == AUTO_POWER_COUNT && !native_device())
        sys.ram[addr] = 0xff;
}

static uint8_t direct_read(uint16_t addr)
{
    int _L = _ADDR1L + addr * 3;
    int _M = _L + 1, _H = _M + 1;
    uint32_t paddr = sys.ram[_L] | sys.ram[_M] << 8 | sys.ram[_H] << 16;
    if (sys.ram[_INCR] & (1 << addr)) {
        sys.ram[_L] += 1;
        if (sys.ram[_L] == 0) { sys.ram[_M] += 1; if (sys.ram[_M] == 0) sys.ram[_H] += 1; }
    }
    if (paddr < 0x8000)           return ram_read(paddr & 0x7fff);
    else if (paddr >= 0x200000 && paddr < 0x400000) return flash_read(paddr - 0x200000);
    else if (paddr >= 0x400000 && paddr < 0x800000) return *channel_rom(paddr);
    else if (paddr >= 0x800000 && paddr < 0xa00000) return sys.rom_8[paddr - 0x800000];
    else if (paddr >= 0xa00000 && paddr < 0xc00000) return sys.rom_a[paddr - 0xa00000];
    else if (paddr >= 0xc00000 && paddr < 0xe00000) return sys.rom_c[paddr - 0xc00000];
    else if (paddr >= 0xe00000 && paddr < 0x1000000) return sys.rom_e[paddr - 0xe00000];
    else return 0x00;
}

static void direct_write(uint16_t addr, uint8_t val)
{
    int _L = _ADDR1L + addr * 3, _M = _L + 1, _H = _M + 1;
    uint32_t paddr = sys.ram[_L] | sys.ram[_M] << 8 | sys.ram[_H] << 16;
    if (sys.ram[_INCR] & (1 << addr)) {
        sys.ram[_L] += 1;
        if (sys.ram[_L] == 0) { sys.ram[_M] += 1; if (sys.ram[_M] == 0) sys.ram[_H] += 1; }
    }
    if (paddr < 0x8000)           ram_write(paddr & 0x7fff, val);
    else if (paddr >= 0x200000 && paddr < 0x400000) flash_write(paddr - 0x200000, val);
}

static uint8_t page0_read(uint16_t addr)
{
    switch (addr) {
    case _DATA1: case _DATA2: case _DATA3: case _DATA4: return direct_read(addr);
    case _UART_STATUS:
        if (uart_enabled()) return sys.ram[addr] | 0x20; /* TX ready with no cable. */
        break;
    case _BK_SEL:  return sys.bk_sel;
    case _BK_ADRL: return sys.bk_tab[sys.bk_sel] & 0xff;
    case _BK_ADRH: return sys.bk_tab[sys.bk_sel] >> 8;
    }
    return sys.ram[addr];
}

static void page0_write(uint16_t addr, uint8_t val)
{
    switch (addr) {
    case _DATA1: case _DATA2: case _DATA3: case _DATA4: direct_write(addr, val); return;
    case _ISR:   sys.ram[_ISR] &= val; return;
    case _TISR:  sys.ram[_TISR] &= val; return;
    case _BK_SEL: sys.bk_sel = val & 0x0f; return;
    case _BK_ADRL:
        sys.bk_tab[sys.bk_sel] &= 0xff00; sys.bk_tab[sys.bk_sel] |= val; mem_bs(sys.bk_sel); return;
    case _BK_ADRH:
        sys.bk_tab[sys.bk_sel] &= 0x00ff; sys.bk_tab[sys.bk_sel] |= (val & 0x0f) << 8; mem_bs(sys.bk_sel); return;
    }
    sys.ram[addr] = val;
}

static void mem_init()
{
    for (int i = 0; i < 0x100; i += 1) {
        sys.mem_r[i] = 0;
        sys.mem_ir[i] = invalid_read;
        sys.mem_iw[i] = invalid_write;
    }
    for (int i = 1; i < 16; i += 1) {
        sys.mem_r[i] = sys.ram + i * 0x100;
        sys.mem_ir[i] = ram_read;
        sys.mem_iw[i] = ram_write;
    }
    sys.mem_ir[0x00] = page0_read;
    sys.mem_iw[0x00] = page0_write;
    sys.mem_r[0x03] = sys.rom_e + 0x1fff00;
    sys.mem_iw[0x03] = invalid_write;
}

/* virtual-read wrappers for banked memory */
static uint8_t flash_vread(uint16_t addr)   { return flash_read(PA(addr) - 0x200000); }
static void flash_vwrite(uint16_t addr, uint8_t val) { flash_write(PA(addr) - 0x200000, val); }
static uint8_t channel_vread(uint16_t addr) { return *channel_rom(PA(addr)); }
static uint8_t rom_8_vread(uint16_t addr)   { return sys.rom_8[PA(addr) - 0x800000]; }
static uint8_t rom_a_vread(uint16_t addr)   { return sys.rom_a[PA(addr) - 0xa00000]; }
static uint8_t rom_c_vread(uint16_t addr)   { return sys.rom_c[PA(addr) - 0xc00000]; }
static uint8_t rom_e_vread(uint16_t addr)   { return sys.rom_e[PA(addr) - 0xe00000]; }
static uint8_t ram_vread(uint16_t addr)     { return ram_read(PA(addr)); }
static void ram_vwrite(uint16_t addr, uint8_t val) { ram_write(PA(addr), val); }

static void mem_bs(uint8_t sel)
{
    uint32_t paddr = PA(sel * 0x1000);
    if (sel == 0) return;
    if (paddr < 0x8000) {
        for (int i = 0; i < 16; i += 1) {
            sys.mem_r[sel * 16 + i]  = sys.ram + paddr + i * 0x100;
            sys.mem_ir[sel * 16 + i] = ram_vread;
            sys.mem_iw[sel * 16 + i] = ram_vwrite;
        }
    } else if (paddr >= 0x200000 && paddr < 0x400000) {
        for (int i = 0; i < 16; i += 1) {
            uint32_t faddr = (paddr - 0x200000 + 0x8000) % 0x200000;
            sys.mem_r[sel * 16 + i]  = sys.flash + faddr + i * 0x100;
            sys.mem_ir[sel * 16 + i] = flash_vread;
            sys.mem_iw[sel * 16 + i] = flash_vwrite;
        }
    } else if (paddr >= 0x400000 && paddr < 0x800000) {
        uint8_t *rom = channel_rom(paddr);
        for (int i = 0; i < 16; i += 1) {
            sys.mem_r[sel * 16 + i]  = rom + i * 0x100;
            sys.mem_ir[sel * 16 + i] = channel_vread;
            sys.mem_iw[sel * 16 + i] = invalid_write;
        }
    } else if (paddr >= 0x800000 && paddr < 0xa00000) {
        for (int i = 0; i < 16; i += 1) {
            sys.mem_r[sel * 16 + i]  = sys.rom_8 + (paddr - 0x800000) + i * 0x100;
            sys.mem_ir[sel * 16 + i] = rom_8_vread;
            sys.mem_iw[sel * 16 + i] = invalid_write;
        }
    } else if (paddr >= 0xa00000 && paddr < 0xc00000) {
        for (int i = 0; i < 16; i += 1) {
            sys.mem_r[sel * 16 + i]  = sys.rom_a + (paddr - 0xa00000) + i * 0x100;
            sys.mem_ir[sel * 16 + i] = rom_a_vread;
            sys.mem_iw[sel * 16 + i] = invalid_write;
        }
    } else if (paddr >= 0xc00000 && paddr < 0xe00000) {
        for (int i = 0; i < 16; i += 1) {
            sys.mem_r[sel * 16 + i]  = sys.rom_c + (paddr - 0xc00000) + i * 0x100;
            sys.mem_ir[sel * 16 + i] = rom_c_vread;
            sys.mem_iw[sel * 16 + i] = invalid_write;
        }
    } else if (paddr >= 0xe00000 && paddr < 0x1000000) {
        for (int i = 0; i < 16; i += 1) {
            sys.mem_r[sel * 16 + i]  = sys.rom_e + (paddr - 0xe00000) + i * 0x100;
            sys.mem_ir[sel * 16 + i] = rom_e_vread;
            sys.mem_iw[sel * 16 + i] = invalid_write;
        }
    } else {
        for (int i = 0; i < 16; i += 1) {
            sys.mem_r[sel * 16 + i]  = 0;
            sys.mem_ir[sel * 16 + i] = invalid_read;
            sys.mem_iw[sel * 16 + i] = invalid_write;
        }
    }
}

static uint8_t mem_readx(uint16_t addr)
{
    uint8_t page = addr >> 8;
    return sys.mem_r[page][addr & 0xff];
}

static uint8_t mem_read(uint16_t addr)
{
    /* Ordinary zero-page bytes and the stack are unbanked. Keep the
       indirect data ports and bank registers on the page0_read path. */
    if (addr > _BK_ADRH && addr < _SYSCON) return sys.ram[addr];
    if (addr == _URCON1) return ram_read(addr);
    uint8_t page = addr >> 8;
    if (sys.mem_r[page])
        return sys.mem_r[page][addr & 0xff];
    else
        return sys.mem_ir[page](addr);
}

static uint16_t mem_read16(uint16_t addr)
{
    return mem_read(addr) | (mem_read(addr + 1) << 8);
}

static uint16_t mem_readx16(uint16_t addr)
{
    return mem_readx(addr) | (mem_readx(addr + 1) << 8);
}

static uint16_t mem_read16_wrapped(uint16_t addr)
{
    return mem_read(addr) | (mem_read((addr + 1) & 0xff) << 8);
}

static void mem_write(uint16_t addr, uint8_t val)
{
    /* These fixed pages have no ram_write side effects. Page 2 contains
       device registers, page 3 is ROM and 0x1000 starts banked memory. */
    if ((addr > _BK_ADRH && addr < _SYSCON) ||
        (addr >= LCD_RAM_START && addr < LCD_RAM_END)) {
        sys.ram[addr] = val;
        return;
    }
    return sys.mem_iw[addr >> 8](addr, val);
}

static void sys_timer(uint32_t n)
{
    if (native_device() && (sys.ram[_TIER] & 0x20) && (sys.ram[_AUDCON] & 0xc0) &&
        !(sys.ram[_TISR] & 0x20)) {
        /* MT is driven separately from the four software timers. */
        melody_ticks += n;
        melody_counter += melody_ticks / 10;
        melody_ticks %= 10;
        if (melody_counter >= 0x100) {
            melody_counter &= 0xff;
            sys.ram[_TISR] |= 0x20;
            sys.ram[_SYSCON] &= 0xf7;
        }
    }
    uint32_t *t = timing.timers;
    for (int i = 0; i < 4; i += 1) {
        if (sys.ram[_STCON] & (1 << i)) {
            t[i] += n;
            if (t[i] >= 0x100) {
                t[i] = sys.ram[_ST1LD + i];
                if (sys.ram[_TIER] & (1 << i)) {
                    sys.ram[_TISR] |= (1 << i);
                    sys.ram[_SYSCON] &= 0xf7;
                }
            }
        }
    }
    if (sys.ram[_STCTCON] & 0x10) {
        t[4] += n;
        if (t[4] >= 0x1000) {
            t[4] = sys.ram[_CTLD];
            if (sys.ram[_IER] & 0x02) {
                sys.ram[_ISR] |= 0x02;
                sys.ram[_SYSCON] &= 0xf7;
            }
        }
    }
}

static unsigned calendar_year(void)
{
    return sys.ram[CALENDAR_YEAR] | (sys.ram[CALENDAR_YEAR + 1] << 8);
}

static unsigned days_in_year(unsigned year)
{
    return 365 + (year % 4 == 0 && (year % 100 != 0 || year % 400 == 0));
}

static void sys_rtc()
{
    if ((sys.ram[_STCTCON] & 0x40) == 0x00) return;
    if (sys.ram[_RTCSEC]++ == 59) {
        sys.ram[_RTCSEC] = 0;
        if (sys.ram[_RTCMIN]++ == 59) {
            sys.ram[_RTCMIN] = 0;
            if (sys.ram[_RTCHR]++ == 23) {
                sys.ram[_RTCHR] = 0;
                if (sys.ram[_RTCDAYL]++ == 0xff) {
                    if (sys.ram[_RTCDAYH]++ == 1) {
                        sys.ram[_RTCDAYH] = 0;
                    }
                }
                unsigned year = calendar_year();
                unsigned day = sys.ram[_RTCDAYL] | (sys.ram[_RTCDAYH] << 8);
                if (!sys.game_loaded && year >= 1900 && year < 2099 && day == days_in_year(year) + 1) {
                    year += 1;
                    sys.ram[CALENDAR_YEAR] = year;
                    sys.ram[CALENDAR_YEAR + 1] = year >> 8;
                    sys.ram[_RTCDAYL] = 1;
                    sys.ram[_RTCDAYH] = 0;
                }
            }
        }
    }
    if ((sys.ram[_STCTCON] & 0x20) == 0x00) return;
    if ((sys.ram[_RTCMIN] == sys.ram[_ALMMIN]) &&
        (sys.ram[_RTCHR] == sys.ram[_ALMHR]) &&
        (sys.ram[_RTCDAYL] == sys.ram[_ALMDAYL]) &&
        (sys.ram[_RTCDAYH] == sys.ram[_ALMDAYH])) {
        sys.ram[_ISR] |= 0x01;
        if (sys.ram[_IER] & 0x01)
            sys.ram[_SYSCON] &= 0xf7;
    }
}

static void sys_isr()
{
    uint8_t idx = 0;
    if (sys.cpu.status & 0x04) return;
    if ((sys.ram[_ISR] & 0x80) && (sys.ram[_IER] & 0x80)) {
        idx = 0x02;
        sys.ram[_ISR] &= 0x7f;
        return;
    } else if ((sys.ram[_ISR] & 0x01) && (sys.ram[_IER] & 0x01)) {
        idx = 0x13;
    } else if ((sys.ram[_ISR] & 0x02) && (sys.ram[_IER] & 0x02)) {
        idx = 0x12;
    } else if ((sys.ram[_TISR] & 0x20) && (sys.ram[_TIER] & 0x20)) {
        idx = 0x11;
        key_tone_irq = native_device() && (sys.ram[AUDIO_FLAGS] & AUDIO_KEY_PENDING);
    } else if ((sys.ram[_TISR] & 0x80) && (sys.ram[_TIER] & 0x80)) {
        idx = 0x10;
    } else if ((sys.ram[_TISR] & 0x40) && (sys.ram[_TIER] & 0x40)) {
        idx = 0x0f;
    } else if ((sys.ram[_TISR] & 0x01) && (sys.ram[_TIER] & 0x01)) {
        idx = 0x03;
        sys.ram[_TISR] &= 0xfe;
        sys.ram[0x2018] += 1;
        if (sys.ram[0x2018] >= sys.ram[0x2019]) {
            sys.ram[0x201e] |= 0x01;
            sys.ram[0x2018] = 0;
        }
        return;
    } else if ((sys.ram[_TISR] & 0x02) && (sys.ram[_TIER] & 0x02)) {
        idx = 0x04;
    } else if ((sys.ram[_TISR] & 0x04) && (sys.ram[_TIER] & 0x04)) {
        idx = 0x05;
    } else if ((sys.ram[_TISR] & 0x08) && (sys.ram[_TIER] & 0x08)) {
        idx = 0x06;
    } else {
        return;
    }
    s6502_push(sys.cpu.pc >> 8);
    s6502_push(sys.cpu.pc & 0xff);
    s6502_push(sys.cpu.status);
    sys.cpu.status |= 0x04;
    sys.cpu.pc = 0x0300 + idx * 4;
}

static void sys_step()
{
    uint32_t tstep = 400 * vars.cpu_rate / vars.timer_rate;
    if (native_device() && (sys.ram[_SYSCON] & 0x48) == 0x48)
        return; /* RTC and the power key can wake hardware sleep. */
    int32_t cycles = timing.cycles + vars.cpu_rate * 4000000 / 60;
    uint32_t ticked = timing.ticked;
    while (ticked + tstep < cycles) {
        if (sys_halt_p()) {
            ticked += tstep;
            sys_timer(1);
        } else {
            uint32_t p = ticked / tstep;
            sys_isr();
            ticked += s6502_exec(&sys.cpu, 0x100);
            uint32_t q = ticked / tstep;
            sys_timer(q - p);
        }
    }
    timing.cycles = cycles - ticked;
    timing.ticked = ticked % tstep;
}

// END OF PART A

/* ---- key definitions ---- */
enum _key {
    KEY_ON_OFF     = 0x00,
    KEY_HOME_MENU  = 0x01,
    KEY_EC_SJ      = 0x02,
    KEY_EC_SW      = 0x03,
    KEY_CE         = 0x04,
    KEY_DLG        = 0x05,
    KEY_DOWNLOAD   = 0x06,
    KEY_SPK        = 0x07,
    KEY_1          = 0x08,
    KEY_2          = 0x09,
    KEY_3          = 0x0a,
    KEY_4          = 0x0b,
    KEY_5          = 0x0c,
    KEY_6          = 0x0d,
    KEY_7          = 0x0e,
    KEY_8          = 0x0f,
    KEY_9          = 0x30,
    KEY_0          = 0x31,
    KEY_Q          = 0x10,
    KEY_W          = 0x11,
    KEY_E          = 0x12,
    KEY_R          = 0x13,
    KEY_T          = 0x14,
    KEY_Y          = 0x15,
    KEY_U          = 0x16,
    KEY_I          = 0x17,
    KEY_O          = 0x32,
    KEY_P          = 0x33,
    KEY_SPACE      = 0x36,
    KEY_A          = 0x18,
    KEY_S          = 0x19,
    KEY_D          = 0x1a,
    KEY_F          = 0x1b,
    KEY_G          = 0x1c,
    KEY_H          = 0x1d,
    KEY_J          = 0x1e,
    KEY_K          = 0x1f,
    KEY_L          = 0x34,
    KEY_INPUT      = 0x20,
    KEY_CAPS       = KEY_INPUT,
    KEY_Z          = 0x21,
    KEY_X          = 0x22,
    KEY_C          = 0x23,
    KEY_V          = 0x24,
    KEY_B          = 0x25,
    KEY_N          = 0x26,
    KEY_M          = 0x27,
    KEY_ZY         = 0x28,
    KEY_SHIFT      = KEY_ZY,
    KEY_HELP       = 0x29,
    KEY_SEARCH     = 0x2a,
    KEY_INSERT     = 0x2b,
    KEY_MODIFY     = 0x2c,
    KEY_DEL        = 0x2d,
    KEY_SHIFT_4988 = 0x2d,
    KEY_EXIT       = 0x2e,
    KEY_ENTER      = 0x2f,
    KEY_UP         = 0x35,
    KEY_DOWN       = 0x38,
    KEY_LEFT       = 0x37,
    KEY_RIGHT      = 0x39,
    KEY_PGUP       = 0x3a,
    KEY_PGDN       = 0x3b,
};

static void dictionary_speech_key(uint8_t key)
{
    saved_headword[0] = 0;
    headword_fallback_frames = 0;
    if (!sys.ram[0x2059] || (key != KEY_0 && key != KEY_9)) return;
    if (english_entry_open()) {
        read_entry_headword();
        /* Give native playback priority for entries with recordings. */
        headword_fallback_frames = 6;
        headword_fallback_repeats = key == KEY_9 ? 3 : 1;
    } else if (key == KEY_0) {
        speak_open_dictionary_text();
    }
}

static void sys_keydown(uint8_t key)
{
    bool dictionary = native_device();
    if (key == 0 ? !dictionary : dictionary && (sys.ram[SYSTEM_EVENTS] & SYSTEM_SLEEPING)) return;
    if (dictionary) {
        /* The browser cancels immediately, even if an earlier pronunciation
           key is still waiting behind a slow lookup in the firmware ring. */
        speech_cancelled = key == KEY_EXIT || key == KEY_HOME_MENU || key == KEY_ON_OFF;
        dialogue_speech_requested = key == KEY_0 || key == KEY_LEFT || key == KEY_RIGHT;
        sys.ram[AUTO_POWER_COUNT] = sys.ram[AUTO_POWER_DELAY];
        /* The Web already delivers a debounced key to the firmware buffer.
           Mirror the native keypad interrupt's melody start as well. */
        if (sys.ram[AUDIO_FLAGS] & AUDIO_KEY_ENABLED) {
            sys.ram[AUDIO_FLAGS] |= AUDIO_KEY_PENDING;
            sys.ram[_AUDCON] |= 0xc0;
            sys.ram[_TIER] |= 0x20;
            sys.ram[_ML1D] = sys.ram[_ML2D] = 0;
            ram_write(_MTCT, 0xfe);
        }
    }
    sys.ram[_SYSCON] &= 0xf7;
    sys.ram[_KEYCODE] = key | 0x80;
    sys.ram[_ISR] |= 0x80;
    if (sys.ram[_IER] & 0x80) {
        /* Dictionary searches can take several frames for a single letter.
           Append to the firmware ring at Top and let it advance Bottom.
           Games expect the original one-key mailbox. Power preempts typing. */
        if (!dictionary || key == KEY_ON_OFF)
            sys.ram[_KeyBuffTop] = sys.ram[_KeyBuffBottom] = 0x0f;
        uint8_t top = sys.ram[_KeyBuffTop] & 0x0f;
        sys.ram[_KeyBuffer + top] = key & 0x3f;
        sys.ram[_KeyBuffTop] = (top + 1) & 0x0f;
        sys.ram[_KEYCODE] = 0x00;
    }
}

static void key_queue_clear(void)
{
    key_queue_head = 0;
    key_queue_size = 0;
}

static void key_queue_push(uint8_t key)
{
    if (key == KEY_ON_OFF) {
        if (!native_device()) return;
        key_queue_clear();
    }

    /* Browser key repeat can briefly outrun the emulated firmware. Keep the oldest
       inputs in order; SEARCH/DEL are user actions, so preserve them even if that
       means discarding a full backlog of movement repeats. */
    if (key_queue_size == KEY_QUEUE_CAPACITY) {
        if (key != KEY_SEARCH && key != KEY_DEL) return;
        key_queue_clear();
    }

    uint8_t tail = (uint8_t)((key_queue_head + key_queue_size) % KEY_QUEUE_CAPACITY);
    key_queue[tail] = key;
    key_queue_size += 1;
}

static void key_queue_pump(void)
{
    if (key_queue_size == 0) return;

    uint8_t key = key_queue[key_queue_head];
    /* Keep one slot empty so the firmware can distinguish full from empty. */
    if (key != KEY_ON_OFF && native_device() && (sys.ram[_IER] & 0x80) &&
        ((sys.ram[_KeyBuffTop] + 1) & 0x0f) == sys.ram[_KeyBuffBottom]) return;

    key_queue_head = (uint8_t)((key_queue_head + 1) % KEY_QUEUE_CAPACITY);
    key_queue_size -= 1;
    sys_keydown(key);
}

static uint32_t rgb565_to_rgba32(uint16_t c)
{
    uint32_t r = ((c >> 11) & 0x1f) << 3;
    uint32_t g = ((c >> 5) & 0x3f) << 2;
    uint32_t b = (c & 0x1f) << 3;
    return r | (g << 8) | (b << 16) | 0xff000000u;
}

static uint8_t lcd_voltage(void)
{
    return !sys.game_loaded && sys.ram[LCD_VOLTAGE] ?
           sys.ram[LCD_VOLTAGE] : DEFAULT_LCD_VOLTAGE;
}

static uint16_t mix_lcd_colors(uint16_t from, uint16_t to, unsigned percent)
{
    unsigned red = ((from >> 11) * (100 - percent) + (to >> 11) * percent) / 100;
    unsigned green = (((from >> 5) & 0x3f) * (100 - percent) + ((to >> 5) & 0x3f) * percent) / 100;
    unsigned blue = ((from & 0x1f) * (100 - percent) + (to & 0x1f) * percent) / 100;
    return (red << 11) | (green << 5) | blue;
}

static void update_rgba_colors(void)
{
    rendered_lcd_voltage = lcd_voltage();
    uint16_t bg = vars.lcd_bg;
    uint16_t fg = vars.lcd_fg;
    /* The stock brightness menu changes the LCD voltage from 20 to 50.
       Lower settings fade the ink and higher settings darken the LCD background. */
    int delta = rendered_lcd_voltage - DEFAULT_LCD_VOLTAGE;
    if (delta < 0) fg = mix_lcd_colors(fg, bg, -delta * 4);
    if (delta > 0 && delta <= 33) bg = mix_lcd_colors(bg, fg, delta * 2);
    lcd_snapshot_valid = false;

    if (vars.lcd_ghosting <= 1) {
        uint32_t paper = rgb565_to_rgba32(bg), ink = rgb565_to_rgba32(fg);
        for (int byte = 0; byte < 256; byte++)
            for (int bit = 0; bit < 8; bit++)
                lcd_pixels[byte][bit] = (byte & (0x80 >> bit)) ? ink : paper;
        return;
    }

    /* Preserve the RGB565 blend and its rounding, but compute it once per
       intensity when the palette changes instead of once per pixel per frame. */
    for (int i = 0; i < vars.lcd_ghosting; i++) {
        float a = (float)i / (vars.lcd_ghosting - 1);
        uint8_t r = (1 - a) * (bg >> 11) + a * (fg >> 11);
        uint8_t g = (1 - a) * ((bg >> 5) & 63) + a * ((fg >> 5) & 63);
        uint8_t b = (1 - a) * (bg & 31) + a * (fg & 31);
        ghost_palette[i] = rgb565_to_rgba32((r << 11) | (g << 5) | b);
    }
}

static void render_lcd_row(int y, const uint8_t *bits)
{
    uint32_t *row = rgba_fb[y];
    for (int i = 0; i < LCD_ROW_BYTES - 1; i++)
        memcpy(row + 8 * i, lcd_pixels[bits[i]], 8 * sizeof(*row));
    /* The last byte has only seven visible pixels. */
    memcpy(row + LCD_WIDTH - 7, lcd_pixels[bits[LCD_ROW_BYTES - 1]], 7 * sizeof(*row));
}

static void fade_lcd_row(int y, const uint8_t *bits)
{
    for (int x = 0; x < LCD_WIDTH; x++) {
        int level = ghost_level[y][x];
        level += (bits[x / 8] & (0x80 >> (x % 8))) ? 1 : -1;
        if (level < 0) level = 0;
        if (level >= vars.lcd_ghosting) level = vars.lcd_ghosting - 1;
        ghost_level[y][x] = level;
        rgba_fb[y][x] = ghost_palette[level];
    }
}

static bool render_lcd(void)
{
    /* The hardware mirror must be updated even while a redraw is hidden.
       Bound the wait in case the game switches to direct writes or stops
       polling. A halted CPU has already finished drawing. */
    sys.ram[LCD_RAM_START] = sys.ram[LCD_RAM_END];
    const uint8_t *src = sys.ram + LCD_RAM_START;
    if (lcd_sync_frames) {
        if (sys_halt_p()) lcd_redrawing = false;
        if (lcd_redrawing) src = lcd_before_draw;
        lcd_sync_frames--;
    }

    /* RAM rows run from y=65 down to 0, then from 66 up to 95. The left
       eight pixels live at byte 19 of the preceding RAM row, wrapping at 0. */
    uint8_t left = src[(LCD_HEIGHT - 1) * LCD_RAM_STRIDE + 19];
    bool dirty = false;
    for (int i = 0; i < LCD_HEIGHT; i++, src += LCD_RAM_STRIDE) {
        int y = i <= 65 ? 65 - i : i;
        uint8_t bits[LCD_ROW_BYTES];
        bits[0] = left;
        left = src[19];
        memcpy(bits + 1, src, LCD_ROW_BYTES - 1);
        bits[LCD_ROW_BYTES - 1] &= 0xfe; /* Column 160 is outside the LCD. */

        if (!lcd_snapshot_valid || memcmp(lcd_ram_snapshot[y], bits, sizeof(bits))) {
            memcpy(lcd_ram_snapshot[y], bits, sizeof(bits));
            /* After this many steps every pixel in the row has settled. */
            if (vars.lcd_ghosting > 1) fade_remaining[y] = vars.lcd_ghosting - 1;
        } else if (!fade_remaining[y]) {
            continue;
        }
        dirty = true;
        if (fade_remaining[y]) {
            fade_lcd_row(y, bits);
            fade_remaining[y]--;
        } else {
            render_lcd_row(y, bits);
        }
    }
    lcd_snapshot_valid = true;
    return dirty;
}

static void sys_boot(void)
{
    game_seed_pending = false;
    memset(&timing, 0, sizeof(timing));
    memset(sys.ram, 0, sizeof(sys.ram));
    memset(sys.bk_tab, 0, sizeof(sys.bk_tab));
    sys.bk_sel = 0;
    sys.bk_sys_d = 0;
    sys.flash_cmd = 0;
    sys.flash_cycles = 0;
    sys.game_loaded = false;
    memset(ghost_level, 0, sizeof(ghost_level));
    memset(fade_remaining, 0, sizeof(fade_remaining));
    update_rgba_colors();
    save_ram_revision = 0;
    saved_headword[0] = 0;
    reset_peripherals();
    key_queue_clear();
    sys.ram[_INCR] = 0x0f;

    mem_init();
    sys.cpu = (s6502_t){ .pc = 0x350, .sp = 0xff, .status = 0x04 };
    while (sys.ram[_MTCT] != 0xfe)
        s6502_exec(&sys.cpu, 0x1000);
    sys.bk_sys_d = sys.bk_tab[0xd];
}

static int sys_init(const uint8_t *bios, size_t size)
{
    /* The complete A4988 package contains the writable factory Flash, font/data
       banks and the four PB-selected dictionary channels. Keep accepting the old
       font+0E package so existing local builds fail gracefully during upgrades. */
    if (bios == NULL || (size != A4988_BIOS_SIZE && size != LEGACY_BIOS_SIZE)) {
        EM_ASM({ console.error("GAM4988: Invalid BIOS package"); });
        return -1;
    }

    if (size == A4988_BIOS_SIZE) {
        if (bios != sys.firmware) memcpy(sys.firmware, bios, size);
        /* flash_read expects the final 32 KiB at offset zero. RAM is cleared
           below, so it can hold the tail while we rotate Flash in place. */
        memcpy(sys.ram, sys.flash + FLASH_SIZE - 0x8000, 0x8000);
        memmove(sys.flash + 0x8000, sys.flash, FLASH_SIZE - 0x8000);
        memcpy(sys.flash, sys.ram, 0x8000);
    } else {
        memset(sys.rom_46, 0, sizeof(sys.rom_46));
        memset(sys.rom_a, 0, sizeof(sys.rom_a));
        memset(sys.rom_c, 0, sizeof(sys.rom_c));
        memset(sys.flash, 0xff, sizeof(sys.flash));
        memcpy(sys.rom_8, bios, ROM_BANK_SIZE);
        memcpy(sys.rom_e, bios + ROM_BANK_SIZE, ROM_BANK_SIZE);
    }

    sys_boot();

    EM_ASM({
        console.log("GAM4988: System initialized, model = " + ($0 === 0x0ea8 ? "legacy-compatible" : $0 === 0x0e88 ? "A4988" : "Unknown"));
    }, sys.bk_sys_d);

    return 0;
}

static uint16_t game_entry(const uint8_t *gam)
{
    return gam[0x40] | (gam[0x41] << 8);
}

static uint32_t game_data_offset(const uint8_t *gam)
{
    return gam[0x42] | (gam[0x43] << 8) | (gam[0x44] << 16) | ((uint32_t)gam[0x45] << 24);
}

static int sys_load(const uint8_t *gam, size_t size)
{
    uint16_t start = game_entry(gam);
    uint32_t data = game_data_offset(gam);
    uint8_t sys_hdr[16] = {
        0xc0, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x10, 0x00, 0x2f,
    };
    uint8_t gam_hdr[16] = {
        0xd0, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00,
        size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff,
        0x3d,
    };

    uint8_t *flash = sys.flash + 0x8000;
    memcpy(gam_hdr + 2, gam + 6, 0x0a);
    memcpy(flash, sys_hdr, 16);
    memcpy(flash+16, gam_hdr, 16);
    memcpy(flash+0xd000, gam, size);
    memset(flash+0x1000, 0x01, 0x100);
    for (int i = 0; i < 0x0c; i += 1) {
        flash[0x1000 + i] = 0x04;
    }

    if (sys.bk_sys_d == 0x0ea8) {
        memset(flash+0x7000, 0x01, 0x100);
        flash[0x70f8] = 0x02; flash[0x70f9] = 0x02;
        flash[0x70fa] = 0x02; flash[0x70fb] = 0x02;
        flash[0x70fc] = 0x02; flash[0x70fd] = 0x02;
        flash[0x70fe] = 0x03; flash[0x70ff] = 0x02;
    } else if (sys.bk_sys_d == 0x0e88) {
        memset(flash+0x8000, 0x01, 0x100);
        flash[0x80f8] = 0x02; flash[0x80f9] = 0x02;
        flash[0x80fa] = 0x02; flash[0x80fb] = 0x02;
        flash[0x80fc] = 0x02; flash[0x80fd] = 0x02;
        flash[0x80fe] = 0x03; flash[0x80ff] = 0x02;
    } else {
        return 0;
    }

    sys.bk_tab[0x5] = 0x20d;
    sys.bk_tab[0x6] = sys.bk_tab[0x05] + 1;
    sys.bk_tab[0x7] = sys.bk_tab[0x05] + 2;
    sys.bk_tab[0x8] = sys.bk_tab[0x05] + 3;
    sys.bk_tab[0x9] = 0x20d + (data >> 12);
    sys.bk_tab[0xa] = sys.bk_tab[0x09] + 1;
    sys.bk_tab[0xb] = sys.bk_tab[0x09] + 2;
    sys.bk_tab[0xc] = sys.bk_tab[0x09] + 3;
    for (int i = 0x05; i <= 0x0c; i += 1)
        mem_bs(i);
    mem_write(0x2029, 0x0d);
    mem_write(0x202a, 0x02);
    s6502_push(0x02);
    s6502_push(0x60);
    sys.cpu.pc = start;
    sys.ram[_SYSCON] &= 0xf7;
    return 1;
}

/* ---- Web Exports ---- */

/* Only for loading a fresh A4988 image before web_init. Owned by the core. */
EMSCRIPTEN_KEEPALIVE
uint8_t *web_get_firmware_buffer(void)
{
    return sys.firmware;
}

EMSCRIPTEN_KEEPALIVE
int web_init(const uint8_t *bios, size_t size)
{
    if (sys_init(bios, size) != 0) return -1;
    return (sys.bk_sys_d == 0x0ea8 || sys.bk_sys_d == 0x0e88) ? 0 : -1;
}

static bool valid_game(const uint8_t *data, size_t size)
{
    if (!data || size < 0x46 || size > 0x1e0000 || memcmp(data, "GAM\0", 4) != 0)
        return false;

    /* sys_load maps the first 16 KiB at $5000 and the declared data bank
       at $9000 in 4 KiB pages. Check both before writing either Flash image. */
    uint16_t entry = game_entry(data);
    uint32_t offset = game_data_offset(data);
    return entry >= 0x5046 && entry < 0x9000 &&
           offset >= 0x4000 && (offset & 0xfff) == 0 && offset < size && size - offset >= 0x4000;
}

EMSCRIPTEN_KEEPALIVE
int web_device_asleep(void)
{
    return native_device() && (sys.ram[SYSTEM_EVENTS] & SYSTEM_SLEEPING) != 0;
}

static void output_speaker(void)
{
    unsigned first = (sys.ram[_AUDCON] & 0x80) && !key_tone_active ? sys.ram[_ML1D] : 0;
    unsigned second = sys.ram[_AUDCON] & 0x40 ? sys.ram[_ML2D] : 0;
    if (first == speaker_voice[0] && second == speaker_voice[1]) return;
    speaker_voice[0] = first;
    speaker_voice[1] = second;
    EM_ASM({
        if (Module.onSpeaker) Module.onSpeaker($0, $1);
    }, speaker_frequency(first), speaker_frequency(second));
}

/* The A4988's file directory and two allocation tables use logical Flash
   addresses. The core stores Flash with its last 32 KiB rotated to the front. */
static uint8_t *logical_flash(uint32_t addr)
{
    return sys.flash + ((addr + 0x8000) % FLASH_SIZE);
}

static uint8_t *flash_sector_flag(unsigned sector)
{
    return logical_flash(sector < 0x100 ? 0x1000 + sector : 0x8000 + sector - 0x100);
}

EMSCRIPTEN_KEEPALIVE
int web_install_file(const uint8_t *data, size_t size)
{
    if (sys.game_loaded || sys.bk_sys_d != 0x0e88 || sys.flash_cycles || sys.flash_cmd)
        return -3;
    if (!data || size <= 0x40 || size > 0x1e0000)
        return -1;

    uint8_t type = valid_game(data, size) ? FILE_TYPE_GAME : FILE_TYPE_BOOK;
    if (type == FILE_TYPE_BOOK && memcmp(data, "TXT\0", 4) != 0)
        return -1;

    uint8_t *directory = logical_flash(0);
    uint8_t *free_entry = NULL;
    for (unsigned offset = 0; offset < FLASH_SECTOR_SIZE; offset += FILE_ENTRY_SIZE) {
        uint8_t *entry = directory + offset;
        if (entry[15] == 0x00 || entry[15] == 0xff) {
            if (!free_entry) free_entry = entry;
            if (entry[15] == 0xff) break;
            continue;
        }
        size_t stored_size = entry[12] | (entry[13] << 8) | (entry[14] << 16);
        unsigned addr = (entry[0] << 8) | (entry[1] << 16);
        if (entry[15] == type && stored_size == size && addr >= 0xf000 &&
            addr + size <= 0x1f0000 && memcmp(logical_flash(addr), data, size) == 0)
            return 0; /* Already installed. */
    }
    if (!free_entry) return -2;

    unsigned needed = (size + FLASH_SECTOR_SIZE - 1) / FLASH_SECTOR_SIZE;
    unsigned available = 0;
    for (unsigned sector = 0x0f; sector < 0x1f0; sector += 1) {
        available = *flash_sector_flag(sector) == 0xff ? available + 1 : 0;
        if (available != needed) continue;

        unsigned first = sector + 1 - needed;
        unsigned addr = first * FLASH_SECTOR_SIZE;
        uint8_t *payload = logical_flash(addr);
        memcpy(payload, data, size);
        memset(payload + size, 0xff, needed * FLASH_SECTOR_SIZE - size);
        for (unsigned allocated = first; allocated <= sector; allocated += 1)
            *flash_sector_flag(allocated) = 1;

        free_entry[0] = addr >> 8;
        free_entry[1] = addr >> 16;
        memcpy(free_entry + 2, data + 6, 10);
        free_entry[12] = size;
        free_entry[13] = size >> 8;
        free_entry[14] = size >> 16;
        free_entry[15] = type;
        save_ram_revision += 1;
        return type;
    }
    return -2;
}

EMSCRIPTEN_KEEPALIVE
int web_load_game(const uint8_t *data, size_t size)
{
    /* sys_load reads through byte 0x45 and only accepts native GAM packages.
       Validate before clearing the current Flash image so a bad local import
       cannot destroy the game that is already running. */
    if (!valid_game(data, size) || !sys.bk_sys_d)
        return 0;
    /* Each launch needs its own firmware stack, bank mappings and timers.
       Keep the hardware clock running across resets. glue.js restores the
       selected ROM's Flash and optional quick snapshot after this boot. */
    uint8_t rtc[_RTCDAYH - _RTCSEC + 1];
    memcpy(rtc, sys.ram + _RTCSEC, sizeof(rtc));
    memset(sys.flash, 0xff, sizeof(sys.flash));
    sys_boot();
    memcpy(sys.ram + _RTCSEC, rtc, sizeof(rtc));
    /* Direct launches skip the calendar setup. 幸运花 waits for a one-based day. */
    if (!sys.ram[_RTCDAYL] && !sys.ram[_RTCDAYH]) sys.ram[_RTCDAYL] = 1;
    if (!sys_load(data, size)) return 0;
    sys.game_loaded = true;
    sys.ram[AUTO_POWER_COUNT] = 0xff;
    return 1;
}

/* The web page supplies wall-clock seconds before the first GAM instruction.
   Raw launches and replay tests retain their emulated RTC. */
EMSCRIPTEN_KEEPALIVE
int web_start_game(const uint8_t *data, size_t size, unsigned seconds)
{
    if (seconds >= 60 || !web_load_game(data, size)) return 0;
    sys.ram[_RTCSEC] = seconds;
    return 1;
}

EMSCRIPTEN_KEEPALIVE
void web_defer_game_seed(uint32_t seed)
{
    if (!sys.game_loaded) return;
    pending_game_seed = seed;
    game_seed_pending = true;
}

EMSCRIPTEN_KEEPALIVE
int web_run_frame(void)
{
    key_queue_pump();
    sys_step();
    if (native_device()) {
        if (headword_fallback_frames && --headword_fallback_frames == 0 && english_entry_open())
            speak_headword(saved_headword, headword_fallback_repeats);
        output_speaker();
    }
    if (rendered_lcd_voltage != lcd_voltage())
        update_rgba_colors();

    return render_lcd();
}

static void align_minute_interrupt(void)
{
    /* While awake, the OS uses the alarm comparator for its recurring minute
       interrupt. In hardware sleep it instead holds the user's wake alarm. */
    if (sys.ram[SYSTEM_EVENTS] & SYSTEM_SLEEPING) return;
    sys.ram[_ALMMIN] = sys.ram[_RTCMIN];
    sys.ram[_ALMHR] = sys.ram[_RTCHR];
    sys.ram[_ALMDAYL] = sys.ram[_RTCDAYL];
    sys.ram[_ALMDAYH] = sys.ram[_RTCDAYH];
}

EMSCRIPTEN_KEEPALIVE
void web_tick_rtc(uint32_t seconds)
{
    for (uint32_t i = 0; i < seconds; i += 1) {
        sys_rtc();
        if (native_device() && i + 1 < seconds && (sys.ram[_ISR] & sys.ram[_IER] & 1))
            sys_step(); /* Let the firmware schedule the next minute interrupt. */
    }
}

EMSCRIPTEN_KEEPALIVE
double web_get_clock(void)
{
    unsigned year = calendar_year();
    unsigned day = sys.ram[_RTCDAYL] | (sys.ram[_RTCDAYH] << 8);
    if (sys.game_loaded || year < 1900 || year > 2099 || day == 0 || day > 511 ||
        sys.ram[_RTCHR] > 23 || sys.ram[_RTCMIN] > 59 || sys.ram[_RTCSEC] > 59)
        return 0;
    /* 512 slots per year match the RTC's nine-bit day register. */
    return (year * 512 + day - 1) * 86400.0 +
           sys.ram[_RTCHR] * 3600 + sys.ram[_RTCMIN] * 60 + sys.ram[_RTCSEC];
}

EMSCRIPTEN_KEEPALIVE
int web_set_clock(unsigned year, unsigned day, unsigned seconds)
{
    if (!web_get_clock() || year < 1900 || year > 2099 ||
        day == 0 || day > days_in_year(year) || seconds >= 86400)
        return 0;
    sys.ram[CALENDAR_YEAR] = year;
    sys.ram[CALENDAR_YEAR + 1] = year >> 8;
    sys.ram[_RTCDAYL] = day;
    sys.ram[_RTCDAYH] = day >> 8;
    sys.ram[_RTCHR] = seconds / 3600;
    sys.ram[_RTCMIN] = (seconds / 60) % 60;
    sys.ram[_RTCSEC] = seconds % 60;
    align_minute_interrupt();
    return 1;
}

EMSCRIPTEN_KEEPALIVE
void web_keydown(uint8_t key)
{
    key_queue_push(key);
}

EMSCRIPTEN_KEEPALIVE
void web_set_lcd_ghosting(uint8_t v)
{
    vars.lcd_ghosting = v;
    /* 切换残影强度时清空残影计数器，避免旧值超出新上限导致短暂过曝闪烁 */
    memset(ghost_level, 0, sizeof(ghost_level));
    memset(fade_remaining, 0, sizeof(fade_remaining));
    update_rgba_colors();
}

EMSCRIPTEN_KEEPALIVE
void web_set_lcd_bg(uint8_t r, uint8_t g, uint8_t b)
{
    /* RGB888 → RGB565：R[15:11] G[10:5] B[4:0] */
    vars.lcd_bg = (uint16_t)(((uint16_t)(r >> 3) << 11) |
                             ((uint16_t)(g >> 2) << 5)  |
                             (uint16_t)(b >> 3));
    update_rgba_colors();
}

EMSCRIPTEN_KEEPALIVE
int web_get_fb_width(void)
{
    return LCD_WIDTH;
}

EMSCRIPTEN_KEEPALIVE
int web_get_fb_height(void)
{
    return LCD_HEIGHT;
}

EMSCRIPTEN_KEEPALIVE
uint8_t* web_get_framebuffer_rgba(void)
{
    return (uint8_t*)&rgba_fb[0][0];
}

/* ---- Native Flash persistence ----

   The libretro frontend persists the rotated Flash range sys.flash[0..0x14000):
   logical $1f8000-$1fffff followed by $000000-$00bfff for a loaded game. The
   A4988 home system uses the complete 2 MiB Flash so installed dictionaries,
   notebooks and settings survive reloads too. */

EMSCRIPTEN_KEEPALIVE
size_t web_save_ram_size(void)
{
    return sys.game_loaded ? SAVE_RAM_SIZE : FLASH_SIZE;
}

EMSCRIPTEN_KEEPALIVE
void web_save_ram(uint8_t *buf)
{
    memcpy(buf, sys.flash, web_save_ram_size());
}

EMSCRIPTEN_KEEPALIVE
int web_load_save_ram(const uint8_t *buf, size_t size)
{
    if (size != web_save_ram_size()) return 0;
    memcpy(sys.flash, buf, size);
    save_ram_revision = 0;
    if (native_device()) {
        /* Normalize the TXT version field left empty by older Web imports. */
        uint8_t *directory = logical_flash(0);
        for (unsigned offset = 0; offset < FLASH_SECTOR_SIZE; offset += FILE_ENTRY_SIZE) {
            const uint8_t *entry = directory + offset;
            if (entry[15] == 0xff) break;
            if (entry[15] != FILE_TYPE_BOOK) continue;
            unsigned addr = (entry[0] << 8) | (entry[1] << 16);
            size_t length = entry[12] | (entry[13] << 8) | (entry[14] << 16);
            if (length <= 0x41 || addr < 0xf000 || addr + length > 0x1f0000) continue;
            uint8_t *book = logical_flash(addr);
            if (memcmp(book, "TXT\0\0\0", 6) || memcmp(book + 6, entry + 2, 10) ||
                memcmp(book + 16, (uint8_t[48]){0}, 48) || book[length - 1] ||
                memchr(book + 0x40, 0, length - 0x41)) continue;
            book[4] = 0x10;
            save_ram_revision = 1;
        }
    }
    return 1;
}

EMSCRIPTEN_KEEPALIVE
uint32_t web_save_ram_revision(void)
{
    return save_ram_revision;
}

/* ---- Save/Load State ---- */

struct __attribute__((packed)) sys_state {
    uint8_t ram[0x8000];
    s6502_t cpu;
    uint8_t bk_sel;
    uint16_t bk_tab[16];
    uint8_t flash_cmd;
    uint8_t flash_cycles;
    /* Append to the original wire layout. Older saves omit this suffix. */
    struct frame_timing clock;
};

EMSCRIPTEN_KEEPALIVE
size_t web_save_size(void)
{
    return sizeof(struct sys_state);
}

EMSCRIPTEN_KEEPALIVE
void web_save(uint8_t *buf)
{
    struct sys_state state;
    memcpy(&state.ram, sys.ram, sizeof(sys.ram));
    state.cpu = sys.cpu;
    state.bk_sel = sys.bk_sel;
    for (int i = 0; i < 16; ++i)
        state.bk_tab[i] = sys.bk_tab[i];
    state.flash_cmd = sys.flash_cmd;
    state.flash_cycles = sys.flash_cycles;
    state.clock = timing;
    memcpy(buf, &state, sizeof(state));
}

EMSCRIPTEN_KEEPALIVE
int web_load(const uint8_t *buf, size_t size)
{
    const size_t legacy_size = offsetof(struct sys_state, clock);
    if (buf == NULL || (size != sizeof(struct sys_state) && size != legacy_size)) return 0;
    struct sys_state state = {0};
    memcpy(&state, buf, size);
    /* The four ST counters are 8-bit, CT is 12-bit. One timer tick spans
       400 CPU cycles in this Web build. Check before mutating the machine. */
    for (int i = 0; i < 4; ++i)
        if (state.clock.timers[i] > 0xff) return 0;
    /* s6502_exec checks the budget at instruction-block exits. A block can
       overshoot the frame, leaving a signed debt smaller than one frame. */
    if (state.clock.timers[4] > 0xfff || state.clock.cycles < -(4000000 / 60) ||
        state.clock.cycles > 400 || state.clock.ticked >= 400) return 0;
    game_seed_pending = false;
    timing = state.clock;
    memcpy(sys.ram, &state.ram, sizeof(sys.ram));
    sys.cpu = state.cpu;
    sys.bk_sel = state.bk_sel;
    for (int i = 0; i < 16; ++i)
        sys.bk_tab[i] = state.bk_tab[i];
    sys.flash_cmd = state.flash_cmd;
    sys.flash_cycles = state.flash_cycles;
    for (int i = 0; i < 16; ++i)
        mem_bs(i);
    key_queue_clear();
    lcd_snapshot_valid = false;
    saved_headword[0] = 0;
    reset_peripherals();
    return 1;
}
