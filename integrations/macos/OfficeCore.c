#include "OfficeCore.h"

#include <arpa/inet.h>
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

static bool is_token_char(unsigned char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
           (c >= '0' && c <= '9') || c == '_' || c == '-';
}

bool office_parse_dashboard_url(const char *raw, size_t len, OfficeDashboardInfo *out) {
    static const char prefix[] = "http://127.0.0.1:";
    static const char mid[] = "/?token=";
    if (!raw || !out) return false;
    while (len > 0 && (raw[0] == ' ' || raw[0] == '\t' || raw[0] == '\r' || raw[0] == '\n')) {
        raw++;
        len--;
    }
    while (len > 0 && (raw[len - 1] == ' ' || raw[len - 1] == '\t' || raw[len - 1] == '\r' || raw[len - 1] == '\n')) {
        len--;
    }
    size_t plen = sizeof(prefix) - 1;
    size_t mlen = sizeof(mid) - 1;
    if (len < plen + 1 + mlen + 32 || len >= sizeof(out->url)) return false;
    if (memcmp(raw, prefix, plen) != 0) return false;

    size_t i = plen;
    uint32_t port = 0;
    size_t digits = 0;
    while (i < len && raw[i] >= '0' && raw[i] <= '9') {
        port = port * 10u + (uint32_t)(raw[i] - '0');
        digits++;
        i++;
        if (digits > 5) return false;
    }
    if (digits == 0 || port < 1u || port > 65535u) return false;
    if (len - i != mlen + 32) return false;
    if (memcmp(raw + i, mid, mlen) != 0) return false;
    i += mlen;
    for (size_t k = 0; k < 32; k++) {
        if (!is_token_char((unsigned char)raw[i + k])) return false;
    }
    out->port = (uint16_t)port;
    memcpy(out->token, raw + i, 32);
    out->token[32] = '\0';
    memcpy(out->url, raw, len);
    out->url[len] = '\0';
    return true;
}

const char *office_fixed_agent_label(const char *agent) {
    if (!agent) return "An agent";
    if (strcmp(agent, "codex") == 0) return "Codex";
    if (strcmp(agent, "antigravity") == 0) return "Antigravity";
    if (strcmp(agent, "claude") == 0) return "Claude";
    if (strcmp(agent, "cursor") == 0) return "Cursor";
    if (strcmp(agent, "gemini") == 0) return "Gemini";
    if (strcmp(agent, "grok") == 0) return "Grok";
    if (strcmp(agent, "kimi") == 0) return "Kimi";
    return "An agent";
}

OfficePose office_headcount_pose(OfficeHeadcount state) {
    if (state.kind != OFFICE_STATE_LIVE) return OFFICE_POSE_BLINK;
    return state.count == 0 ? OFFICE_POSE_REST : OFFICE_POSE_RAISED;
}

int office_headcount_motion(OfficeHeadcount next, bool has_prev, OfficeHeadcount prev,
                            bool menu_opened, bool reduced_motion, bool low_power,
                            OfficePose out_seq[7]) {
    if (next.kind != OFFICE_STATE_LIVE || reduced_motion || low_power) return 0;
    bool same = has_prev && prev.kind == next.kind && prev.count == next.count;
    if (!menu_opened) {
        if (same) return 0;
        if (next.count == 0) {
            if (has_prev && office_headcount_pose(prev) == OFFICE_POSE_RAISED) {
                out_seq[0] = OFFICE_POSE_REACH;
                out_seq[1] = OFFICE_POSE_BLINK;
                return 2;
            }
            return 0;
        }
    }
    static const OfficePose wave[7] = {
        OFFICE_POSE_REACH, OFFICE_POSE_RAISED, OFFICE_POSE_WAVE,
        OFFICE_POSE_RAISED, OFFICE_POSE_WAVE, OFFICE_POSE_RAISED, OFFICE_POSE_REACH
    };
    memcpy(out_seq, wave, sizeof(wave));
    return 7;
}

static void fill_rect(uint8_t out[OFFICE_POSE_W * OFFICE_POSE_H], int x, int y, int w, int h) {
    for (int row = y; row < y + h; row++) {
        if (row < 0 || row >= OFFICE_POSE_H) continue;
        for (int col = x; col < x + w; col++) {
            if (col < 0 || col >= OFFICE_POSE_W) continue;
            out[row * OFFICE_POSE_W + col] = 0xFF;
        }
    }
}

void office_pose_fill_alpha(OfficePose pose, uint8_t out[OFFICE_POSE_W * OFFICE_POSE_H]) {
    memset(out, 0, OFFICE_POSE_W * OFFICE_POSE_H);
    fill_rect(out, 7, 0, 3, 2);
    fill_rect(out, 8, 2, 1, 1);
    fill_rect(out, 3, 3, 10, 1);
    fill_rect(out, 2, 4, 12, 1);
    if (pose == OFFICE_POSE_BLINK) fill_rect(out, 2, 5, 12, 1);
    fill_rect(out, 2, 5, 3, 2);
    fill_rect(out, 7, 5, 2, 2);
    fill_rect(out, 11, 5, 3, 2);
    fill_rect(out, 2, 7, 12, 1);
    fill_rect(out, 3, 8, 10, 1);
    fill_rect(out, 6, 9, 4, 1);
    fill_rect(out, 4, 10, 8, 4);
    fill_rect(out, 1, 10, 3, 2);
    fill_rect(out, 1, 12, 2, 2);
    fill_rect(out, 4, 14, 3, 1);
    fill_rect(out, 9, 14, 3, 1);
    fill_rect(out, 3, 15, 4, 1);
    fill_rect(out, 9, 15, 4, 1);
    switch (pose) {
    case OFFICE_POSE_REST:
    case OFFICE_POSE_BLINK:
        fill_rect(out, 12, 10, 3, 2);
        fill_rect(out, 13, 12, 2, 2);
        break;
    case OFFICE_POSE_REACH:
        fill_rect(out, 12, 10, 5, 2);
        fill_rect(out, 16, 9, 2, 2);
        fill_rect(out, 17, 7, 3, 3);
        break;
    case OFFICE_POSE_RAISED:
        fill_rect(out, 12, 10, 6, 2);
        fill_rect(out, 16, 7, 2, 3);
        fill_rect(out, 15, 4, 4, 3);
        break;
    case OFFICE_POSE_WAVE:
        fill_rect(out, 12, 10, 6, 2);
        fill_rect(out, 16, 7, 2, 3);
        fill_rect(out, 17, 6, 2, 2);
        fill_rect(out, 17, 3, 3, 3);
        break;
    default:
        break;
    }
}

void office_sse_init(OfficeSseParser *p, OfficeSseLineFn on_line, void *ctx) {
    memset(p, 0, sizeof(*p));
    p->on_line = on_line;
    p->ctx = ctx;
}

void office_sse_reset(OfficeSseParser *p) {
    p->hdr_len = 0;
    p->headers_done = false;
    p->chunked = false;
    p->failed = false;
    p->eof = false;
    p->chunk_state = 0;
    p->chunk_rem = 0;
    p->chunk_line_len = 0;
    p->line_len = 0;
    p->drop_line = false;
}

void office_sse_free(OfficeSseParser *p) {
    free(p->hdr_buf);
    free(p->line_buf);
    p->hdr_buf = NULL;
    p->line_buf = NULL;
    p->line_cap = 0;
}

static bool ascii_starts_with_ci(const char *s, size_t slen, const char *prefix) {
    size_t plen = strlen(prefix);
    if (slen < plen) return false;
    return strncasecmp(s, prefix, plen) == 0;
}

static bool ascii_contains_ci(const char *s, size_t slen, const char *needle) {
    size_t nlen = strlen(needle);
    if (nlen == 0 || slen < nlen) return false;
    for (size_t i = 0; i + nlen <= slen; i++) {
        if (strncasecmp(s + i, needle, nlen) == 0) return true;
    }
    return false;
}

static bool parse_http_headers(OfficeSseParser *p) {
    const char *buf = p->hdr_buf;
    size_t len = p->hdr_len;
    const char *eol = memchr(buf, '\n', len);
    if (!eol) return false;
    size_t status_len = (size_t)(eol - buf);
    if (status_len > 0 && buf[status_len - 1] == '\r') status_len--;
    /* Require HTTP/1.x 200 */
    if (status_len < 12 || memcmp(buf, "HTTP/1.", 7) != 0 ||
        (buf[7] != '0' && buf[7] != '1') || buf[8] != ' ' ||
        memcmp(buf + 9, "200", 3) != 0 ||
        (status_len > 12 && buf[12] != ' ')) {
        return false;
    }
    bool is_sse = false;
    bool is_chunked = false;
    size_t pos = (size_t)(eol - buf) + 1;
    while (pos < len) {
        const char *next = memchr(buf + pos, '\n', len - pos);
        size_t l = next ? (size_t)(next - (buf + pos)) : (len - pos);
        const char *line = buf + pos;
        size_t tlen = l;
        if (tlen > 0 && line[tlen - 1] == '\r') tlen--;
        if (tlen == 0) break;
        if (ascii_starts_with_ci(line, tlen, "content-type:")) {
            const char *v = line + 13;
            size_t vlen = tlen - 13;
            while (vlen > 0 && (*v == ' ' || *v == '\t')) { v++; vlen--; }
            if (ascii_starts_with_ci(v, vlen, "text/event-stream")) {
                if (vlen == 17 || v[17] == ';' || v[17] == ' ' || v[17] == '\t') is_sse = true;
            }
        } else if (ascii_starts_with_ci(line, tlen, "transfer-encoding:")) {
            if (ascii_contains_ci(line + 18, tlen - 18, "chunked")) is_chunked = true;
        }
        if (!next) break;
        pos = (size_t)(next - buf) + 1;
    }
    p->chunked = is_chunked;
    return is_sse;
}

static bool sse_emit_bytes(OfficeSseParser *p, const uint8_t *data, size_t len) {
    for (size_t i = 0; i < len; i++) {
        uint8_t b = data[i];
        if (b == '\n') {
            if (!p->drop_line) {
                size_t emit_len = p->line_len;
                if (emit_len > 0 && p->line_buf && p->line_buf[emit_len - 1] == '\r') emit_len--;
                if (emit_len > 0 && p->line_buf) {
                    p->line_buf[emit_len] = '\0';
                    if (p->on_line) p->on_line(p->line_buf, emit_len, p->ctx);
                }
            }
            p->line_len = 0;
            p->drop_line = false;
            continue;
        }
        if (p->drop_line) continue;
        if (p->line_len >= OFFICE_MAX_SSE_LINE_BYTES) {
            p->line_len = 0;
            p->drop_line = true;
            continue;
        }
        if (p->line_len + 2 > p->line_cap) {
            size_t next_cap = p->line_cap ? p->line_cap * 2 : 1024;
            if (next_cap > OFFICE_MAX_SSE_LINE_BYTES + 1) next_cap = OFFICE_MAX_SSE_LINE_BYTES + 1;
            if (next_cap < p->line_len + 2) next_cap = p->line_len + 2;
            char *grown = (char *)realloc(p->line_buf, next_cap);
            if (!grown) { p->failed = true; return false; }
            p->line_buf = grown;
            p->line_cap = next_cap;
        }
        p->line_buf[p->line_len++] = (char)b;
    }
    return true;
}

static bool sse_feed_chunked(OfficeSseParser *p, const uint8_t *data, size_t len) {
    size_t i = 0;
    while (i < len) {
        if (p->chunk_state == 0) {
            char c = (char)data[i++];
            if (c == '\n') {
                size_t cl = p->chunk_line_len;
                if (cl > 0 && p->chunk_line[cl - 1] == '\r') cl--;
                p->chunk_line[cl] = '\0';
                if (cl == 0 || !isxdigit((unsigned char)p->chunk_line[0])) {
                    p->failed = true;
                    return false;
                }
                errno = 0;
                char *endp = NULL;
                unsigned long long sz = strtoull(p->chunk_line, &endp, 16);
                if (errno == ERANGE || sz > (1ULL << 26) || endp == p->chunk_line ||
                    (*endp != '\0' && *endp != ';' && *endp != ' ' && *endp != '\t')) {
                    p->failed = true;
                    return false;
                }
                p->chunk_line_len = 0;
                p->chunk_rem = (size_t)sz;
                p->chunk_state = sz == 0 ? 3 : 1;
            } else if (p->chunk_line_len + 1 < sizeof(p->chunk_line)) {
                p->chunk_line[p->chunk_line_len++] = c;
            } else {
                p->failed = true;
                return false;
            }
        } else if (p->chunk_state == 1) {
            size_t avail = len - i;
            size_t take = avail < p->chunk_rem ? avail : p->chunk_rem;
            if (!sse_emit_bytes(p, data + i, take)) return false;
            i += take;
            p->chunk_rem -= take;
            if (p->chunk_rem == 0) p->chunk_state = 2;
        } else if (p->chunk_state == 2) {
            char c = (char)data[i++];
            if (c == '\n') p->chunk_state = 0;
            else if (c != '\r') { p->failed = true; return false; }
        } else {
            char c = (char)data[i++];
            if (c == '\n') {
                if (p->chunk_line_len == 0 || (p->chunk_line_len == 1 && p->chunk_line[0] == '\r')) {
                    p->eof = true;
                    return false;
                }
                p->chunk_line_len = 0;
            } else if (p->chunk_line_len < 1) {
                p->chunk_line[p->chunk_line_len++] = c;
            } else {
                p->chunk_line[0] = 'x';
            }
        }
    }
    return true;
}

bool office_sse_feed(OfficeSseParser *p, const uint8_t *data, size_t len) {
    if (p->failed || p->eof) return false;
    if (!p->headers_done) {
        if (!p->hdr_buf) {
            p->hdr_buf = (char *)malloc(OFFICE_MAX_HTTP_HEADER_BYTES + 1);
            if (!p->hdr_buf) { p->failed = true; return false; }
        }
        size_t i = 0;
        while (i < len && !p->headers_done) {
            if (p->hdr_len >= OFFICE_MAX_HTTP_HEADER_BYTES) {
                p->failed = true;
                return false;
            }
            p->hdr_buf[p->hdr_len++] = (char)data[i++];
            size_t hl = p->hdr_len;
            if (hl >= 4 && memcmp(p->hdr_buf + hl - 4, "\r\n\r\n", 4) == 0) {
                p->headers_done = true;
            } else if (hl >= 2 && memcmp(p->hdr_buf + hl - 2, "\n\n", 2) == 0) {
                p->headers_done = true;
            }
        }
        if (!p->headers_done) return true;
        p->hdr_buf[p->hdr_len] = '\0';
        bool ok = parse_http_headers(p);
        free(p->hdr_buf);
        p->hdr_buf = NULL;
        p->hdr_len = 0;
        if (!ok) {
            p->failed = true;
            return false;
        }
        data += i;
        len -= i;
        if (len == 0) return true;
    }
    return p->chunked ? sse_feed_chunked(p, data, len) : sse_emit_bytes(p, data, len);
}

int office_loopback_connect(uint16_t port, bool nonblocking, int timeout_sec) {
    if (port == 0) return -1;
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    int one = 1;
    (void)fcntl(fd, F_SETFD, FD_CLOEXEC);
    (void)setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
    if (timeout_sec > 0) {
        struct timeval tv = { .tv_sec = timeout_sec, .tv_usec = 0 };
        (void)setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
        (void)setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
    }
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return -1;
    }
    if (nonblocking) {
        int flags = fcntl(fd, F_GETFL, 0);
        if (flags < 0 || fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0) {
            close(fd);
            return -1;
        }
    }
    return fd;
}

bool office_send_all(int fd, const uint8_t *data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = send(fd, data + sent, len - sent, 0);
        if (n < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (n == 0) return false;
        sent += (size_t)n;
    }
    return true;
}

bool office_post_conversation_http(uint16_t port, const char *token, const char *key_json, size_t key_json_len) {
    if (!token || strlen(token) != 32 || !key_json || key_json_len == 0 || key_json_len > 256) return false;
    int fd = office_loopback_connect(port, false, 8);
    if (fd < 0) return false;
    char req[768];
    int n = snprintf(req, sizeof(req),
        "POST /conversation?token=%s HTTP/1.1\r\n"
        "Host: 127.0.0.1:%u\r\n"
        "Origin: http://127.0.0.1:%u\r\n"
        "Content-Type: application/json\r\n"
        "Content-Length: %zu\r\n"
        "Connection: close\r\n\r\n",
        token, (unsigned)port, (unsigned)port, key_json_len);
    bool ok = false;
    if (n > 0 && (size_t)n + key_json_len < sizeof(req)) {
        memcpy(req + n, key_json, key_json_len);
        size_t total_len = (size_t)n + key_json_len;
        if (office_send_all(fd, (const uint8_t *)req, total_len)) {
        char resp[128];
        ssize_t r = 0;
        while (r < 12) {
            ssize_t got = recv(fd, resp + r, sizeof(resp) - 1 - (size_t)r, 0);
            if (got < 0 && errno == EINTR) continue;
            if (got <= 0) break;
            r += got;
        }
        if (r >= 12) {
            resp[r] = '\0';
            ok = memcmp(resp, "HTTP/1.", 7) == 0 &&
                 (resp[7] == '0' || resp[7] == '1') &&
                 memcmp(resp + 8, " 204", 4) == 0 &&
                 (r == 12 || resp[12] == ' ' || resp[12] == '\r' || resp[12] == '\n');
        }
        }
    }
    close(fd);
    return ok;
}

static bool parse_json_int_in_range(const char *src, const char *end, const char *key, int *out) {
    char needle[40];
    int nlen = snprintf(needle, sizeof(needle), "\"%s\"", key);
    if (nlen <= 0 || (size_t)nlen >= sizeof(needle)) return false;
    const char *p = src;
    while (p < end) {
        if (*p == '"') {
            const char *start = p++;
            while (p < end) {
                if (*p == '\\' && p + 1 < end) p += 2;
                else if (*p == '"') { p++; break; }
                else p++;
            }
            if ((size_t)(p - start) == (size_t)nlen && memcmp(start, needle, (size_t)nlen) == 0) {
                while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
                if (p < end && *p == ':') {
                    p++;
                    while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
                    if (p < end && isdigit((unsigned char)*p)) {
                        long val = 0;
                        while (p < end && isdigit((unsigned char)*p)) {
                            if (val < 100000) val = val * 10 + (*p - '0');
                            p++;
                        }
                        *out = (int)val;
                        return true;
                    }
                    return false;
                }
            }
        } else {
            p++;
        }
    }
    return false;
}

bool office_parse_status_counts(const char *json, size_t len, OfficeStatusSummary *out) {
    if (!json || !out || len == 0) return false;
    memset(out, 0, sizeof(*out));
    const char *end = json + len;
    const char *counts = NULL;
    const char *p = json;
    while (p + 8 <= end) {
        if (memcmp(p, "\"counts\"", 8) == 0) {
            const char *q = p + 8;
            while (q < end && (*q == ' ' || *q == '\t' || *q == '\r' || *q == '\n')) q++;
            if (q < end && *q == ':') {
                q++;
                while (q < end && (*q == ' ' || *q == '\t' || *q == '\r' || *q == '\n')) q++;
                if (q < end && *q == '{') { counts = q; break; }
            }
        }
        p++;
    }
    if (!counts) return false;
    const char *obj_end = memchr(counts, '}', (size_t)(end - counts));
    if (!obj_end) obj_end = end;
    int desks = 0, working = 0, waiting = 0, asking = 0;
    if (!parse_json_int_in_range(counts, obj_end, "desks", &desks)) return false;
    (void)parse_json_int_in_range(counts, obj_end, "working", &working);
    (void)parse_json_int_in_range(counts, obj_end, "waiting", &waiting);
    (void)parse_json_int_in_range(counts, obj_end, "asking", &asking);
    int idle = desks - working - asking;
    if (idle < 0) idle = 0;
    out->desks = desks;
    out->working = working;
    out->waiting = waiting;
    out->asking = asking;
    out->idle = idle;
    return true;
}

static size_t dechunk_http_body(const char *src, size_t len, char *dst, size_t dst_cap) {
    if (!src || !dst || dst_cap == 0) return 0;
    size_t i = 0, out = 0;
    while (i < len) {
        while (i < len && (src[i] == '\r' || src[i] == '\n')) i++;
        size_t sz = 0;
        bool got = false;
        bool overflow = false;
        while (i < len && isxdigit((unsigned char)src[i])) {
            unsigned d = (unsigned)(isdigit((unsigned char)src[i]) ? src[i] - '0' : tolower((unsigned char)src[i]) - 'a' + 10);
            if (sz > ((1u << 26) >> 4)) {
                overflow = true;
            } else {
                sz = (sz << 4) | d;
            }
            got = true;
            i++;
        }
        while (i < len && src[i] != '\n') i++;
        if (i < len && src[i] == '\n') i++;
        if (overflow || !got || sz == 0) break;
        size_t avail = i < len ? len - i : 0;
        if (sz > avail) break;
        size_t copy = sz < dst_cap - 1 - out ? sz : dst_cap - 1 - out;
        if (copy > 0) memcpy(dst + out, src + i, copy);
        out += copy;
        i += sz;
    }
    dst[out] = '\0';
    return out;
}

bool office_get_status_http(uint16_t port, const char *token, OfficeStatusSummary *out) {
    if (!token || strlen(token) != 32 || !out) return false;
    int fd = office_loopback_connect(port, false, 2);
    if (fd < 0) return false;
    char req[256];
    int n = snprintf(req, sizeof(req),
        "GET /status?token=%s HTTP/1.1\r\n"
        "Host: 127.0.0.1:%u\r\n"
        "Accept: application/json\r\n"
        "Connection: close\r\n\r\n",
        token, (unsigned)port);
    if (n <= 0 || (size_t)n >= sizeof(req) || !office_send_all(fd, (const uint8_t *)req, (size_t)n)) {
        close(fd);
        return false;
    }
    size_t cap = 65536;
    char *raw = (char *)malloc(cap);
    if (!raw) { close(fd); return false; }
    size_t total = 0;
    while (total + 1 < cap) {
        ssize_t r = recv(fd, raw + total, cap - 1 - total, 0);
        if (r < 0 && errno == EINTR) continue;
        if (r <= 0) break;
        total += (size_t)r;
    }
    close(fd);
    raw[total] = '\0';
    bool ok = false;
    if (total >= 12 && memcmp(raw, "HTTP/1.", 7) == 0 && memcmp(raw + 8, " 200", 4) == 0) {
        const char *sep = strstr(raw, "\r\n\r\n");
        size_t sep_len = 4;
        if (!sep) { sep = strstr(raw, "\n\n"); sep_len = 2; }
        if (sep) {
            size_t hdr_len = (size_t)(sep - raw);
            bool chunked = ascii_contains_ci(raw, hdr_len, "transfer-encoding:") &&
                           ascii_contains_ci(raw, hdr_len, "chunked");
            const char *body = sep + sep_len;
            size_t body_len = total - (size_t)(body - raw);
            if (chunked) {
                char *clean = (char *)malloc(body_len + 1);
                if (clean) {
                    size_t clen = dechunk_http_body(body, body_len, clean, body_len + 1);
                    ok = office_parse_status_counts(clean, clen, out);
                    free(clean);
                }
            } else {
                ok = office_parse_status_counts(body, body_len, out);
            }
        }
    }
    free(raw);
    return ok;
}

static bool parse_json_str_in_range(const char *src, const char *end, const char *key, char *dst, size_t dst_cap) {
    char needle[40];
    int nlen = snprintf(needle, sizeof(needle), "\"%s\"", key);
    if (nlen <= 0 || (size_t)nlen >= sizeof(needle) || dst_cap == 0) return false;
    const char *p = src;
    while (p < end) {
        if (*p == '"') {
            const char *start = p++;
            while (p < end) {
                if (*p == '\\' && p + 1 < end) p += 2;
                else if (*p == '"') { p++; break; }
                else p++;
            }
            if ((size_t)(p - start) == (size_t)nlen && memcmp(start, needle, (size_t)nlen) == 0) {
                while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
                if (p < end && *p == ':') {
                    p++;
                    while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
                    if (p < end && *p == '"') {
                        p++;
                        size_t o = 0;
                        while (p < end && *p != '"') {
                            if (*p == '\\' && p + 1 < end) { p++; }
                            if (o + 1 < dst_cap) dst[o++] = *p;
                            p++;
                        }
                        dst[o] = '\0';
                        return true;
                    }
                    return false;
                }
            }
        } else {
            p++;
        }
    }
    return false;
}

int office_parse_facts_desks(const char *json, size_t len, OfficeDeskBrief out[10],
                             int *out_total, int *out_working, int *out_asking, int *out_idle) {
    if (!json || len == 0 || !out) return 0;
    const char *end = json + len;
    const char *live = NULL;
    for (const char *p = json; p + 6 <= end; p++) {
        if (memcmp(p, "\"live\"", 6) == 0) {
            const char *q = p + 6;
            while (q < end && (*q == ' ' || *q == '\t' || *q == '\r' || *q == '\n')) q++;
            if (q < end && *q == ':') { live = q + 1; break; }
        }
    }
    if (!live) return 0;

    int total = 0, working = 0, asking = 0, idle = 0;
    for (const char *p = live; p + 8 <= end; p++) {
        if (memcmp(p, "\"counts\"", 8) == 0) {
            const char *cobj = memchr(p + 8, '{', (size_t)(end - (p + 8)));
            const char *cend = cobj ? memchr(cobj, '}', (size_t)(end - cobj)) : NULL;
            if (cobj && cend) {
                (void)parse_json_int_in_range(cobj, cend, "desks", &total);
                (void)parse_json_int_in_range(cobj, cend, "busy", &working);
                (void)parse_json_int_in_range(cobj, cend, "waiting", &asking);
                (void)parse_json_int_in_range(cobj, cend, "idle", &idle);
            }
            break;
        }
    }

    const char *arr = NULL;
    for (const char *p = live; p + 7 <= end; p++) {
        if (memcmp(p, "\"desks\"", 7) == 0) {
            arr = memchr(p + 7, '[', (size_t)(end - (p + 7)));
            break;
        }
    }
    if (!arr) return 0;

    int n = 0;
    int depth = 0;
    bool in_str = false;
    const char *obj_start = NULL;
    for (const char *p = arr + 1; p < end && n < 10; p++) {
        if (in_str) {
            if (*p == '\\' && p + 1 < end) p++;
            else if (*p == '"') in_str = false;
            continue;
        }
        if (*p == '"') { in_str = true; continue; }
        if (*p == '{') {
            if (depth == 0) obj_start = p;
            depth++;
        } else if (*p == '}') {
            depth--;
            if (depth == 0 && obj_start) {
                memset(&out[n], 0, sizeof(out[n]));
                char agent[16] = "claude";
                char state_s[24] = "idle";
                char idle_s[16] = "";
                (void)parse_json_str_in_range(obj_start, p + 1, "agent", agent, sizeof(agent));
                (void)parse_json_str_in_range(obj_start, p + 1, "state", state_s, sizeof(state_s));
                (void)parse_json_str_in_range(obj_start, p + 1, "idle_reason", idle_s, sizeof(idle_s));
                strncpy(out[n].agent, agent, sizeof(out[n].agent) - 1);
                if (strcmp(state_s, "asking") == 0) out[n].state = 2;
                else if (strcmp(state_s, "working") == 0 || strcmp(state_s, "thinking") == 0) out[n].state = 1;
                else if (strcmp(idle_s, "error") == 0) out[n].state = 3;
                else if (strcmp(idle_s, "break") == 0) out[n].state = 4;
                else out[n].state = 0;
                n++;
                obj_start = NULL;
            }
        } else if (*p == ']' && depth == 0) {
            break;
        }
    }
    if (out_total) *out_total = total > 0 ? total : n;
    if (out_working) *out_working = working;
    if (out_asking) *out_asking = asking;
    if (out_idle) *out_idle = idle;
    return n;
}

int office_get_facts_http(uint16_t port, const char *token, OfficeDeskBrief out[10],
                          int *out_total, int *out_working, int *out_asking, int *out_idle) {
    if (!token || strlen(token) != 32 || !out) return -1;
    int fd = office_loopback_connect(port, false, 2);
    if (fd < 0) return -1;
    char req[288];
    int n = snprintf(req, sizeof(req),
        "GET /facts?view=live&token=%s HTTP/1.1\r\n"
        "Host: 127.0.0.1:%u\r\n"
        "Accept: application/json\r\n"
        "Accept-Encoding: identity\r\n"
        "Connection: close\r\n\r\n",
        token, (unsigned)port);
    if (n <= 0 || (size_t)n >= sizeof(req) || !office_send_all(fd, (const uint8_t *)req, (size_t)n)) {
        close(fd);
        return -1;
    }
    size_t max_bytes = 4u * 1024u * 1024u;
    size_t cap = 262144;
    char *raw = (char *)malloc(cap + 1);
    if (!raw) { close(fd); return -1; }
    size_t total = 0;
    for (;;) {
        if (total >= cap) {
            if (cap >= max_bytes) break;
            size_t next = cap * 2;
            if (next > max_bytes) next = max_bytes;
            char *grown = (char *)realloc(raw, next + 1);
            if (!grown) break;
            raw = grown;
            cap = next;
        }
        ssize_t r = recv(fd, raw + total, cap - total, 0);
        if (r < 0 && errno == EINTR) continue;
        if (r <= 0) break;
        total += (size_t)r;
    }
    close(fd);
    raw[total] = '\0';
    int count = -1;
    if (total >= 12 && memcmp(raw, "HTTP/1.", 7) == 0 && memcmp(raw + 8, " 200", 4) == 0) {
        const char *sep = strstr(raw, "\r\n\r\n");
        size_t sep_len = 4;
        if (!sep) { sep = strstr(raw, "\n\n"); sep_len = 2; }
        if (sep) {
            size_t hdr_len = (size_t)(sep - raw);
            bool chunked = ascii_contains_ci(raw, hdr_len, "transfer-encoding:") &&
                           ascii_contains_ci(raw, hdr_len, "chunked");
            const char *body = sep + sep_len;
            size_t body_len = total - (size_t)(body - raw);
            if (chunked) {
                char *clean = (char *)malloc(body_len + 1);
                if (clean) {
                    size_t clen = dechunk_http_body(body, body_len, clean, body_len + 1);
                    count = office_parse_facts_desks(clean, clen, out, out_total, out_working, out_asking, out_idle);
                    free(clean);
                }
            } else {
                count = office_parse_facts_desks(body, body_len, out, out_total, out_working, out_asking, out_idle);
            }
        }
    }
    free(raw);
    return count;
}

char *office_get_loopback_body_http(uint16_t port, const char *path_and_query, size_t max_bytes, size_t *out_len) {
    if (!path_and_query || path_and_query[0] != '/' || max_bytes == 0) return NULL;
    for (const char *q = path_and_query; *q; q++) {
        unsigned char uc = (unsigned char)*q;
        if (uc <= 0x20 || uc >= 0x7f) return NULL;
    }
    if (out_len) *out_len = 0;
    int fd = office_loopback_connect(port, false, 4);
    if (fd < 0) return NULL;
    char req[1024];
    int n = snprintf(req, sizeof(req),
        "GET %s HTTP/1.1\r\n"
        "Host: 127.0.0.1:%u\r\n"
        "Accept: application/json\r\n"
        "Accept-Encoding: identity\r\n"
        "Connection: close\r\n\r\n",
        path_and_query, (unsigned)port);
    if (n <= 0 || (size_t)n >= sizeof(req) || !office_send_all(fd, (const uint8_t *)req, (size_t)n)) {
        close(fd);
        return NULL;
    }
    size_t cap = 65536;
    if (cap > max_bytes) cap = max_bytes;
    char *raw = (char *)malloc(cap + 1);
    if (!raw) { close(fd); return NULL; }
    size_t total = 0;
    for (;;) {
        if (total >= cap) {
            if (cap >= max_bytes) break;
            size_t next = cap * 2;
            if (next > max_bytes) next = max_bytes;
            char *grown = (char *)realloc(raw, next + 1);
            if (!grown) break;
            raw = grown;
            cap = next;
        }
        ssize_t r = recv(fd, raw + total, cap - total, 0);
        if (r < 0 && errno == EINTR) continue;
        if (r <= 0) break;
        total += (size_t)r;
    }
    close(fd);
    raw[total] = '\0';
    char *result = NULL;
    if (total >= 12 && memcmp(raw, "HTTP/1.", 7) == 0 && memcmp(raw + 8, " 200", 4) == 0) {
        const char *sep = strstr(raw, "\r\n\r\n");
        size_t sep_len = 4;
        if (!sep) { sep = strstr(raw, "\n\n"); sep_len = 2; }
        if (sep) {
            size_t hdr_len = (size_t)(sep - raw);
            bool chunked = ascii_contains_ci(raw, hdr_len, "transfer-encoding:") &&
                           ascii_contains_ci(raw, hdr_len, "chunked");
            const char *body = sep + sep_len;
            size_t body_len = total - (size_t)(body - raw);
            result = (char *)malloc(body_len + 1);
            if (result) {
                size_t len = chunked ? dechunk_http_body(body, body_len, result, body_len + 1) : body_len;
                if (!chunked) { memcpy(result, body, body_len); result[body_len] = '\0'; }
                if (out_len) *out_len = len;
            }
        }
    }
    free(raw);
    return result;
}
