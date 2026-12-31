#import <Foundation/Foundation.h>
#include "OfficeCore.h"
#include "OfficeRaster.h"

#include <arpa/inet.h>
#include <assert.h>
#include <netinet/in.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

typedef struct {
    int count;
    char last[256];
} LineCap;

static void capture_line(const char *line, size_t len, void *ctx) {
    LineCap *cap = (LineCap *)ctx;
    cap->count++;
    size_t n = len < sizeof(cap->last) - 1 ? len : sizeof(cap->last) - 1;
    memcpy(cap->last, line, n);
    cap->last[n] = '\0';
}

typedef struct {
    int listen_fd;
    uint16_t port;
    bool got_post;
    bool got_origin;
    bool got_body;
} LoopbackServer;

static void *run_server(void *arg) {
    LoopbackServer *s = (LoopbackServer *)arg;
    int cfd = accept(s->listen_fd, NULL, NULL);
    if (cfd >= 0) {
        char buf[1024];
        size_t total = 0;
        while (total + 1 < sizeof(buf)) {
            ssize_t r = recv(cfd, buf + total, sizeof(buf) - 1 - total, 0);
            if (r <= 0) break;
            total += (size_t)r;
            buf[total] = '\0';
            if (strstr(buf, "{\"key\":\"abc\"}")) break;
        }
        if (total > 0) {
            char expected_origin[64];
            snprintf(expected_origin, sizeof(expected_origin), "Origin: http://127.0.0.1:%u", (unsigned)s->port);
            s->got_post = strstr(buf, "POST /conversation?token=0123456789abcdef0123456789abcdef HTTP/1.1") != NULL;
            s->got_origin = strstr(buf, expected_origin) != NULL;
            s->got_body = strstr(buf, "{\"key\":\"abc\"}") != NULL;
        }
        const char *resp = "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        (void)send(cfd, resp, strlen(resp), 0);
        close(cfd);
    }
    return NULL;
}

int main(void) {
    /* 1. Strict dashboard URL validator */
    OfficeDashboardInfo info;
    const char *good = "http://127.0.0.1:43210/?token=AbCdEf0123456789_-AbCdEf01234567\n";
    assert(office_parse_dashboard_url(good, strlen(good), &info));
    assert(info.port == 43210);
    assert(strcmp(info.token, "AbCdEf0123456789_-AbCdEf01234567") == 0);
    assert(!office_parse_dashboard_url("http://127.0.0.1:0/?token=AbCdEf0123456789_-AbCdEf01234567", 59, &info));
    assert(!office_parse_dashboard_url("http://127.0.0.1:65536/?token=AbCdEf0123456789_-AbCdEf01234567", 63, &info));
    assert(!office_parse_dashboard_url("http://localhost:3000/?token=AbCdEf0123456789_-AbCdEf01234567", 62, &info));
    assert(!office_parse_dashboard_url("https://127.0.0.1:3000/?token=AbCdEf0123456789_-AbCdEf01234567", 63, &info));
    assert(!office_parse_dashboard_url("http://127.0.0.1:3000/?token=short", 35, &info));
    assert(!office_parse_dashboard_url("http://127.0.0.1:3000/?token=AbCdEf0123456789_-AbCdEf01234567&x=1", 66, &info));

    /* 2. Fixed lock-screen labels */
    assert(strcmp(office_fixed_agent_label("codex"), "Codex") == 0);
    assert(strcmp(office_fixed_agent_label("antigravity"), "Antigravity") == 0);
    assert(strcmp(office_fixed_agent_label("claude"), "Claude") == 0);
    assert(strcmp(office_fixed_agent_label("cursor"), "Cursor") == 0);
    assert(strcmp(office_fixed_agent_label("gemini"), "Gemini") == 0);
    assert(strcmp(office_fixed_agent_label("grok"), "Grok") == 0);
    assert(strcmp(office_fixed_agent_label("kimi"), "Kimi") == 0);
    assert(strcmp(office_fixed_agent_label("secret-project"), "An agent") == 0);

    /* 3. Pose & motion rules */
    OfficeHeadcount connecting = { OFFICE_STATE_CONNECTING, 0 };
    OfficeHeadcount offline = { OFFICE_STATE_OFFLINE, 0 };
    OfficeHeadcount zero = { OFFICE_STATE_LIVE, 0 };
    OfficeHeadcount two = { OFFICE_STATE_LIVE, 2 };
    assert(office_headcount_pose(connecting) == OFFICE_POSE_BLINK);
    assert(office_headcount_pose(offline) == OFFICE_POSE_BLINK);
    assert(office_headcount_pose(zero) == OFFICE_POSE_REST);
    assert(office_headcount_pose(two) == OFFICE_POSE_RAISED);
    OfficePose seq[7];
    assert(office_headcount_motion(two, true, zero, false, false, false, seq) == 7);
    assert(office_headcount_motion(two, true, two, false, false, false, seq) == 0);
    assert(office_headcount_motion(two, true, two, true, false, false, seq) == 7);
    assert(office_headcount_motion(two, true, zero, true, true, false, seq) == 0);
    assert(office_headcount_motion(two, true, zero, true, false, true, seq) == 0);
    assert(office_headcount_motion(zero, true, two, false, false, false, seq) == 2);
    assert(seq[0] == OFFICE_POSE_REACH && seq[1] == OFFICE_POSE_BLINK);

    /* 4. Distinct 20x16 monochrome pose masks */
    uint8_t masks[OFFICE_POSE_COUNT][OFFICE_POSE_W * OFFICE_POSE_H];
    for (int p = 0; p < OFFICE_POSE_COUNT; p++) {
        office_pose_fill_alpha((OfficePose)p, masks[p]);
        bool anyOn = false, anyOff = false;
        for (int i = 0; i < OFFICE_POSE_W * OFFICE_POSE_H; i++) {
            if (masks[p][i]) anyOn = true; else anyOff = true;
        }
        assert(anyOn && anyOff);
        for (int q = 0; q < p; q++) assert(memcmp(masks[p], masks[q], sizeof(masks[p])) != 0);
    }

    /* 5. Streaming SSE parser: byte-by-byte raw & chunked, header rejection */
    LineCap cap = {0};
    OfficeSseParser p;
    office_sse_init(&p, capture_line, &cap);
    const char *raw = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\n\r\n: ping\r\ndata: [{\"key\":\"a\"}]\n\n";
    for (size_t i = 0; i < strlen(raw); i++) {
        assert(office_sse_feed(&p, (const uint8_t *)&raw[i], 1));
    }
    assert(cap.count == 2);
    assert(strcmp(cap.last, "data: [{\"key\":\"a\"}]") == 0);

    office_sse_reset(&p);
    memset(&cap, 0, sizeof(cap));
    const char *chunked = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\nB\r\ndata: []\r\n\n\r\n0\r\n\r\n";
    bool ended = false;
    for (size_t i = 0; i < strlen(chunked); i++) {
        if (!office_sse_feed(&p, (const uint8_t *)&chunked[i], 1)) { ended = true; break; }
    }
    assert(ended && p.eof && !p.failed);
    assert(cap.count == 1 && strcmp(cap.last, "data: []") == 0);

    office_sse_reset(&p);
    const char *bad_status = "HTTP/1.1 403 Forbidden\r\nContent-Type: text/event-stream\r\n\r\n";
    assert(!office_sse_feed(&p, (const uint8_t *)bad_status, strlen(bad_status)) && p.failed);

    office_sse_reset(&p);
    const char *bad_mime = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\n";
    assert(!office_sse_feed(&p, (const uint8_t *)bad_mime, strlen(bad_mime)) && p.failed);

    office_sse_reset(&p);
    const char *neg_chunk = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n-1\r\n";
    assert(!office_sse_feed(&p, (const uint8_t *)neg_chunk, strlen(neg_chunk)) && p.failed);

    office_sse_reset(&p);
    const char *huge_chunk = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n100000000\r\n";
    assert(!office_sse_feed(&p, (const uint8_t *)huge_chunk, strlen(huge_chunk)) && p.failed);
    office_sse_free(&p);

    /* 5b. Loopback path CRLF / space injection guard */
    size_t out_len = 99;
    assert(office_get_loopback_body_http(12345, "/facts\r\nX-Injected: 1", 4096, &out_len) == NULL);
    assert(office_get_loopback_body_http(12345, "/facts HTTP/1.1\r\n\r\n", 4096, &out_len) == NULL);

    /* 6. Loopback POST /conversation check against real local ephemeral socket */
    LoopbackServer srv = {0};
    srv.listen_fd = socket(AF_INET, SOCK_STREAM, 0);
    assert(srv.listen_fd >= 0);
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;
    assert(bind(srv.listen_fd, (struct sockaddr *)&addr, sizeof(addr)) == 0);
    socklen_t alen = sizeof(addr);
    assert(getsockname(srv.listen_fd, (struct sockaddr *)&addr, &alen) == 0);
    srv.port = ntohs(addr.sin_port);
    assert(listen(srv.listen_fd, 1) == 0);
    pthread_t th;
    assert(pthread_create(&th, NULL, run_server, &srv) == 0);
    const char *body = "{\"key\":\"abc\"}";
    assert(office_post_conversation_http(srv.port, "0123456789abcdef0123456789abcdef", body, strlen(body)));
    pthread_join(th, NULL);
    close(srv.listen_fd);
    assert(srv.got_post && srv.got_origin && srv.got_body);

    /* 7. Zero-WebKit 360x240 pixel rasterizer check */
    uint32_t *fb = (uint32_t *)calloc(OFFICE_RASTER_W * OFFICE_RASTER_H, sizeof(uint32_t));
    assert(fb != NULL);
    OfficeSceneCounts sc = {0};
    sc.total = 6; sc.asking = 1; sc.working = 4; sc.idle = 1; sc.agent_count = 6;
    sc.agent_colors[0] = office_agent_rgb("claude"); sc.agent_states[0] = 1;
    sc.agent_colors[1] = office_agent_rgb("codex"); sc.agent_states[1] = 2;
    assert(office_raster_render(fb, &sc, 0, true, false));
    assert(fb[0] != fb[80 * OFFICE_RASTER_W + 180]); /* sky differs from office interior */
    uint32_t night_sky = fb[0];
    assert(office_raster_render(fb, &sc, 0, false, false));
    assert(fb[0] != night_sky); /* day sky differs from night sky */
    free(fb);

    /* 8. Loopback /status counts parser */
    OfficeStatusSummary sum;
    const char *st_json = "{\"structuredContent\":{\"counts\":{\"desks\":9,\"working\":5,\"waiting\":1,\"asking\":2,\"onBreak\":1,\"done\":0}},\"agents\":{\"claude\":{\"desks\":4}}}";
    assert(office_parse_status_counts(st_json, strlen(st_json), &sum));
    assert(sum.desks == 9 && sum.working == 5 && sum.waiting == 1 && sum.asking == 2 && sum.idle == 2);
    assert(!office_parse_status_counts("{\"nope\":true}", 13, &sum));

    /* 9. Loopback /facts desk list parser */
    OfficeDeskBrief desks[10];
    int ft = 0, fw = 0, fa = 0, fi = 0;
    const char *fx = "{\"spec\":\"theoffice/1\",\"live\":{\"counts\":{\"desks\":3,\"busy\":1,\"waiting\":1,\"idle\":1},\"desks\":[{\"agent\":\"claude\",\"state\":\"working\"},{\"agent\":\"codex\",\"state\":\"asking\"},{\"agent\":\"gemini\",\"state\":\"idle\",\"idle_reason\":\"break\"}]}}";
    assert(office_parse_facts_desks(fx, strlen(fx), desks, &ft, &fw, &fa, &fi) == 3);
    assert(ft == 3 && fw == 1 && fa == 1 && fi == 1);
    assert(strcmp(desks[0].agent, "claude") == 0 && desks[0].state == 1);
    assert(strcmp(desks[1].agent, "codex") == 0 && desks[1].state == 2);
    assert(strcmp(desks[2].agent, "gemini") == 0 && desks[2].state == 4);

    printf("Pure-ObjC core URL, SSE (raw/chunked), pose masks, labels, raster, status, facts and loopback POST checks passed\n");
    return 0;
}
