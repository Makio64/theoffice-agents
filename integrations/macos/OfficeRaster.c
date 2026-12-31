#include "OfficeRaster.h"
#include "OfficeCore.h"

#include <stdio.h>
#include <string.h>

static inline uint32_t rgba(uint32_t rgb, uint8_t a) {
    uint8_t r = (uint8_t)((rgb >> 16) & 0xFFu);
    uint8_t g = (uint8_t)((rgb >> 8) & 0xFFu);
    uint8_t b = (uint8_t)(rgb & 0xFFu);
    return ((uint32_t)a << 24) | ((uint32_t)b << 16) | ((uint32_t)g << 8) | (uint32_t)r;
}

static void px_rect(uint32_t *buf, int x, int y, int w, int h, uint32_t rgb) {
    int x0 = x < 0 ? 0 : x;
    int y0 = y < 0 ? 0 : y;
    int x1 = x + w > OFFICE_RASTER_W ? OFFICE_RASTER_W : x + w;
    int y1 = y + h > OFFICE_RASTER_H ? OFFICE_RASTER_H : y + h;
    uint32_t c = rgba(rgb, 0xFF);
    for (int py = y0; py < y1; py++) {
        uint32_t *row = buf + py * OFFICE_RASTER_W;
        for (int px = x0; px < x1; px++) row[px] = c;
    }
}

static void px_set(uint32_t *buf, int x, int y, uint32_t rgb) {
    if (x >= 0 && x < OFFICE_RASTER_W && y >= 0 && y < OFFICE_RASTER_H) {
        buf[y * OFFICE_RASTER_W + x] = rgba(rgb, 0xFF);
    }
}

/* Compact 3x5 bitmap font for crisp pixel signage (zero CoreText / FontConfig!). */
static uint16_t glyph3x5(char ch) {
    if (ch >= 'a' && ch <= 'z') ch = (char)(ch - 32);
    switch (ch) {
    case 'A': return 0b010101111101101;
    case 'B': return 0b110101110101110;
    case 'C': return 0b011100100100011;
    case 'D': return 0b110101101101110;
    case 'E': return 0b111100110100111;
    case 'F': return 0b111100110100100;
    case 'G': return 0b011100101101011;
    case 'H': return 0b101101111101101;
    case 'I': return 0b111010010010111;
    case 'J': return 0b001001001101010;
    case 'K': return 0b101101110101101;
    case 'L': return 0b100100100100111;
    case 'M': return 0b101111111101101;
    case 'N': return 0b111101101101101;
    case 'O': return 0b010101101101010;
    case 'P': return 0b110101110100100;
    case 'Q': return 0b010101101011001;
    case 'R': return 0b110101110101101;
    case 'S': return 0b011100010001110;
    case 'T': return 0b111010010010010;
    case 'U': return 0b101101101101111;
    case 'V': return 0b101101101101010;
    case 'W': return 0b101101111111101;
    case 'X': return 0b101101010101101;
    case 'Y': return 0b101101010010010;
    case 'Z': return 0b111001010100111;
    case '0': return 0b111101101101111;
    case '1': return 0b010110010010111;
    case '2': return 0b111001111100111;
    case '3': return 0b111001110001111;
    case '4': return 0b101101111001001;
    case '5': return 0b111100111001111;
    case '6': return 0b111100111101111;
    case '7': return 0b111001010010010;
    case '8': return 0b111101111101111;
    case '9': return 0b111101111001111;
    case ':': return 0b000010000010000;
    case '-': return 0b000000111000000;
    case '.': return 0b000000000000010;
    case '!': return 0b010010010000010;
    case '?': return 0b110001010000010;
    default:  return 0;
    }
}

static void draw_text(uint32_t *buf, int x, int y, const char *s, int scale, uint32_t rgb) {
    int cx = x;
    for (; *s; s++) {
        uint16_t g = glyph3x5(*s);
        if (g) {
            for (int r = 0; r < 5; r++) {
                for (int c = 0; c < 3; c++) {
                    if ((g >> (14 - (r * 3 + c))) & 1u) {
                        px_rect(buf, cx + c * scale, y + r * scale, scale, scale, rgb);
                    }
                }
            }
        }
        cx += 4 * scale;
    }
}

static void draw_pose_sprite(uint32_t *buf, int x, int y, OfficePose pose, uint32_t body_rgb, uint32_t eye_rgb) {
    uint8_t mask[OFFICE_POSE_W * OFFICE_POSE_H];
    office_pose_fill_alpha(pose, mask);
    for (int py = 0; py < OFFICE_POSE_H; py++) {
        for (int px = 0; px < OFFICE_POSE_W; px++) {
            if (!mask[py * OFFICE_POSE_W + px]) continue;
            bool is_eye = (pose != OFFICE_POSE_BLINK) && (py >= 5 && py <= 6) &&
                          ((px >= 5 && px <= 6) || (px >= 9 && px <= 10));
            px_set(buf, x + px, y + py, is_eye ? eye_rgb : body_rgb);
        }
    }
}

uint32_t office_agent_rgb(const char *agent_id) {
    if (!agent_id) return 0x94A3B8;
    if (strcmp(agent_id, "claude") == 0) return 0xD97757;
    if (strcmp(agent_id, "codex") == 0) return 0x10B981;
    if (strcmp(agent_id, "antigravity") == 0) return 0x38BDF8;
    if (strcmp(agent_id, "cursor") == 0) return 0xA855F7;
    if (strcmp(agent_id, "gemini") == 0) return 0xF59E0B;
    if (strcmp(agent_id, "grok") == 0) return 0xF43F5E;
    if (strcmp(agent_id, "kimi") == 0) return 0x2DD4BF;
    return 0x94A3B8;
}

static uint32_t hash_u32(uint32_t x) {
    x ^= x >> 16;
    x *= 0x7FEB352Du;
    x ^= x >> 15;
    x *= 0x846CA68Bu;
    x ^= x >> 16;
    return x;
}

static void draw_pill(uint32_t *buf, int x, int y, const char *label, uint32_t bg, uint32_t fg) {
    int len = (int)strlen(label);
    int w = len * 4 + 5;
    px_rect(buf, x, y, w, 7, bg);
    px_rect(buf, x, y + 6, w, 1, 0x161922);
    draw_text(buf, x + 3, y + 1, label, 1, fg);
}

static void draw_window(uint32_t *buf, int wx, int wy, int ww, int wh, bool night, uint32_t t, int seed) {
    px_rect(buf, wx - 1, wy - 1, ww + 2, wh + 2, 0x3B4256);
    px_rect(buf, wx, wy, ww, wh, night ? 0x10172D : 0x9AD0F5);
    /* Distant city silhouette inside window */
    px_rect(buf, wx + 2, wy + wh - 7, 5, 7, night ? 0x1A2542 : 0x7BA4C8);
    px_rect(buf, wx + 9, wy + wh - 10, 6, 10, night ? 0x212E4F : 0x6F97BA);
    px_rect(buf, wx + 18, wy + wh - 6, 7, 6, night ? 0x18233E : 0x85ADD0);
    if (night) {
        px_set(buf, wx + 4, wy + 3, ((t + seed) % 5u) ? 0xE2E8F0 : 0x64748B);
        px_set(buf, wx + 15, wy + 4, 0xFEF08A);
        px_set(buf, wx + 11, wy + wh - 6, 0xFDE68A);
        px_set(buf, wx + 21, wy + wh - 3, 0xFDE68A);
    }
    /* Window muntins */
    px_rect(buf, wx + ww / 2, wy, 1, wh, 0x475569);
    px_rect(buf, wx, wy + wh / 2, ww, 1, 0x475569);
}

static void draw_plant(uint32_t *buf, int x, int y) {
    px_rect(buf, x + 2, y + 8, 6, 5, 0xA05A2C);
    px_rect(buf, x + 1, y + 7, 8, 2, 0xC27849);
    px_rect(buf, x + 1, y + 2, 8, 5, 0x1E6F3F);
    px_rect(buf, x + 3, y, 4, 3, 0x34A853);
    px_set(buf, x, y + 4, 0x34A853);
    px_set(buf, x + 9, y + 3, 0x228B4E);
}

static void draw_brick_band(uint32_t *buf, int x, int y, int w, int h, uint32_t a, uint32_t b, uint32_t mortar) {
    px_rect(buf, x, y, w, h, mortar);
    for (int ry = 0; ry < h; ry += 4) {
        int off = ((ry / 4) & 1) ? 4 : 0;
        for (int rx = -off; rx < w; rx += 8) {
            int bx = x + (rx < 0 ? 0 : rx);
            int bw = 7;
            if (rx < 0) bw = 7 + rx;
            if (bx + bw > x + w) bw = x + w - bx;
            if (bw > 0) {
                uint32_t col = (((rx + ry) / 7) & 1) ? a : b;
                px_rect(buf, bx, y + ry, bw, 3, col);
            }
        }
    }
}

bool office_raster_render(uint32_t *pixels, const OfficeSceneCounts *counts,
                          uint32_t tick, bool night, bool static_only) {
    if (!pixels || !counts) return false;
    uint32_t t = static_only ? 0u : tick;

    /* 1. Sky gradient */
    px_rect(pixels, 0, 0, OFFICE_RASTER_W, 24, night ? 0x070B19 : 0x5296D4);
    px_rect(pixels, 0, 24, OFFICE_RASTER_W, 28, night ? 0x0E152C : 0x7EB5E4);
    px_rect(pixels, 0, 52, OFFICE_RASTER_W, 88, night ? 0x161E38 : 0xAED0EE);
    px_rect(pixels, 0, 140, OFFICE_RASTER_W, 44, night ? 0x202740 : 0xD2E4F3);

    /* 2. Stars + crescent moon (or sun + clouds) */
    if (night) {
        for (uint32_t i = 0; i < 42; i++) {
            uint32_t sx = hash_u32(i * 19u + 7u) % OFFICE_RASTER_W;
            uint32_t sy = hash_u32(i * 37u + 13u) % 44u;
            bool bright = ((t / 2u + i) % 5u) != 0u;
            px_set(pixels, (int)sx, (int)sy, bright ? 0xE2E8F0 : 0x556580);
        }
        int mx = 76, my = 18;
        for (int dy = -7; dy <= 7; dy++) {
            for (int dx = -7; dx <= 7; dx++) {
                if (dx * dx + dy * dy <= 49 && (dx - 3) * (dx - 3) + (dy + 2) * (dy + 2) > 36) {
                    px_set(pixels, mx + dx, my + dy, 0xFEF3C7);
                }
            }
        }
    } else {
        int sx = 76, sy = 18;
        for (int dy = -7; dy <= 7; dy++) {
            for (int dx = -7; dx <= 7; dx++) {
                if (dx * dx + dy * dy <= 49) px_set(pixels, sx + dx, sy + dy, 0xFDE047);
            }
        }
        px_rect(pixels, 286, 14, 24, 6, 0xF8FAFC);
        px_rect(pixels, 290, 10, 14, 4, 0xF8FAFC);
        px_rect(pixels, 18, 26, 20, 5, 0xF8FAFC);
    }

    /* 3. Flanking skyline */
    const int towers[4][4] = { {2, 82, 16, 100}, {20, 98, 12, 84}, {328, 76, 15, 106}, {345, 96, 13, 86} };
    for (int i = 0; i < 4; i++) {
        px_rect(pixels, towers[i][0], towers[i][1], towers[i][2], towers[i][3], night ? 0x111930 : 0x7A9AB8);
        for (int wy = towers[i][1] + 5; wy < 176; wy += 6) {
            for (int wx = towers[i][0] + 3; wx < towers[i][0] + towers[i][2] - 3; wx += 4) {
                if (((wx + wy + i) % 3) != 0) px_rect(pixels, wx, wy, 2, 2, night ? 0xFDE68A : 0xDCE8F5);
            }
        }
    }

    /* 4. Main wide multi-floor cutaway building (x=34..326, w=292) */
    const int bx = 34, bw = 292;
    /* Rooftop deck: water tower, satellite dish, solar panel, antenna, glowing sign */
    px_rect(pixels, bx + 6, 22, 14, 10, 0x7F543D);
    px_rect(pixels, bx + 5, 19, 16, 3, 0x475569);
    px_rect(pixels, bx + 7, 32, 2, 5, 0x334155);
    px_rect(pixels, bx + 17, 32, 2, 5, 0x334155);
    /* Satellite dish */
    px_rect(pixels, bx + 28, 28, 9, 4, 0xCBD5E1);
    px_rect(pixels, bx + 31, 32, 3, 5, 0x64748B);
    /* Solar panel & antenna */
    px_rect(pixels, bx + 244, 29, 20, 4, 0x1E3A8A);
    px_rect(pixels, bx + 246, 30, 16, 2, 0x38BDF8);
    px_rect(pixels, bx + 252, 33, 3, 4, 0x475569);
    px_rect(pixels, bx + 276, 21, 2, 16, 0x94A3B8);
    px_rect(pixels, bx + 276, 19, 2, 2, ((t & 1u) == 0u) ? 0xEF4444 : 0x7F1D1D);
    /* Glowing THE OFFICE billboard */
    px_rect(pixels, bx + 74, 8, 144, 27, 0x1E222E);
    px_rect(pixels, bx + 76, 10, 140, 23, 0x2A2520);
    px_rect(pixels, bx + 76, 10, 140, 1, 0xD97757);
    px_rect(pixels, bx + 76, 32, 140, 1, 0xD97757);
    draw_text(pixels, bx + 106, 13, "THE OFFICE", 2, 0xFDE68A);
    char roof_sub[32];
    snprintf(roof_sub, sizeof(roof_sub), "%d DESKS  %d ASK  %d RUN", counts->total, counts->asking, counts->working);
    draw_text(pixels, bx + 98, 25, roof_sub, 1, 0xCBD5E1);

    /* Roof parapet & brick side piers */
    px_rect(pixels, bx - 4, 37, bw + 8, 4, 0x9C8D78);
    px_rect(pixels, bx - 3, 41, bw + 6, 3, 0x3A3F4B);
    px_rect(pixels, bx - 4, 44, 4, 140, 0x6E3B2E);
    px_rect(pixels, bx + bw, 44, 4, 140, 0x5B2F24);

    /* Status strip under roof (colored desk pips + live counts!) */
    px_rect(pixels, bx, 44, bw, 11, 0x1E212B);
    int pip_n = counts->agent_count > 8 ? 8 : counts->agent_count;
    for (int i = 0; i < pip_n; i++) {
        px_rect(pixels, bx + 6 + i * 5, 47, 3, 5, counts->agent_colors[i]);
    }
    char strip_txt[48];
    snprintf(strip_txt, sizeof(strip_txt), "RUN:%d  ASK:%d  IDLE:%d", counts->working, counts->asking, counts->idle);
    draw_text(pixels, bx + 54, 47, strip_txt, 1, 0xE2E8F0);
    draw_text(pixels, bx + 224, 47, "0 WEBKIT", 1, 0x78C27A);

    /* 5. 3F Engineering Floor (y=55..107) */
    const int f3 = 55;
    px_rect(pixels, bx, f3, bw, 52, 0x243331);
    px_rect(pixels, bx, f3, bw, 2, 0x3A4E4B);
    /* Recessed windows + hanging lamps across 3F (drawn before pills so lamps sit cleanly behind headers) */
    for (int wx = 14; wx < bw - 28; wx += 44) {
        draw_window(pixels, bx + wx, f3 + 15, 28, 16, night, t, wx);
        px_rect(pixels, bx + wx + 13, f3 + 9, 2, 2, 0x2B2F3A);
        px_rect(pixels, bx + wx + 10, f3 + 11, 8, 2, 0xD9903F);
        px_rect(pixels, bx + wx + 11, f3 + 13, 6, 1, 0xFEF08A);
    }
    /* Floor badge & room header pills */
    px_rect(pixels, bx - 10, f3 + 4, 10, 8, 0x262934);
    draw_text(pixels, bx - 9, f3 + 5, "3F", 1, 0xCBD5E1);
    draw_pill(pixels, bx + 4, f3 + 1, "LIVE FLOOR", 0xB8C780, 0x1B1F16);
    /* Room dividers */
    px_rect(pixels, bx + 188, f3 + 10, 2, 38, 0x4E463C);
    px_rect(pixels, bx + 240, f3 + 10, 2, 38, 0x4E463C);
    draw_pill(pixels, bx + 193, f3 + 1, "CODEX", 0xE5B85B, 0x1F180D);
    draw_pill(pixels, bx + 245, f3 + 1, "CREW", 0x7B9FE5, 0x111827);

    /* Desks & real 20x16 robot poses from OfficeCore.c (species + working/asking/error/break/idle) */
    int visible = counts->agent_count > 6 ? 6 : counts->agent_count;
    for (int i = 0; i < visible; i++) {
        int dx = bx + 10 + i * 46;
        int dy = f3 + 31;
        uint8_t st = counts->agent_states[i];
        uint8_t sp = counts->agent_species[i];
        uint32_t col = counts->agent_colors[i];
        int bob = (st == 1 && ((t + (uint32_t)i) & 1u)) ? -1 : 0;
        OfficePose pose = OFFICE_POSE_REST;
        if (st == 2) pose = (t & 1u) ? OFFICE_POSE_WAVE : OFFICE_POSE_RAISED;
        else if (st == 1 && ((t + (uint32_t)i) % 7u == 0u)) pose = OFFICE_POSE_BLINK;
        /* Desk monitor + mug */
        px_rect(pixels, dx + 22, dy + 4, 11, 8, 0x181C26);
        uint32_t scr = st == 2 ? 0xFBBF24
            : st == 3 ? 0xEF4444
            : st == 1 ? (((t + (uint32_t)i) & 1u) ? 0x78C27A : 0x38BDF8)
            : 0x2D3548;
        px_rect(pixels, dx + 23, dy + 5, 9, 6, scr);
        if (st == 1) px_rect(pixels, dx + 24, dy + 7, ((t + (uint32_t)i) & 1u) ? 6 : 4, 1, 0x0F172A);
        px_rect(pixels, dx + 34, dy + 9, 3, 3, 0xF8FAFC);
        if (st == 4) px_set(pixels, dx + 35, dy + 6 - (int)(t % 3u), 0xE2E8F0); /* break steam */
        draw_pose_sprite(pixels, dx, dy + bob, pose, col, 0x0F172A);
        /* Subtle per-species crest matching Clawd / Dex / Gem / Caret / Mooni / Rok */
        if (sp == 1) px_rect(pixels, dx + 3, dy + 1 + bob, 10, 2, 0xA7F3D0);
        else if (sp == 2) px_set(pixels, dx + 7, dy - 1 + bob, 0xFEF08A);
        else if (sp == 3) px_rect(pixels, dx + 4, dy + 2 + bob, 8, 1, 0xE9D5FF);
        else if (sp == 4) px_rect(pixels, dx + 5, dy + bob, 6, 1, 0x99F6E4);
        else if (sp == 5) { px_set(pixels, dx + 2, dy + 1 + bob, col); px_set(pixels, dx + 13, dy + 1 + bob, col); }
        else if (sp == 6) px_rect(pixels, dx + 4, dy + 1 + bob, 8, 1, 0xBAE6FD);
        /* Wooden desk */
        px_rect(pixels, dx - 3, f3 + 42, 41, 6, 0x8F6742);
        px_rect(pixels, dx - 3, f3 + 41, 41, 2, 0xC49566);
        if (st == 2) {
            px_rect(pixels, dx + 14, dy - 9 + bob, 9, 9, 0xF8FAFC);
            px_rect(pixels, dx + 15, dy - 8 + bob, 7, 7, 0xFEE2E2);
            draw_text(pixels, dx + 17, dy - 7 + bob, "?", 1, 0xDC2626);
        } else if (st == 3) {
            px_rect(pixels, dx + 14, dy - 9, 9, 9, 0xDC2626);
            draw_text(pixels, dx + 17, dy - 7, "!", 1, 0xFEF2F2);
        } else if (st == 0) {
            draw_text(pixels, dx + 16, dy - 4 - (int)(t % 2u), "Z", 1, 0x94A3B8);
        }
    }
    /* 3F slab */
    px_rect(pixels, bx, f3 + 48, bw, 4, 0x4E3F33);

    /* 6. 2F Cutaway: Studio Left + MEETING ROOM Center + KITCHEN Right (y=107..155) */
    const int f2 = 107;
    px_rect(pixels, bx, f2, bw, 48, 0x272D38);
    px_rect(pixels, bx - 10, f2 + 4, 10, 8, 0x262934);
    draw_text(pixels, bx - 9, f2 + 5, "2F", 1, 0xCBD5E1);
    /* Left room: quiet desk + whiteboard */
    draw_pill(pixels, bx + 4, f2 + 2, "STUDIO", 0xD4BF78, 0x1F1B12);
    px_rect(pixels, bx + 12, f2 + 16, 26, 14, 0xCBD5E1);
    px_rect(pixels, bx + 14, f2 + 19, 10, 2, 0x38BDF8);
    px_rect(pixels, bx + 14, f2 + 23, 16, 2, 0x78C27A);
    draw_window(pixels, bx + 52, f2 + 14, 26, 16, night, t, 9);
    draw_pose_sprite(pixels, bx + 50, f2 + 28, OFFICE_POSE_REST, office_agent_rgb("claude"), 0x0F172A);
    px_rect(pixels, bx + 44, f2 + 39, 38, 5, 0x8F6742);
    px_rect(pixels, bx + 44, f2 + 38, 38, 2, 0xC49566);

    /* Center divider + MEETING ROOM */
    px_rect(pixels, bx + 114, f2, 2, 44, 0x4E463C);
    draw_pill(pixels, bx + 120, f2 + 2, "MEETING", 0xA882C4, 0x191221);
    px_rect(pixels, bx + 124, f2 + 14, 34, 16, 0xECE5D5);
    draw_text(pixels, bx + 127, f2 + 16, "SYNC", 1, 0x475569);
    for (int bi = 0; bi < 6; bi++) {
        px_rect(pixels, bx + 127 + bi * 4, f2 + 23, 3, 3, bi < 4 ? 0x78C27A : 0xA882C4);
    }
    draw_window(pixels, bx + 168, f2 + 14, 26, 16, night, t, 17);
    draw_pose_sprite(pixels, bx + 162, f2 + 28, OFFICE_POSE_REST, office_agent_rgb("codex"), 0x0F172A);
    draw_pose_sprite(pixels, bx + 184, f2 + 28, (t & 1u) ? OFFICE_POSE_BLINK : OFFICE_POSE_REST, office_agent_rgb("antigravity"), 0x0F172A);
    px_rect(pixels, bx + 152, f2 + 39, 54, 5, 0x9B7249);
    px_rect(pixels, bx + 152, f2 + 38, 54, 2, 0xC79B6C);

    /* Right divider + KITCHEN */
    px_rect(pixels, bx + 212, f2, 2, 44, 0x4E463C);
    draw_pill(pixels, bx + 218, f2 + 2, "KITCHEN", 0x6BB5AE, 0x0E1F1E);
    /* Festive bunting */
    for (int px = 0; px < 64; px += 8) {
        uint32_t flag = ((px / 8) % 3 == 0) ? 0xF43F5E : ((px / 8) % 3 == 1) ? 0xFBBF24 : 0x38BDF8;
        px_rect(pixels, bx + 220 + px, f2 + 11, 5, 3, flag);
    }
    /* Water cooler & coffee machine */
    px_rect(pixels, bx + 220, f2 + 24, 6, 18, 0xCBD5E1);
    px_rect(pixels, bx + 221, f2 + 19, 4, 5, 0x38BDF8);
    px_rect(pixels, bx + 266, f2 + 28, 12, 14, 0x475569);
    px_rect(pixels, bx + 268, f2 + 31, 8, 6, 0x1E293B);
    /* Steam wisps */
    int sy = (int)(t % 3u);
    px_set(pixels, bx + 271, f2 + 26 - sy, 0xE2E8F0);
    px_rect(pixels, bx + 236, f2 + 39, 26, 5, 0x64748B);
    px_rect(pixels, bx + 241, f2 + 35, 3, 4, 0xD97757);
    px_rect(pixels, bx + 251, f2 + 35, 3, 4, 0xFDE68A);
    draw_plant(pixels, bx + 278, f2 + 31);
    px_rect(pixels, bx, f2 + 44, bw, 4, 0x4E3F33);

    /* 7. 1F Brick Lobby & Street Level (y=155..184) */
    const int f1 = 155;
    draw_brick_band(pixels, bx, f1, bw, 29, 0x6A4E42, 0x5A4035, 0x3E2E27);
    px_rect(pixels, bx - 10, f1 + 4, 10, 8, 0x262934);
    draw_text(pixels, bx - 9, f1 + 5, "1F", 1, 0xCBD5E1);
    /* Lobby windows */
    const int lwx[4] = { bx + 18, bx + 64, bx + 196, bx + 244 };
    for (int i = 0; i < 4; i++) {
        px_rect(pixels, lwx[i], f1 + 8, 28, 16, night ? 0xFDE68A : 0xBAE6FD);
        px_rect(pixels, lwx[i] + 13, f1 + 8, 2, 16, 0x475569);
        px_rect(pixels, lwx[i], f1 + 15, 28, 2, 0x475569);
    }
    /* Central THE OFFICE glass lobby entrance */
    px_rect(pixels, bx + 122, f1 + 2, 48, 7, 0x9F3E2E);
    draw_text(pixels, bx + 127, f1 + 3, "THE OFFICE", 1, 0xFEF3C7);
    px_rect(pixels, bx + 128, f1 + 10, 36, 19, 0x334155);
    px_rect(pixels, bx + 130, f1 + 12, 15, 17, night ? 0xFEF08A : 0xCBD5E1);
    px_rect(pixels, bx + 147, f1 + 12, 15, 17, night ? 0xFEF08A : 0xCBD5E1);
    /* Sidewalk, hydrant, tree, walker */
    px_rect(pixels, 0, 184, OFFICE_RASTER_W, 8, 0x64748B);
    px_rect(pixels, bx + 108, 178, 4, 6, 0xEF4444);
    draw_plant(pixels, bx + 6, 171);
    int wx = (int)((t * 5u) % (uint32_t)(OFFICE_RASTER_W + 24)) - 12;
    px_rect(pixels, wx, 177, 5, 7, 0xD97757);
    px_rect(pixels, wx + 1, 173, 3, 4, 0xFEF3C7);

    /* 8. Road & B1 Underground Commits Subway Train (y=192..240) */
    px_rect(pixels, 0, 192, OFFICE_RASTER_W, 10, 0x1E293B);
    for (int dx = 4; dx < OFFICE_RASTER_W; dx += 18) px_rect(pixels, dx, 196, 8, 2, 0xFBBF24);
    px_rect(pixels, 0, 202, OFFICE_RASTER_W, 38, 0x111827);
    px_rect(pixels, 0, 206, OFFICE_RASTER_W, 24, 0x0B101D);
    px_rect(pixels, bx - 10, 207, 10, 8, 0x262934);
    draw_text(pixels, bx - 9, 208, "B1", 1, 0xFBBF24);
    draw_pill(pixels, bx + 4, 207, "COMMITS", 0xF4CE65, 0x1D1609);
    px_rect(pixels, 0, 228, OFFICE_RASTER_W, 2, 0x64748B);
    int train_x = (int)((t * 14u) % (uint32_t)(OFFICE_RASTER_W + 120)) - 108;
    for (int car = 0; car < 3; car++) {
        int cx = train_x + car * 34;
        px_rect(pixels, cx, 213, 30, 13, 0xE2E8F0);
        px_rect(pixels, cx, 219, 30, 3, 0xF97316);
        px_rect(pixels, cx + 3, 215, 5, 3, 0xFEF08A);
        px_rect(pixels, cx + 12, 215, 5, 3, 0xFEF08A);
        px_rect(pixels, cx + 21, 215, 5, 3, 0xFEF08A);
    }

    return true;
}
