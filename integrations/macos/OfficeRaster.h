#ifndef OFFICE_RASTER_HEADER_H
#define OFFICE_RASTER_HEADER_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define OFFICE_RASTER_W 360
#define OFFICE_RASTER_H 240

typedef struct {
    int total;
    int asking;
    int working;
    int idle;
    /* Up to 10 visible desks summarized from /facts or /status */
    int agent_count;
    uint32_t agent_colors[10];
    uint8_t agent_states[10];  /* 0=idle/done, 1=working, 2=asking, 3=error, 4=break */
    uint8_t agent_species[10]; /* 0=clawd, 1=dex, 2=gem, 3=caret, 4=mooni, 5=rok, 6=antigravity */
    char agent_names[10][12];
} OfficeSceneCounts;

/* Renders the full 360x240 RGBA8 (little-endian 0xAABBGGRR) pixel-art Office frame.
 * Returns true if any pixel changed vs previous tick (zero upload when unchanged). */
bool office_raster_render(uint32_t *pixels, const OfficeSceneCounts *counts,
                          uint32_t tick, bool night, bool static_only);

/* Fixed per-agent RGB palette (0xRRGGBB). */
uint32_t office_agent_rgb(const char *agent_id);

#ifdef __cplusplus
}
#endif

#endif
