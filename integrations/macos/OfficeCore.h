#ifndef OFFICE_CORE_H
#define OFFICE_CORE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define OFFICE_MAX_SSE_LINE_BYTES (1024u * 1024u)
#define OFFICE_MAX_HTTP_HEADER_BYTES (16u * 1024u)
#define OFFICE_POSE_W 20
#define OFFICE_POSE_H 16

typedef enum {
    OFFICE_POSE_REST = 0,
    OFFICE_POSE_BLINK = 1,
    OFFICE_POSE_REACH = 2,
    OFFICE_POSE_RAISED = 3,
    OFFICE_POSE_WAVE = 4,
    OFFICE_POSE_COUNT = 5
} OfficePose;

typedef enum {
    OFFICE_STATE_CONNECTING = 0,
    OFFICE_STATE_OFFLINE = 1,
    OFFICE_STATE_LIVE = 2
} OfficeStateKind;

typedef struct {
    OfficeStateKind kind;
    int count;
} OfficeHeadcount;

typedef struct {
    uint16_t port;
    char token[33];
    char url[128];
} OfficeDashboardInfo;

/* Strict validator for ^http://127\.0\.0\.1:[0-9]{1,5}/\?token=[A-Za-z0-9_-]{32}$ with port 1..65535. */
bool office_parse_dashboard_url(const char *raw, size_t len, OfficeDashboardInfo *out);

/* Fixed lock-screen labels only. Never expose arbitrary strings. */
const char *office_fixed_agent_label(const char *agent);

/* Pose and motion rules matching MenuCharacter.swift. */
OfficePose office_headcount_pose(OfficeHeadcount state);
int office_headcount_motion(OfficeHeadcount next, bool has_prev, OfficeHeadcount prev,
                            bool menu_opened, bool reduced_motion, bool low_power,
                            OfficePose out_seq[7]);

/* Fills a 20x16 8-bit alpha mask (0x00 or 0xFF) for the given pose. */
void office_pose_fill_alpha(OfficePose pose, uint8_t out[OFFICE_POSE_W * OFFICE_POSE_H]);

/* Streaming HTTP/1.x SSE response parser (supports raw and Transfer-Encoding: chunked). */
typedef void (*OfficeSseLineFn)(const char *line, size_t len, void *ctx);

typedef struct {
    char *hdr_buf;
    size_t hdr_len;
    bool headers_done;
    bool chunked;
    bool failed;
    bool eof;

    /* Chunk decoder state */
    int chunk_state; /* 0=size line, 1=data, 2=data crlf, 3=trailer */
    size_t chunk_rem;
    char chunk_line[64];
    size_t chunk_line_len;

    /* SSE line buffer */
    char *line_buf;
    size_t line_len;
    size_t line_cap;
    bool drop_line;

    OfficeSseLineFn on_line;
    void *ctx;
} OfficeSseParser;

void office_sse_init(OfficeSseParser *p, OfficeSseLineFn on_line, void *ctx);
void office_sse_reset(OfficeSseParser *p);
void office_sse_free(OfficeSseParser *p);
/* Returns true if parsing continues normally, false on protocol error or EOF. */
bool office_sse_feed(OfficeSseParser *p, const uint8_t *data, size_t len);

typedef struct {
    int desks;
    int working;
    int waiting;
    int asking;
    int idle;
} OfficeStatusSummary;

/* Parse loopback /status JSON ("counts": { desks, working, waiting, asking, onBreak, done, stopped, errors }). */
bool office_parse_status_counts(const char *json, size_t len, OfficeStatusSummary *out);

typedef struct {
    char agent[16];
    uint8_t state; /* 0=idle/done, 1=working, 2=asking, 3=error, 4=break */
} OfficeDeskBrief;

/* Parse loopback /facts?view=live JSON into up to 10 live desks + summary counts. */
int office_parse_facts_desks(const char *json, size_t len, OfficeDeskBrief out[10],
                             int *out_total, int *out_working, int *out_asking, int *out_idle);

/* Loopback-only (127.0.0.1) TCP helpers. Never does DNS, TLS, cookies, or redirects. */
int office_loopback_connect(uint16_t port, bool nonblocking, int timeout_sec);
bool office_send_all(int fd, const uint8_t *data, size_t len);
bool office_post_conversation_http(uint16_t port, const char *token, const char *key_json, size_t key_json_len);
bool office_get_status_http(uint16_t port, const char *token, OfficeStatusSummary *out);
int office_get_facts_http(uint16_t port, const char *token, OfficeDeskBrief out[10],
                          int *out_total, int *out_working, int *out_asking, int *out_idle);
/* Loopback-only HTTP/1.1 GET returning heap-allocated UTF-8 body (caller frees). */
char *office_get_loopback_body_http(uint16_t port, const char *path_and_query, size_t max_bytes, size_t *out_len);

#ifdef __cplusplus
}
#endif

#endif
