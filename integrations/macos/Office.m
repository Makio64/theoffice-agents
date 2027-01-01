#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <QuartzCore/QuartzCore.h>

#include "OfficeCore.h"
#include "OfficeRaster.h"
#import "OfficeJSC.h"
#import "OfficeCGView.h"

#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <poll.h>
#include <signal.h>
#include <spawn.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

/* Minimal protocol stubs for lazy dlopen'd WebKit & UserNotifications (0 link-time dependency). */
@protocol OfficeWKUserScript <NSObject>
- (instancetype)initWithSource:(NSString *)source injectionTime:(NSInteger)time forMainFrameOnly:(BOOL)mainOnly;
@end

@protocol OfficeWKUserContentController <NSObject>
- (void)addUserScript:(id)userScript;
- (void)removeAllUserScripts;
@end

@protocol OfficeWKWebsiteDataStore <NSObject>
+ (id)nonPersistentDataStore;
@end

@protocol OfficeWKWebViewConfig <NSObject>
@property (strong) id websiteDataStore;
@property (readonly) id<OfficeWKUserContentController> userContentController;
@end

@protocol OfficeWKWebView <NSObject>
- (instancetype)initWithFrame:(NSRect)frame configuration:(id)config;
@property (weak) id navigationDelegate;
@property (readonly) id<OfficeWKWebViewConfig> configuration;
- (id)loadRequest:(NSURLRequest *)request;
- (void)stopLoading;
- (void)evaluateJavaScript:(NSString *)js completionHandler:(void (^)(id, NSError *))handler;
@end

@protocol OfficeWKNavAction <NSObject>
@property (readonly) NSURLRequest *request;
@property (readonly) id targetFrame;
@end

@protocol OfficeUNSettings <NSObject>
@property (readonly) NSInteger authorizationStatus;
@end

@protocol OfficeUNContent <NSObject>
@property (copy) NSString *title;
@property (copy) NSString *body;
@end

@protocol OfficeUNRequest <NSObject>
+ (id)requestWithIdentifier:(NSString *)identifier content:(id)content trigger:(id)trigger;
@property (readonly, copy) NSString *identifier;
@end

@protocol OfficeUNNotification <NSObject>
@property (readonly) id<OfficeUNRequest> request;
@end

@protocol OfficeUNResponse <NSObject>
@property (readonly, copy) NSString *actionIdentifier;
@property (readonly) id<OfficeUNNotification> notification;
@end

@protocol OfficeUNCenter <NSObject>
+ (id<OfficeUNCenter>)currentNotificationCenter;
@property (weak) id delegate;
- (void)requestAuthorizationWithOptions:(NSUInteger)options completionHandler:(void (^)(BOOL, NSError *))handler;
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(id<OfficeUNSettings>))handler;
- (void)removeAllDeliveredNotifications;
- (void)removeDeliveredNotificationsWithIdentifiers:(NSArray<NSString *> *)identifiers;
- (void)addNotificationRequest:(id)request withCompletionHandler:(void (^)(NSError *))handler;
@end

/* Verified macOS SDK constants. */
static const NSUInteger kUNAuthOptionAlert = (1u << 2);
static const NSInteger kUNAuthStatusNotDetermined = 0;
static const NSInteger kUNAuthStatusAuthorized = 2;
static const NSUInteger kUNPresentList = (1u << 3);
static const NSUInteger kUNPresentBanner = (1u << 4);
static const NSInteger kWKScriptAtDocumentEnd = 1;
static const NSInteger kWKNavPolicyCancel = 0;
static const NSInteger kWKNavPolicyAllow = 1;

static NSString *const kNotifyPreference = @"notifyOnAttention";
static NSString *const kPendingPermission = @"pendingNotificationPermission";
static NSString *const kAutoCheckUpdatesPreference = @"autoCheckUpdates";

static BOOL gWebKitLoaded = NO;
static BOOL gUNLoaded = NO;
static NSString *gUNDefaultAction = nil;

static BOOL ensureWebKitLoaded(void) {
    if (gWebKitLoaded) return YES;
    void *h = dlopen("/System/Library/Frameworks/WebKit.framework/WebKit", RTLD_LAZY | RTLD_LOCAL);
    if (!h) return NO;
    gWebKitLoaded = (NSClassFromString(@"WKWebView") != nil);
    return gWebKitLoaded;
}

static BOOL ensureUserNotificationsLoaded(void) {
    if (gUNLoaded) return YES;
    void *h = dlopen("/System/Library/Frameworks/UserNotifications.framework/UserNotifications", RTLD_LAZY | RTLD_LOCAL);
    if (!h) return NO;
    NSString *__unsafe_unretained *sym = (NSString *__unsafe_unretained *)dlsym(h, "UNNotificationDefaultActionIdentifier");
    if (sym && *sym) gUNDefaultAction = *sym;
    gUNLoaded = (NSClassFromString(@"UNUserNotificationCenter") != nil);
    return gUNLoaded;
}

static BOOL isTrustedDirAndExecutable(NSString *execPath) {
    if (!execPath.length) return NO;
    const char *path = execPath.fileSystemRepresentation;
    NSString *dirPath = [execPath stringByDeletingLastPathComponent];
    if (!dirPath.length) return NO;
    uid_t uid = getuid();
    struct stat dst;
    if (lstat(dirPath.fileSystemRepresentation, &dst) != 0) return NO;
    if (!S_ISDIR(dst.st_mode)) return NO;
    if (dst.st_uid != uid && dst.st_uid != 0) return NO;
    if (dst.st_mode & 0022) return NO;
    struct stat fst;
    if (lstat(path, &fst) != 0) return NO;
    if (!S_ISREG(fst.st_mode)) return NO;
    if (fst.st_uid != uid && fst.st_uid != 0) return NO;
    if (fst.st_mode & 0022) return NO;
    return (fst.st_mode & 0100) != 0;
}

static BOOL isValidPanelToken(NSString *tok) {
    if (![tok isKindOfClass:[NSString class]] || tok.length != 32) return NO;
    for (NSUInteger i = 0; i < 32; i++) {
        unichar c = [tok characterAtIndex:i];
        BOOL ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                  (c >= '0' && c <= '9') || c == '_' || c == '-';
        if (!ok) return NO;
    }
    return YES;
}

static BOOL readExistingReadyDashboard(OfficeDashboardInfo *out) {
    const char *cacheEnv = getenv("THEOFFICE_CACHE_DIR");
    NSString *cacheDir = nil;
    if (cacheEnv && cacheEnv[0] == '/') {
        cacheDir = [NSString stringWithUTF8String:cacheEnv];
    } else {
        const char *homeEnv = getenv("THEOFFICE_HOME");
        if (!homeEnv || homeEnv[0] != '/') homeEnv = getenv("HOME");
        if (!homeEnv || homeEnv[0] != '/') return NO;
        cacheDir = [[NSString stringWithUTF8String:homeEnv] stringByAppendingPathComponent:@".cache/theoffice"];
    }
    NSString *readyPath = [cacheDir stringByAppendingPathComponent:@"dashboard-ready.json"];
    const char *rpath = readyPath.fileSystemRepresentation;
    struct stat st;
    if (lstat(rpath, &st) != 0 || !S_ISREG(st.st_mode)) return NO;
    if (st.st_uid != getuid() || (st.st_mode & 0077) != 0) return NO;
    if (st.st_size <= 0 || st.st_size > 4096) return NO;

    NSData *data = [NSData dataWithContentsOfFile:readyPath];
    if (!data || data.length == 0 || data.length > 4096) return NO;
    id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![obj isKindOfClass:[NSDictionary class]]) return NO;
    NSDictionary *dict = obj;
    if (![dict[@"version"] isKindOfClass:[NSString class]] || ![dict[@"version"] isEqualToString:@"6"]) return NO;
    NSNumber *pidNum = dict[@"pid"];
    if (![pidNum isKindOfClass:[NSNumber class]]) return NO;
    long long pidVal = pidNum.longLongValue;
    if (pidVal < 1 || pidVal > INT_MAX) return NO;
    if (kill((pid_t)pidVal, 0) != 0 && errno != EPERM) return NO;
    NSString *urlStr = dict[@"url"];
    NSString *panelToken = dict[@"panelToken"];
    if (![urlStr isKindOfClass:[NSString class]] || !isValidPanelToken(panelToken)) return NO;

    OfficeDashboardInfo cand;
    memset(&cand, 0, sizeof(cand));
    const char *u = urlStr.UTF8String;
    if (!u || !office_parse_dashboard_url(u, strlen(u), &cand)) return NO;
    if (strcmp(panelToken.UTF8String, cand.token) == 0) return NO;

    OfficeStatusSummary summary;
    memset(&summary, 0, sizeof(summary));
    if (!office_get_status_http(cand.port, cand.token, &summary)) return NO;
    *out = cand;
    return YES;
}

static NSString *findNativeDaemonExecutable(NSBundle *bundle, NSString *script) {
    NSURL *resDaemon = [[bundle resourceURL] URLByAppendingPathComponent:@"bin/office-daemon"];
    if (isTrustedDirAndExecutable(resDaemon.path)) return resDaemon.path;
    NSURL *helperDaemon = [[bundle bundleURL] URLByAppendingPathComponent:@"Contents/Helpers/office-daemon"];
    if (isTrustedDirAndExecutable(helperDaemon.path)) return helperDaemon.path;
    if ([script isKindOfClass:[NSString class]] && [script hasPrefix:@"/"]) {
        NSString *root = [[[script stringByDeletingLastPathComponent] stringByDeletingLastPathComponent] stringByDeletingLastPathComponent];
        NSString *cand = [root stringByAppendingPathComponent:@"plugin/bin/office-daemon"];
        if (isTrustedDirAndExecutable(cand)) return cand;
    }
    return nil;
}

static BOOL launchNativeDaemon(NSString *daemonPath, NSString *node, OfficeDashboardInfo *out, pid_t *outDaemonPid) {
    int pipefd[2];
    if (pipe(pipefd) != 0) return NO;
    (void)fcntl(pipefd[0], F_SETFD, FD_CLOEXEC);
    (void)fcntl(pipefd[1], F_SETFD, FD_CLOEXEC);

    posix_spawn_file_actions_t actions;
    posix_spawn_file_actions_init(&actions);
    posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0);
    posix_spawn_file_actions_adddup2(&actions, pipefd[1], STDOUT_FILENO);
    posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0);
    posix_spawn_file_actions_addclose(&actions, pipefd[0]);
    posix_spawn_file_actions_addclose(&actions, pipefd[1]);

    posix_spawnattr_t attr;
    posix_spawnattr_init(&attr);
    posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETPGROUP);
    posix_spawnattr_setpgroup(&attr, 0);

    const char *exec_c = daemonPath.fileSystemRepresentation;
    char *argv[] = {
        (char *)exec_c,
        "--port", "0",
        "--shared",
        "--idle", "30",
        "--print-ready",
        NULL
    };
    // Login items inherit a minimal PATH. Pass the installed Node path only
    // to the daemon, for its on-demand history reader.
    char **childEnv = NULL;
    __attribute__((objc_precise_lifetime)) NSString *nodeEnv = nil;
    if ([node isKindOfClass:[NSString class]] && node.isAbsolutePath) {
        nodeEnv = [@"THEOFFICE_NODE=" stringByAppendingString:node];
        size_t count = 0;
        while (environ[count]) count++;
        childEnv = calloc(count + 2, sizeof(*childEnv));
        if (childEnv) {
            size_t n = 0;
            for (size_t i = 0; i < count; i++) {
                if (strncmp(environ[i], "THEOFFICE_NODE=", 15) != 0) childEnv[n++] = environ[i];
            }
            childEnv[n] = (char *)nodeEnv.UTF8String;
        }
    }
    pid_t pid = -1;
    int err = posix_spawn(&pid, exec_c, &actions, &attr, argv, childEnv ?: environ);
    free(childEnv);
    posix_spawnattr_destroy(&attr);
    posix_spawn_file_actions_destroy(&actions);
    close(pipefd[1]);
    if (err != 0 || pid <= 0) {
        close(pipefd[0]);
        return NO;
    }

    char buf[512];
    size_t total = 0;
    BOOL sawNewline = NO;
    struct pollfd pfd;
    pfd.fd = pipefd[0];
    pfd.events = POLLIN;
    while (total + 1 < sizeof(buf)) {
        int pr = poll(&pfd, 1, 5000);
        if (pr < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (pr == 0) break;
        ssize_t n = read(pipefd[0], buf + total, sizeof(buf) - 1 - total);
        if (n < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (n == 0) break;
        total += (size_t)n;
        buf[total] = '\0';
        char *nl = strchr(buf, '\n');
        if (nl) {
            *nl = '\0';
            total = (size_t)(nl - buf);
            sawNewline = YES;
            break;
        }
    }
    close(pipefd[0]);
    if (sawNewline && office_parse_dashboard_url(buf, total, out)) {
        if (outDaemonPid) *outDaemonPid = pid;
        return YES;
    }
    (void)kill(pid, SIGTERM);
    if (outDaemonPid) *outDaemonPid = pid;
    return NO;
}

static BOOL launchDashboard(OfficeDashboardInfo *out, pid_t *outDaemonPid) {
    if (outDaemonPid) *outDaemonPid = -1;
    if (readExistingReadyDashboard(out)) return YES;

    NSBundle *bundle = [NSBundle mainBundle];
    NSString *script = [bundle objectForInfoDictionaryKey:@"OfficeDashboard"];
    NSString *node = [bundle objectForInfoDictionaryKey:@"OfficeNode"];
    const char *nativeEnv = getenv("THEOFFICE_NATIVE_DAEMON");
    const char *jsEnv = getenv("THEOFFICE_JS_DAEMON");
    BOOL useNativeDaemon = !((nativeEnv && strcmp(nativeEnv, "0") == 0) ||
                             (jsEnv && strcmp(jsEnv, "1") == 0));

    if (useNativeDaemon) {
        NSString *daemonPath = findNativeDaemonExecutable(bundle, script);
        if (daemonPath && launchNativeDaemon(daemonPath, node, out, outDaemonPid)) return YES;
    }

    if (![node isKindOfClass:[NSString class]] || ![script isKindOfClass:[NSString class]]) return NO;
    NSString *dashboard = [script hasPrefix:@"/"]
        ? script
        : [[bundle resourceURL] URLByAppendingPathComponent:script].path;
    if (!dashboard || !node.length || !dashboard.length) return NO;

    int pipefd[2];
    if (pipe(pipefd) != 0) return NO;
    (void)fcntl(pipefd[0], F_SETFD, FD_CLOEXEC);
    (void)fcntl(pipefd[1], F_SETFD, FD_CLOEXEC);

    posix_spawn_file_actions_t actions;
    posix_spawn_file_actions_init(&actions);
    posix_spawn_file_actions_adddup2(&actions, pipefd[1], STDOUT_FILENO);
    posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0);
    posix_spawn_file_actions_addclose(&actions, pipefd[0]);
    posix_spawn_file_actions_addclose(&actions, pipefd[1]);

    const char *exec_c = node.fileSystemRepresentation;
    char *argv[] = {
        (char *)exec_c,
        (char *)dashboard.fileSystemRepresentation,
        "--reuse",
        "--detach",
        NULL
    };

    pid_t pid = -1;
    int err = posix_spawn(&pid, exec_c, &actions, NULL, argv, environ);
    posix_spawn_file_actions_destroy(&actions);
    close(pipefd[1]);
    if (err != 0) {
        close(pipefd[0]);
        return NO;
    }

    char buf[512];
    size_t total = 0;
    while (total + 1 < sizeof(buf)) {
        ssize_t n = read(pipefd[0], buf + total, sizeof(buf) - 1 - total);
        if (n < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (n == 0) break;
        total += (size_t)n;
    }
    close(pipefd[0]);
    buf[total] = '\0';

    int status = 0;
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
    if (!WIFEXITED(status) || WEXITSTATUS(status) != 0) return NO;
    return office_parse_dashboard_url(buf, total, out);
}

static NSImage *makePoseImage(OfficePose pose) {
    uint8_t alpha[OFFICE_POSE_W * OFFICE_POSE_H];
    office_pose_fill_alpha(pose, alpha);
    CGColorSpaceRef cs = CGColorSpaceCreateDeviceGray();
    uint8_t buf[OFFICE_POSE_W * OFFICE_POSE_H];
    memcpy(buf, alpha, sizeof(buf));
    CGContextRef ctx = CGBitmapContextCreate(buf, OFFICE_POSE_W, OFFICE_POSE_H, 8, OFFICE_POSE_W, cs, (CGBitmapInfo)kCGImageAlphaOnly);
    CGColorSpaceRelease(cs);
    if (!ctx) return nil;
    CGImageRef cg = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    if (!cg) return nil;
    NSImage *img = [[NSImage alloc] initWithCGImage:cg size:NSMakeSize(OFFICE_POSE_W, OFFICE_POSE_H)];
    CGImageRelease(cg);
    img.template = YES;
    return img;
}

static NSString *headcountTitle(OfficeHeadcount s) {
    switch (s.kind) {
    case OFFICE_STATE_CONNECTING: return @"…";
    case OFFICE_STATE_OFFLINE: return @"—";
    case OFFICE_STATE_LIVE: return [NSString stringWithFormat:@"%d", s.count];
    }
    return @"—";
}

static NSString *headcountLabel(OfficeHeadcount s) {
    switch (s.kind) {
    case OFFICE_STATE_CONNECTING: return @"The Office, connecting";
    case OFFICE_STATE_OFFLINE: return @"The Office, reconnecting. Waiting count unavailable.";
    case OFFICE_STATE_LIVE:
        if (s.count == 0) return @"The Office, no agents need your input";
        if (s.count == 1) return @"The Office, 1 agent needs your input";
        return [NSString stringWithFormat:@"The Office, %d agents need your input", s.count];
    }
    return @"The Office";
}

@interface WaitingDeskObj : NSObject
@property (copy) NSString *key;
@property (copy) NSString *label;
@property BOOL openable;
@end
@implementation WaitingDeskObj
@end

@class OfficeApp;

typedef struct {
    OfficeSseParser parser;
    uint64_t gen;
    OfficeDashboardInfo srv;
    __unsafe_unretained OfficeApp *owner; /* cancelled & drained before dealloc; weak copy taken in dispatch */
} OfficeSseConn;

/* Zero-WebKit native CALayer (kCAFilterNearest) 2D pixel-art view (0.33 MiB RGBA8 VRAM!). */
@interface OfficePixelView : NSView
@property (nonatomic) OfficeSceneCounts counts;
@property (nonatomic) uint32_t tick;
@property (nonatomic) BOOL night;
@property (nonatomic) BOOL staticOnly;
- (void)refreshFrame;
@end

@implementation OfficePixelView {
    uint32_t *_pixels;
    CGDataProviderRef _provider;
    CGColorSpaceRef _cs;
}

- (instancetype)initWithFrame:(NSRect)frame {
    self = [super initWithFrame:frame];
    if (!self) return nil;
    self.wantsLayer = YES;
    CALayer *layer = self.layer;
    layer.magnificationFilter = @"nearest";
    layer.minificationFilter = @"nearest";
    layer.contentsGravity = kCAGravityResizeAspect;
    layer.backgroundColor = NULL;
    CGColorRef bg = CGColorCreateGenericRGB(0.039, 0.059, 0.141, 1.0);
    if (bg) {
        layer.backgroundColor = bg;
        CGColorRelease(bg);
    }
    _pixels = (uint32_t *)calloc(OFFICE_RASTER_W * OFFICE_RASTER_H, sizeof(uint32_t));
    _cs = CGColorSpaceCreateDeviceRGB();
    _provider = CGDataProviderCreateWithData(NULL, _pixels, OFFICE_RASTER_W * OFFICE_RASTER_H * 4, NULL);
    _night = YES;
    [self refreshFrame];
    return self;
}

- (void)dealloc {
    if (_provider) CGDataProviderRelease(_provider);
    if (_cs) CGColorSpaceRelease(_cs);
    free(_pixels);
}

- (void)refreshFrame {
    if (!_pixels || !_provider || !_cs) return;
    office_raster_render(_pixels, &_counts, _tick, _night, _staticOnly);
    CGImageRef cg = CGImageCreate(
        OFFICE_RASTER_W, OFFICE_RASTER_H, 8, 32, OFFICE_RASTER_W * 4, _cs,
        (CGBitmapInfo)(kCGBitmapByteOrder32Big | kCGImageAlphaNoneSkipLast),
        _provider, NULL, false, kCGRenderingIntentDefault);
    if (cg) {
        self.layer.contents = (__bridge id)cg;
        CGImageRelease(cg);
    }
}
@end

@interface OfficeApp : NSObject <NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate, NSMenuItemValidation, OfficeCGViewDelegate>
- (void)handleSsePayload:(NSData *)payload fromServer:(OfficeDashboardInfo)srv generation:(uint64_t)gen;
@end

@implementation OfficeApp {
    NSStatusItem *_status;
    NSImage *_poses[OFFICE_POSE_COUNT];
    OfficeHeadcount _headcount;
    BOOL _hasHeadcount;
    uint64_t _animGen;

    NSWindow *_window;
    NSView *_loadedPage;
    OfficePixelView *_pixelView;
    dispatch_source_t _pixelTimer;
    OfficeJSC *_jsc;
    OfficeCGView *_cgView;
    NSScrollView *_cgScroll;
    dispatch_source_t _cgTimer;
    double _cgTime;
    NSString *_cgViewName;
    NSString *_cgRange;
    int _cgBack;
    BOOL _cgQuiet;
    BOOL _cgZoom;
    NSString *_cgTheme;
    BOOL _cgSample;
    BOOL _cgFetchingFacts;
    BOOL _nativeMode;
    BOOL _nativeNight;
    BOOL _opening;
    BOOL _wantsConversations;
    uint16_t _webPort;

    BOOL _hasServer;
    OfficeDashboardInfo _dashboard;
    BOOL _launching;
    NSMutableArray<void (^)(BOOL, OfficeDashboardInfo)> *_dashWaiters;
    NSMutableArray<id> *_daemonReapers;

    dispatch_queue_t _netQueue;
    dispatch_source_t _readSource;
    dispatch_source_t _retryTimer;
    int _sseFd;
    BOOL _stopping;
    BOOL _connected;
    uint64_t _connGen;
    uint32_t _backoffSec;

    BOOL _hasAttentionServer;
    OfficeDashboardInfo _attentionServer;
    NSMutableDictionary<NSString *, WaitingDeskObj *> *_waiting;
    BOOL _hasLiveCounts;
    OfficeStatusSummary _liveCounts;
    BOOL _hasLiveDesks;
    OfficeDeskBrief _liveDesks[10];
    int _liveDeskCount;
    BOOL _fetchingCounts;

    BOOL _alertsEnabled;
    BOOL _authorizing;
    BOOL _checkingUpdates;
    id<OfficeUNCenter> _unCenter;
}

static void onSseLineTrampoline(const char *line, size_t len, void *ctx) {
    OfficeSseConn *conn = (OfficeSseConn *)ctx;
    if (len < 5 || memcmp(line, "data:", 5) != 0) return;
    NSData *payload = [[NSData alloc] initWithBytes:line + 5 length:len - 5];
    uint64_t gen = conn->gen;
    OfficeDashboardInfo srv = conn->srv;
    __weak OfficeApp *weakOwner = conn->owner;
    dispatch_async(dispatch_get_main_queue(), ^{
        [weakOwner handleSsePayload:payload fromServer:srv generation:gen];
    });
}

- (instancetype)init {
    self = [super init];
    if (!self) return nil;
    _sseFd = -1;
    _backoffSec = 2;
    _waiting = [NSMutableDictionary dictionary];
    _dashWaiters = [NSMutableArray array];
    _daemonReapers = [NSMutableArray array];
    _cgViewName = @"live";
    _cgRange = @"week";
    _cgTheme = @"auto";
    dispatch_queue_attr_t attr = dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_UTILITY, 0);
    _netQueue = dispatch_queue_create("io.makio.theoffice.net", attr);
    return self;
}

- (NSImage *)poseImage:(OfficePose)pose {
    if (pose < 0 || pose >= OFFICE_POSE_COUNT) pose = OFFICE_POSE_BLINK;
    if (!_poses[pose]) _poses[pose] = makePoseImage(pose);
    return _poses[pose];
}

- (void)showHeadcount:(OfficeHeadcount)state menuOpened:(BOOL)menuOpened {
    NSStatusBarButton *button = _status.button;
    if (!button) return;
    BOOL changed = !_hasHeadcount || _headcount.kind != state.kind || _headcount.count != state.count;
    if (!changed && !menuOpened) return;

    OfficePose seq[7];
    int seqLen = office_headcount_motion(
        state, _hasHeadcount, _headcount, menuOpened,
        [NSWorkspace sharedWorkspace].accessibilityDisplayShouldReduceMotion,
        [NSProcessInfo processInfo].lowPowerModeEnabled,
        seq);

    if (changed) {
        _headcount = state;
        _hasHeadcount = YES;
        button.title = headcountTitle(state);
        NSString *label = headcountLabel(state);
        button.toolTip = label;
        [button setAccessibilityLabel:label];
    }

    _animGen++;
    uint64_t gen = _animGen;
    OfficePose restPose = office_headcount_pose(state);
    button.image = [self poseImage:restPose];
    if (seqLen <= 0) return;

    __weak OfficeApp *weakSelf = self;
    for (int i = 0; i < seqLen; i++) {
        OfficePose p = seq[i];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)i * 105000000LL), dispatch_get_main_queue(), ^{
            OfficeApp *s = weakSelf;
            if (!s || s->_animGen != gen) return;
            s->_status.button.image = [s poseImage:p];
        });
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)seqLen * 105000000LL), dispatch_get_main_queue(), ^{
        OfficeApp *s = weakSelf;
        if (!s || s->_animGen != gen) return;
        s->_status.button.image = [s poseImage:restPose];
    });
}

static NSURL *findCompanionApp(NSString *bundleName) {
    NSBundle *bundle = [NSBundle mainBundle];
    NSFileManager *fm = [NSFileManager defaultManager];
    NSURL *helper = [[bundle bundleURL] URLByAppendingPathComponent:[@"Contents/Helpers/" stringByAppendingString:bundleName]];
    if ([fm fileExistsAtPath:helper.path]) return helper;
    NSString *script = [bundle objectForInfoDictionaryKey:@"OfficeDashboard"];
    if ([script isKindOfClass:[NSString class]] && [script hasPrefix:@"/"]) {
        /* Checkout layout: .../plugin/scripts/dashboard.mjs -> .../dist/ultra/<bundleName> */
        NSString *root = [[[script stringByDeletingLastPathComponent] stringByDeletingLastPathComponent] stringByDeletingLastPathComponent];
        NSString *candidate = [[root stringByAppendingPathComponent:@"dist/ultra"] stringByAppendingPathComponent:bundleName];
        if ([fm fileExistsAtPath:candidate]) return [NSURL fileURLWithPath:candidate];
    }
    return nil;
}

- (void)openCompanionAppNamed:(NSString *)bundleName {
    NSURL *url = findCompanionApp(bundleName);
    if (!url) return;
    NSWorkspaceOpenConfiguration *cfg = [NSWorkspaceOpenConfiguration configuration];
    cfg.activates = YES;
    [[NSWorkspace sharedWorkspace] openApplicationAtURL:url configuration:cfg completionHandler:nil];
}

- (void)openUltraDesktop:(id)sender { (void)sender; [self openCompanionAppNamed:@"The Office Ultra.app"]; }

- (void)attachDaemonReaper:(pid_t)pid {
    if (pid <= 0) return;
    int status = 0;
    if (waitpid(pid, &status, WNOHANG) > 0) return;
    dispatch_source_t src = dispatch_source_create(DISPATCH_SOURCE_TYPE_PROC, (uintptr_t)pid, DISPATCH_PROC_EXIT, _netQueue);
    if (!src) return;
    [_daemonReapers addObject:src];
    __weak OfficeApp *weakSelf = self;
    __weak dispatch_source_t weakSrc = src;
    dispatch_source_set_event_handler(src, ^{
        int st = 0;
        (void)waitpid(pid, &st, WNOHANG);
        dispatch_source_cancel(src);
        dispatch_async(dispatch_get_main_queue(), ^{
            OfficeApp *s = weakSelf;
            dispatch_source_t strongSrc = weakSrc;
            if (s && strongSrc) [s->_daemonReapers removeObject:strongSrc];
        });
    });
    dispatch_resume(src);
}

static BOOL hasNativeEngineBundle(void) {
    NSString *enginePath = [[NSBundle mainBundle] pathForResource:@"office-engine" ofType:@"js"];
    return enginePath != nil && [OfficeJSC isAvailable];
}

static BOOL isValidCGView(NSString *v) {
    return [v isKindOfClass:[NSString class]] &&
           [@[@"live", @"today", @"week", @"month", @"work", @"timelapse"] containsObject:v];
}

static BOOL isValidCGRange(NSString *r) {
    return [r isKindOfClass:[NSString class]] &&
           [@[@"yesterday", @"week", @"month"] containsObject:r];
}

static BOOL isValidCGTheme(NSString *t) {
    return [t isKindOfClass:[NSString class]] &&
           [@[@"auto", @"classic", @"christmas", @"nye"] containsObject:t];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    (void)notification;
    _status = [[NSStatusBar systemStatusBar] statusItemWithLength:NSVariableStatusItemLength];
    _status.button.imagePosition = NSImageLeading;
    _status.button.font = [NSFont monospacedDigitSystemFontOfSize:[NSFont systemFontSize] weight:NSFontWeightMedium];
    OfficeHeadcount connecting = { OFFICE_STATE_CONNECTING, 0 };
    [self showHeadcount:connecting menuOpened:NO];

    NSMenu *menu = [[NSMenu alloc] init];
    menu.delegate = self;
    NSMenuItem *iShow = [menu addItemWithTitle:@"Show Office" action:@selector(showDefaultOffice:) keyEquivalent:@""];
    NSMenuItem *iWeb = [menu addItemWithTitle:@"Open Web View" action:@selector(showOffice:) keyEquivalent:@""];
    NSMenuItem *iBrowser = [menu addItemWithTitle:@"Open in Browser" action:@selector(openInBrowser:) keyEquivalent:@""];
    NSMenuItem *iConv = [menu addItemWithTitle:@"Show Conversations" action:@selector(showConversations:) keyEquivalent:@""];
    NSMutableArray<NSMenuItem *> *items = [NSMutableArray arrayWithObjects:iShow, iWeb, iBrowser, iConv, nil];
    if (findCompanionApp(@"The Office Ultra.app")) {
        [items addObject:[menu addItemWithTitle:@"Open Office Ultra (0 Node)" action:@selector(openUltraDesktop:) keyEquivalent:@""]];
    }
    NSMenuItem *iNight = [menu addItemWithTitle:@"Toggle Day / Night (Native)" action:@selector(toggleNativeNight:) keyEquivalent:@"n"];
    NSMenuItem *iHide = [menu addItemWithTitle:@"Hide Office" action:@selector(hideOffice:) keyEquivalent:@"w"];
    NSMenuItem *iReload = [menu addItemWithTitle:@"Reload Office" action:@selector(reloadOffice:) keyEquivalent:@"r"];
    [menu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *iAlerts = [menu addItemWithTitle:@"Notify When Agents Need Me" action:@selector(toggleAlerts:) keyEquivalent:@""];
    [menu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *iCheckUpdates = [menu addItemWithTitle:@"Check for Updates…" action:@selector(checkForUpdates:) keyEquivalent:@""];
    NSMenuItem *iAutoUpdates = [menu addItemWithTitle:@"Check for Updates Automatically" action:@selector(toggleAutoCheckUpdates:) keyEquivalent:@""];
    [menu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *iQuit = [menu addItemWithTitle:@"Quit The Office" action:@selector(quitOffice:) keyEquivalent:@"q"];
    [items addObjectsFromArray:@[iNight, iHide, iReload, iAlerts, iCheckUpdates, iAutoUpdates, iQuit]];
    for (NSMenuItem *item in items) item.target = self;
    _status.menu = menu;
    _nativeNight = YES;

    NSArray<NSString *> *args = [NSProcessInfo processInfo].arguments;
    NSUInteger vi = [args indexOfObject:@"--native-view"];
    if (vi != NSNotFound && vi + 1 < args.count && isValidCGView(args[vi + 1])) _cgViewName = args[vi + 1];
    NSUInteger ti = [args indexOfObject:@"--native-theme"];
    if (ti != NSNotFound && ti + 1 < args.count && isValidCGTheme(args[ti + 1])) _cgTheme = args[ti + 1];
    if ([args containsObject:@"--native-sample"]) _cgSample = YES;
    if ([args containsObject:@"--webview"]) {
        [self showOffice:nil];
    } else if ([args containsObject:@"--native"]) {
        [self showNativePixelOffice:nil];
    } else if (![args containsObject:@"--menu-only"]) {
        [self showDefaultOffice:nil];
    }

    NSUserDefaults *defs = [NSUserDefaults standardUserDefaults];
    if ([args containsObject:@"--enable-notifications"]) {
        [self startAlertsRequestingPermission:YES explainDenial:NO];
    } else if ([defs boolForKey:kNotifyPreference] || [defs boolForKey:kPendingPermission]) {
        [self startAlertsRequestingPermission:NO explainDenial:NO];
    }

    /* Opt-in only: zero network bytes and zero Node spawns unless explicitly enabled by user. */
    if ([defs boolForKey:kAutoCheckUpdatesPreference]) {
        __weak OfficeApp *weakSelf = self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 5LL * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            OfficeApp *s = weakSelf;
            if (s && !s->_stopping) [s runUpdateCheckSilent:YES];
        });
    }

    [self connectAttentionSoon:0];
}

/* ---- Lazy UserNotifications ---- */
- (id<OfficeUNCenter>)notificationCenter {
    if (_unCenter) return _unCenter;
    if (!ensureUserNotificationsLoaded()) return nil;
    Class cls = NSClassFromString(@"UNUserNotificationCenter");
    _unCenter = [cls currentNotificationCenter];
    _unCenter.delegate = self;
    return _unCenter;
}

- (void)stopAlerts {
    _authorizing = NO;
    _alertsEnabled = NO;
    [_unCenter removeAllDeliveredNotifications];
}

- (void)startAlertsRequestingPermission:(BOOL)request explainDenial:(BOOL)explainDenial {
    if (_authorizing) return;
    id<OfficeUNCenter> center = [self notificationCenter];
    if (!center) return;
    _authorizing = YES;
    NSUserDefaults *defs = [NSUserDefaults standardUserDefaults];
    if (request) [defs setBool:YES forKey:kPendingPermission];

    __weak OfficeApp *weakSelf = self;
    void (^checkSettings)(void) = ^{
        [center getNotificationSettingsWithCompletionHandler:^(id<OfficeUNSettings> settings) {
            dispatch_async(dispatch_get_main_queue(), ^{
                OfficeApp *s = weakSelf;
                if (!s || !s->_authorizing) return;
                if (settings.authorizationStatus == kUNAuthStatusNotDetermined) {
                    s->_authorizing = NO;
                    return;
                }
                [defs removeObjectForKey:kPendingPermission];
                if (settings.authorizationStatus != kUNAuthStatusAuthorized) {
                    [defs setBool:NO forKey:kNotifyPreference];
                    [s stopAlerts];
                    if (explainDenial) {
                        NSAlert *alert = [[NSAlert alloc] init];
                        alert.messageText = @"The Office can’t send notifications";
                        alert.informativeText = @"Allow notifications for The Office in System Settings → Notifications, then try again.";
                        [alert runModal];
                    }
                    return;
                }
                [defs setBool:YES forKey:kNotifyPreference];
                [center removeAllDeliveredNotifications];
                s->_alertsEnabled = YES;
                s->_authorizing = NO;
            });
        }];
    };

    if (request) {
        [center requestAuthorizationWithOptions:kUNAuthOptionAlert completionHandler:^(BOOL granted, NSError *err) {
            (void)granted; (void)err;
            checkSettings();
        }];
    } else {
        checkSettings();
    }
}

- (void)notifyArrivals:(NSArray<WaitingDeskObj *> *)arrivals resolved:(NSArray<NSString *> *)resolved {
    id<OfficeUNCenter> center = [self notificationCenter];
    if (!center) return;
    if (resolved.count > 0) [center removeDeliveredNotificationsWithIdentifiers:resolved];
    if (arrivals.count == 0) return;

    __weak OfficeApp *weakSelf = self;
    [center getNotificationSettingsWithCompletionHandler:^(id<OfficeUNSettings> settings) {
        dispatch_async(dispatch_get_main_queue(), ^{
            OfficeApp *s = weakSelf;
            if (!s || !s->_alertsEnabled || s->_stopping) return;
            if (settings.authorizationStatus != kUNAuthStatusAuthorized) {
                [[NSUserDefaults standardUserDefaults] setBool:NO forKey:kNotifyPreference];
                [s stopAlerts];
                return;
            }
            Class contentCls = NSClassFromString(@"UNMutableNotificationContent");
            Class reqCls = NSClassFromString(@"UNNotificationRequest");
            for (WaitingDeskObj *desk in arrivals) {
                if (!s->_alertsEnabled || s->_stopping) return;
                id<OfficeUNContent> content = [[contentCls alloc] init];
                content.title = [NSString stringWithFormat:@"%@ needs your input", desk.label];
                content.body = desk.openable ? @"Click to open the conversation." : @"Click to show The Office.";
                id req = [reqCls requestWithIdentifier:desk.key content:content trigger:nil];
                [center addNotificationRequest:req withCompletionHandler:nil];
            }
        });
    }];
}

- (void)userNotificationCenter:(id)center willPresentNotification:(id)notification withCompletionHandler:(void (^)(NSUInteger))completionHandler {
    (void)center; (void)notification;
    completionHandler(kUNPresentBanner | kUNPresentList);
}

- (void)userNotificationCenter:(id)center didReceiveNotificationResponse:(id<OfficeUNResponse>)response withCompletionHandler:(void (^)(void))completionHandler {
    (void)center;
    NSString *actionId = response.actionIdentifier;
    NSString *identifier = response.notification.request.identifier;
    if (gUNDefaultAction && [actionId isEqualToString:gUNDefaultAction] && identifier.length > 0) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self openConversationForKey:identifier completion:completionHandler];
        });
    } else {
        completionHandler();
    }
}

- (void)openConversationForKey:(NSString *)key completion:(void (^)(void))completion {
    WaitingDeskObj *desk = _waiting[key];
    if (desk && desk.openable && _hasAttentionServer) {
        OfficeDashboardInfo srv = _attentionServer;
        NSData *body = [NSJSONSerialization dataWithJSONObject:@{@"key": key} options:0 error:nil];
        if (body) {
            __weak OfficeApp *weakSelf = self;
            dispatch_async(_netQueue, ^{
                BOOL ok = office_post_conversation_http(srv.port, srv.token, (const char *)body.bytes, body.length);
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (!ok) [weakSelf showConversations:nil];
                    completion();
                });
            });
            return;
        }
    }
    [self showConversations:nil];
    completion();
}

/* ---- Dashboard discovery & loopback SSE ---- */
- (void)resolveDashboard:(void (^)(BOOL ok, OfficeDashboardInfo info))completion {
    if (_hasServer) {
        completion(YES, _dashboard);
        return;
    }
    [_dashWaiters addObject:[completion copy]];
    if (_launching) return;
    _launching = YES;
    dispatch_async(_netQueue, ^{
        OfficeDashboardInfo info;
        memset(&info, 0, sizeof(info));
        pid_t daemonPid = -1;
        BOOL ok = launchDashboard(&info, &daemonPid);
        dispatch_async(dispatch_get_main_queue(), ^{
            if (daemonPid > 0) [self attachDaemonReaper:daemonPid];
            self->_launching = NO;
            self->_hasServer = ok;
            if (ok) self->_dashboard = info;
            NSArray *waiters = [self->_dashWaiters copy];
            [self->_dashWaiters removeAllObjects];
            for (void (^cb)(BOOL, OfficeDashboardInfo) in waiters) cb(ok, info);
        });
    });
}

- (void)cancelRetryTimer {
    if (_retryTimer) {
        dispatch_source_cancel(_retryTimer);
        _retryTimer = nil;
    }
}

- (void)closeStreamOnly {
    if (_readSource) {
        dispatch_source_cancel(_readSource);
        _readSource = nil;
        /* fd is closed in cancel handler */
        _sseFd = -1;
    } else if (_sseFd >= 0) {
        close(_sseFd);
        _sseFd = -1;
    }
    _connected = NO;
}

- (void)scheduleReconnect {
    if (_stopping) return;
    [self cancelRetryTimer];
    uint32_t delay = _backoffSec;
    _backoffSec = delay * 2 > 60 ? 60 : delay * 2;
    _retryTimer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(_retryTimer, dispatch_time(DISPATCH_TIME_NOW, (int64_t)delay * 1000000000LL), DISPATCH_TIME_FOREVER, 250000000LL);
    __weak OfficeApp *weakSelf = self;
    dispatch_source_set_event_handler(_retryTimer, ^{
        OfficeApp *s = weakSelf;
        if (!s) return;
        [s cancelRetryTimer];
        [s connectAttention];
    });
    dispatch_resume(_retryTimer);
}

- (void)handleStreamDisconnectedForGen:(uint64_t)gen {
    if (_stopping || gen != _connGen) return;
    [self closeStreamOnly];
    _hasServer = NO;
    OfficeHeadcount offline = { OFFICE_STATE_OFFLINE, 0 };
    [self showHeadcount:offline menuOpened:NO];
    [self scheduleReconnect];
}

- (void)connectAttentionSoon:(uint64_t)delayNs {
    if (delayNs == 0) {
        [self connectAttention];
        return;
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)delayNs), dispatch_get_main_queue(), ^{
        [self connectAttention];
    });
}

- (void)connectAttention {
    if (_stopping || _connected) return;
    _connGen++;
    uint64_t gen = _connGen;
    __weak OfficeApp *weakSelf = self;
    [self resolveDashboard:^(BOOL ok, OfficeDashboardInfo info) {
        OfficeApp *s = weakSelf;
        if (!s || s->_stopping || gen != s->_connGen) return;
        if (!ok) {
            [s handleStreamDisconnectedForGen:gen];
            return;
        }
        dispatch_async(s->_netQueue, ^{
            int fd = office_loopback_connect(info.port, false, 8);
            if (fd < 0) {
                dispatch_async(dispatch_get_main_queue(), ^{ [s handleStreamDisconnectedForGen:gen]; });
                return;
            }
            char req[256];
            int n = snprintf(req, sizeof(req),
                "GET /attention?token=%s HTTP/1.1\r\nHost: 127.0.0.1:%u\r\nAccept: text/event-stream\r\nConnection: close\r\n\r\n",
                info.token, (unsigned)info.port);
            if (n <= 0 || (size_t)n >= sizeof(req) || !office_send_all(fd, (const uint8_t *)req, (size_t)n)) {
                close(fd);
                dispatch_async(dispatch_get_main_queue(), ^{ [s handleStreamDisconnectedForGen:gen]; });
                return;
            }
            int flags = fcntl(fd, F_GETFL, 0);
            if (flags < 0 || fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0) {
                close(fd);
                dispatch_async(dispatch_get_main_queue(), ^{ [s handleStreamDisconnectedForGen:gen]; });
                return;
            }
            /* Disable recv timeout once streaming SSE (silent when idle). */
            struct timeval zero = { 0, 0 };
            (void)setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &zero, sizeof(zero));

            dispatch_async(dispatch_get_main_queue(), ^{
                OfficeApp *sm = weakSelf;
                if (!sm || sm->_stopping || gen != sm->_connGen) {
                    close(fd);
                    return;
                }
                [sm closeStreamOnly];
                sm->_sseFd = fd;
                sm->_connected = YES;
                if (!sm->_nativeMode && sm->_window && [sm isWindowShown] && !sm->_opening && (sm->_webPort != info.port || !sm->_loadedPage)) {
                    [sm unloadWebView];
                    [sm openIfNeeded];
                }
                OfficeSseConn *conn = (OfficeSseConn *)calloc(1, sizeof(OfficeSseConn));
                if (!conn) {
                    close(fd);
                    [sm handleStreamDisconnectedForGen:gen];
                    return;
                }
                conn->gen = gen;
                conn->srv = info;
                conn->owner = sm;
                office_sse_init(&conn->parser, onSseLineTrampoline, conn);
                dispatch_source_t src = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, (uintptr_t)fd, 0, sm->_netQueue);
                sm->_readSource = src;
                dispatch_source_set_cancel_handler(src, ^{
                    office_sse_free(&conn->parser);
                    free(conn);
                    close(fd);
                });
                dispatch_source_set_event_handler(src, ^{
                    uint8_t buf[4096];
                    for (;;) {
                        ssize_t r = recv(fd, buf, sizeof(buf), 0);
                        if (r > 0) {
                            if (!office_sse_feed(&conn->parser, buf, (size_t)r)) {
                                dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf handleStreamDisconnectedForGen:gen]; });
                                return;
                            }
                            continue;
                        }
                        if (r < 0 && errno == EINTR) continue;
                        if (r < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return;
                        dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf handleStreamDisconnectedForGen:gen]; });
                        return;
                    }
                });
                dispatch_resume(src);
            });
        });
    }];
}

- (void)handleSsePayload:(NSData *)payload fromServer:(OfficeDashboardInfo)srv generation:(uint64_t)gen {
    if (_stopping || gen != _connGen) return;
    id json = [NSJSONSerialization JSONObjectWithData:payload options:0 error:nil];
    if (![json isKindOfClass:[NSArray class]]) return;

    BOOL sameServer = _hasAttentionServer && _attentionServer.port == srv.port &&
                      strcmp(_attentionServer.token, srv.token) == 0;
    NSMutableDictionary<NSString *, WaitingDeskObj *> *current = [NSMutableDictionary dictionary];
    NSMutableArray<WaitingDeskObj *> *arrivals = [NSMutableArray array];

    for (id item in (NSArray *)json) {
        if (![item isKindOfClass:[NSDictionary class]]) return;
        NSDictionary *dict = item;
        NSString *key = dict[@"key"];
        NSString *agent = dict[@"agent"];
        NSNumber *openable = dict[@"openable"];
        if (![key isKindOfClass:[NSString class]] || ![agent isKindOfClass:[NSString class]] || ![openable isKindOfClass:[NSNumber class]]) return;
        if (current[key]) continue;
        WaitingDeskObj *desk = [[WaitingDeskObj alloc] init];
        desk.key = key;
        desk.label = @(office_fixed_agent_label(agent.UTF8String));
        desk.openable = openable.boolValue;
        current[key] = desk;
        if (sameServer && !_waiting[key]) [arrivals addObject:desk];
    }

    NSMutableArray<NSString *> *resolved = [NSMutableArray array];
    for (NSString *oldKey in _waiting) {
        if (!sameServer || !current[oldKey]) [resolved addObject:oldKey];
    }
    _waiting = current;
    _attentionServer = srv;
    _hasAttentionServer = YES;
    _backoffSec = 2;

    OfficeHeadcount live = { OFFICE_STATE_LIVE, (int)_waiting.count };
    [self showHeadcount:live menuOpened:NO];
    if (_pixelView) {
        [self refreshNativeStatusIfNeeded];
        _pixelView.counts = [self buildNativeCounts];
        [_pixelView refreshFrame];
    }
    if (_cgView && !_cgSample && [self isWindowShown]) {
        [self fetchAndRenderNativeFacts];
    }
    if (_alertsEnabled) [self notifyArrivals:arrivals resolved:resolved];
}

- (void)refreshNativeStatusIfNeeded {
    if (!_pixelView || ![self isWindowShown] || !_hasAttentionServer || _fetchingCounts) return;
    if ([[NSProcessInfo processInfo].arguments containsObject:@"--native-sample"]) return;
    _fetchingCounts = YES;
    OfficeDashboardInfo srv = _attentionServer;
    __weak OfficeApp *weakSelf = self;
    dispatch_async(_netQueue, ^{
        struct { OfficeDeskBrief items[10]; } desks;
        memset(&desks, 0, sizeof(desks));
        int total = 0, working = 0, asking = 0, idle = 0;
        int nDesks = office_get_facts_http(srv.port, srv.token, desks.items, &total, &working, &asking, &idle);
        OfficeStatusSummary summary;
        memset(&summary, 0, sizeof(summary));
        BOOL gotStatus = NO;
        if (nDesks > 0) {
            summary.desks = total;
            summary.working = working;
            summary.asking = asking;
            summary.idle = idle;
            gotStatus = YES;
        } else {
            gotStatus = office_get_status_http(srv.port, srv.token, &summary);
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            OfficeApp *s = weakSelf;
            if (!s) return;
            s->_fetchingCounts = NO;
            if (nDesks > 0) {
                memcpy(s->_liveDesks, desks.items, sizeof(desks.items));
                s->_liveDeskCount = nDesks;
                s->_hasLiveDesks = YES;
            }
            if (gotStatus) {
                s->_liveCounts = summary;
                s->_hasLiveCounts = YES;
            }
            if ((nDesks > 0 || gotStatus) && s->_pixelView && [s isWindowShown]) {
                s->_pixelView.counts = [s buildNativeCounts];
                [s->_pixelView refreshFrame];
            }
        });
    });
}

/* ---- Window & lazy WebKit ---- */
- (BOOL)isWindowShown {
    if (!_window || !_window.visible || _window.miniaturized || NSApp.hidden) return NO;
    return (_window.occlusionState & NSWindowOcclusionStateVisible) != 0;
}

- (BOOL)shouldAnimateCG {
    return _cgView && _jsc && [self isWindowShown] && NSApp.active;
}

static uint8_t speciesForAgent(const char *agent) {
    if (!agent) return 0;
    if (strcmp(agent, "codex") == 0) return 1;
    if (strcmp(agent, "gemini") == 0) return 2;
    if (strcmp(agent, "cursor") == 0) return 3;
    if (strcmp(agent, "kimi") == 0) return 4;
    if (strcmp(agent, "grok") == 0) return 5;
    if (strcmp(agent, "antigravity") == 0) return 6;
    return 0;
}

- (void)makeWindowIfNeeded {
    if (_window) return;
    NSMenu *main = [[NSMenu alloc] init];
    NSMenuItem *root = [main addItemWithTitle:@"The Office" action:nil keyEquivalent:@""];
    root.submenu = [_status.menu copy];
    NSApp.mainMenu = main;
    _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 740, 720)
                                          styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                            backing:NSBackingStoreBuffered
                                              defer:YES];
    _window.title = @"The Office";
    _window.delegate = self;
    _window.contentMinSize = NSMakeSize(360, 300);
    [_window center];
}

- (void)showMessage:(NSString *)text {
    NSTextField *label = [NSTextField wrappingLabelWithString:text];
    label.alignment = NSTextAlignmentCenter;
    _window.contentView = label;
}

- (OfficeSceneCounts)buildNativeCounts {
    OfficeSceneCounts c;
    memset(&c, 0, sizeof(c));
    BOOL sample = [[NSProcessInfo processInfo].arguments containsObject:@"--native-sample"];
    int i = 0;
    for (NSString *k in _waiting) {
        if (i >= 8) break;
        WaitingDeskObj *d = _waiting[k];
        NSString *lower = d.label.lowercaseString;
        c.agent_colors[i] = office_agent_rgb(lower.UTF8String);
        c.agent_states[i] = 2; /* asking */
        strncpy(c.agent_names[i], d.label.UTF8String, sizeof(c.agent_names[i]) - 1);
        i++;
    }
    if (!sample && _hasLiveDesks && _liveDeskCount > 0) {
        int lim = _liveDeskCount > 10 ? 10 : _liveDeskCount;
        for (int k = 0; k < lim; k++) {
            c.agent_colors[k] = office_agent_rgb(_liveDesks[k].agent);
            c.agent_states[k] = _liveDesks[k].state;
            c.agent_species[k] = speciesForAgent(_liveDesks[k].agent);
        }
        c.total = _hasLiveCounts ? _liveCounts.desks : lim;
        c.asking = _hasLiveCounts ? _liveCounts.asking : (int)_waiting.count;
        c.working = _hasLiveCounts ? _liveCounts.working : 0;
        c.idle = _hasLiveCounts ? _liveCounts.idle : 0;
        c.agent_count = lim;
        return c;
    }
    if (!sample && _hasLiveCounts) {
        static const char *const kPalette[6] = { "claude", "codex", "antigravity", "cursor", "gemini", "grok" };
        int target = _liveCounts.desks > 10 ? 10 : _liveCounts.desks;
        int workRem = _liveCounts.working;
        for (int k = 0; i < target && k < 6; k++) {
            c.agent_colors[i] = office_agent_rgb(kPalette[k]);
            c.agent_species[i] = speciesForAgent(kPalette[k]);
            c.agent_states[i] = workRem > 0 ? 1 : 0;
            if (workRem > 0) workRem--;
            i++;
        }
        c.total = _liveCounts.desks;
        c.asking = _liveCounts.asking > 0 ? _liveCounts.asking : (int)_waiting.count;
        c.working = _liveCounts.working;
        c.idle = _liveCounts.idle;
        c.agent_count = i;
        return c;
    }
    /* Show representative crew when in sample mode or before first /facts reply. */
    if (i == 0) {
        static const char *const kSampleAgents[6] = { "claude", "codex", "antigravity", "cursor", "gemini", "grok" };
        static const uint8_t kSampleStates[6] = { 1, 2, 1, 3, 4, 0 };
        int demo = sample ? 6 : 4;
        for (int k = 0; k < demo && i < 10; k++) {
            c.agent_colors[i] = office_agent_rgb(kSampleAgents[k]);
            c.agent_species[i] = speciesForAgent(kSampleAgents[k]);
            c.agent_states[i] = sample ? kSampleStates[k] : (k < 3 ? 1 : 0);
            i++;
        }
        c.total = demo;
        c.agent_count = i;
        if (sample) {
            c.asking = 1;
            c.working = 2;
            c.idle = 2;
        } else if (_hasHeadcount && _headcount.kind == OFFICE_STATE_LIVE) {
            c.working = 3;
            c.idle = 1;
        }
        return c;
    }
    c.asking = (int)_waiting.count;
    c.total = c.asking;
    c.agent_count = i;
    return c;
}

- (void)stopPixelTimer {
    if (_pixelTimer) {
        dispatch_source_cancel(_pixelTimer);
        _pixelTimer = nil;
    }
    if (_cgTimer) {
        dispatch_source_cancel(_cgTimer);
        _cgTimer = nil;
    }
}

- (void)startPixelTimerIfVisible {
    [self stopPixelTimer];
    if (!_pixelView || ![self isWindowShown]) return;
    BOOL reduce = [NSWorkspace sharedWorkspace].accessibilityDisplayShouldReduceMotion ||
                  [NSProcessInfo processInfo].lowPowerModeEnabled;
    _pixelView.staticOnly = reduce;
    _pixelView.counts = [self buildNativeCounts];
    _pixelView.night = _nativeNight;
    [_pixelView refreshFrame];
    if (reduce) return;
    _pixelTimer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(_pixelTimer, dispatch_time(DISPATCH_TIME_NOW, 250000000LL), 250000000LL, 30000000LL);
    __weak OfficeApp *weakSelf = self;
    dispatch_source_set_event_handler(_pixelTimer, ^{
        OfficeApp *s = weakSelf;
        if (!s || !s->_pixelView || ![s isWindowShown]) { [s stopPixelTimer]; return; }
        s->_pixelView.tick = s->_pixelView.tick + 1;
        s->_pixelView.counts = [s buildNativeCounts];
        [s->_pixelView refreshFrame];
    });
    dispatch_resume(_pixelTimer);
}

- (void)unloadWebView {
    [self stopPixelTimer];
    _pixelView = nil;
    if (_cgView) {
        [_cgView releaseBuffers];
        _cgView.delegate = nil;
        _cgView = nil;
    }
    _cgScroll = nil;
    if (_jsc) {
        [_jsc shutdownAndGC];
        _jsc = nil;
    }
    if (!_window) return;
    _loadedPage = nil;
    NSView *view = _window.contentView;
    Class wkClass = gWebKitLoaded ? NSClassFromString(@"WKWebView") : nil;
    if (wkClass && [view isKindOfClass:wkClass]) {
        id<OfficeWKWebView> web = (id<OfficeWKWebView>)view;
        [web stopLoading];
        [web.configuration.userContentController removeAllUserScripts];
        web.navigationDelegate = nil;
        [view removeFromSuperview];
    }
    _window.contentView = nil;
    _webPort = 0;
}

- (void)releaseWindowCompletely {
    [self unloadWebView];
    if (_window) {
        [_window orderOut:nil];
        _window.delegate = nil;
        _window = nil;
    }
    NSApp.mainMenu = nil;
}

- (void)openConversationsInWeb:(id<OfficeWKWebView>)web {
    if (!_wantsConversations || (id)web != _window.contentView) return;
    _wantsConversations = NO;
    [web evaluateJavaScript:@"window.showOfficeConversations?.()" completionHandler:nil];
}

- (void)openIfNeeded {
    if (!_window || ![self isWindowShown] || _opening) return;
    Class wkClass = gWebKitLoaded ? NSClassFromString(@"WKWebView") : nil;
    if (wkClass && [_window.contentView isKindOfClass:wkClass]) return;
    _opening = YES;
    [self showMessage:@"Opening The Office…"];
    __weak OfficeApp *weakSelf = self;
    [self resolveDashboard:^(BOOL ok, OfficeDashboardInfo info) {
        OfficeApp *s = weakSelf;
        if (!s) return;
        s->_opening = NO;
        if (![s isWindowShown]) return;
        if (!ok || info.port == 0) {
            [s showMessage:@"Could not start the dashboard. Choose Reload Office to try again."];
            return;
        }
        if (!ensureWebKitLoaded()) {
            [s showMessage:@"Could not load WebKit."];
            return;
        }
        s->_webPort = info.port;
        Class cfgCls = NSClassFromString(@"WKWebViewConfiguration");
        Class storeCls = NSClassFromString(@"WKWebsiteDataStore");
        Class scriptCls = NSClassFromString(@"WKUserScript");
        Class viewCls = NSClassFromString(@"WKWebView");
        id<OfficeWKWebViewConfig> config = [[cfgCls alloc] init];
        config.websiteDataStore = [storeCls nonPersistentDataStore];
        id userScript = [[scriptCls alloc] initWithSource:@"document.getElementById('stop')?.remove()"
                                            injectionTime:kWKScriptAtDocumentEnd
                                         forMainFrameOnly:YES];
        [config.userContentController addUserScript:userScript];
        id<OfficeWKWebView> web = [[viewCls alloc] initWithFrame:NSZeroRect configuration:config];
        web.navigationDelegate = s;
        s->_window.contentView = (NSView *)web;
        NSURL *url = [NSURL URLWithString:@(info.url)];
        [web loadRequest:[NSURLRequest requestWithURL:url]];
    }];
}

- (NSArray<NSDictionary *> *)nativeTabKeys {
    return @[
        @{@"id": @"live", @"label": @"Live", @"short": @"Live", @"icon": @"live", @"isOn": @([_cgViewName isEqualToString:@"live"])},
        @{@"id": @"today", @"label": @"Today", @"short": @"Today", @"icon": @"today", @"isOn": @([_cgViewName isEqualToString:@"today"])},
        @{@"id": @"week", @"label": @"Week", @"short": @"Week", @"icon": @"week", @"isOn": @([_cgViewName isEqualToString:@"week"])},
        @{@"id": @"month", @"label": @"Month", @"short": @"Month", @"icon": @"month", @"isOn": @([_cgViewName isEqualToString:@"month"])},
        @{@"id": @"work", @"label": @"What they did", @"short": @"Work", @"icon": @"work", @"isOn": @([_cgViewName isEqualToString:@"work"])},
        @{@"id": @"timelapse", @"label": @"Timelapse", @"short": @"Lapse", @"icon": @"timelapse", @"isOn": @([_cgViewName isEqualToString:@"timelapse"])},
        @{@"id": @"quiet", @"label": @"Quiet", @"short": @"Quiet", @"icon": @"quiet", @"isSwitch": @YES, @"isOn": @(_cgQuiet), @"isHidden": @(![_cgViewName isEqualToString:@"live"])},
        @{@"id": @"zoom", @"label": @"Zoom", @"short": @"Zoom", @"icon": @"zoom", @"isSwitch": @YES, @"isOn": @(_cgZoom)},
    ];
}

- (NSString *)nativeUnitForView:(NSString *)v {
    if ([v isEqualToString:@"today"]) return @"day";
    if ([v isEqualToString:@"week"] || [v isEqualToString:@"work"]) return @"week";
    if ([v isEqualToString:@"month"]) return @"month";
    return nil;
}

- (void)renderNativeJSCFrame {
    if (!_jsc || !_cgView || !_cgScroll) return;
    CGFloat vw = _cgScroll.contentSize.width > 360 ? _cgScroll.contentSize.width : 1020.0;
    NSString *unit = [self nativeUnitForView:_cgViewName];
    BOOL isLapse = [_cgViewName isEqualToString:@"timelapse"];
    BOOL hasStrip = (unit != nil);
    id tabDeck = [_jsc renderDeckBinaryWithParams:@{
        @"kind": @"menu",
        @"width": @(vw),
        @"keys": [self nativeTabKeys],
        @"joined": @(isLapse || hasStrip),
        @"under": @NO,
    }];
    id lapseDeck = isLapse ? [_jsc renderDeckBinaryWithParams:@{
        @"kind": @"menu",
        @"width": @(vw),
        @"keys": @[
            @{@"id": @"yesterday", @"label": @"Yesterday", @"short": @"Yesterday", @"icon": @"yesterday", @"isOn": @([_cgRange isEqualToString:@"yesterday"]), @"isRepeatable": @YES},
            @{@"id": @"week", @"label": @"Week", @"short": @"Week", @"icon": @"week", @"isOn": @([_cgRange isEqualToString:@"week"]), @"isRepeatable": @YES},
            @{@"id": @"month", @"label": @"Month", @"short": @"Month", @"icon": @"month", @"isOn": @([_cgRange isEqualToString:@"month"]), @"isRepeatable": @YES},
        ],
        @"joined": @NO,
        @"under": @YES,
    }] : nil;
    NSString *tday = [_jsc todayDate] ?: @"2026-10-26";
    id stripDeck = hasStrip ? [_jsc renderDeckBinaryWithParams:@{
        @"kind": @"period",
        @"width": @(vw),
        @"unit": unit,
        @"back": @(_cgBack),
        @"today": tday,
        @"busy": @NO,
        @"joined": @YES,
    }] : nil;
    CGFloat sceneW = MIN(1088.0, MAX(360.0, vw - 20.0));
    id scene = [_jsc renderSceneBinaryWithParams:@{
        @"view": _cgViewName,
        @"width": @(sceneW),
        @"scale": @(_cgZoom ? 2.5 : 2),
        @"quiet": @(_cgQuiet),
        @"theme": _cgTheme,
        @"unit": unit ?: @"",
        @"back": @(_cgBack),
    } atTime:_cgTime];
    [_cgView applyBinaryTabDeck:tabDeck lapseDeck:lapseDeck stripDeck:stripDeck sceneValue:scene withJSC:_jsc atWidth:vw];
    [_jsc releaseTransient];
    NSString *modeLabel = _cgSample ? @"Sample" : @"Live";
    _window.title = [NSString stringWithFormat:@"The Office — %@ · %@ (Native CG · 0 WebKit)", _cgViewName.capitalizedString, modeLabel];
    [self startCGTimerIfVisible];
}

- (void)startCGTimerIfVisible {
    if (_cgTimer) { dispatch_source_cancel(_cgTimer); _cgTimer = nil; }
    if (![self shouldAnimateCG]) return;
    BOOL reduce = [NSWorkspace sharedWorkspace].accessibilityDisplayShouldReduceMotion ||
                  [NSProcessInfo processInfo].lowPowerModeEnabled;
    if (reduce) return;
    _cgTimer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(_cgTimer, dispatch_time(DISPATCH_TIME_NOW, 500000000LL), 500000000LL, 50000000LL);
    __weak OfficeApp *weakSelf = self;
    dispatch_source_set_event_handler(_cgTimer, ^{
        OfficeApp *s = weakSelf;
        if (!s || ![s shouldAnimateCG]) {
            if (s && s->_cgTimer) { dispatch_source_cancel(s->_cgTimer); s->_cgTimer = nil; }
            return;
        }
        @autoreleasepool {
            s->_cgTime += 0.5;
            id beat = [s->_jsc stepSceneBinaryAtTime:s->_cgTime];
            if (beat) [s->_cgView applyBinaryBeat:beat withJSC:s->_jsc];
        }
    });
    dispatch_resume(_cgTimer);
}

- (void)fetchAndRenderNativeFacts {
    if (!_jsc || !_cgView || _cgFetchingFacts) return;
    if (_cgSample) {
        NSBundle *bundle = [NSBundle mainBundle];
        NSString *samplePath = [bundle pathForResource:@"sample-facts" ofType:@"json"];
        if (!samplePath) {
            NSString *script = [bundle objectForInfoDictionaryKey:@"OfficeDashboard"];
            if ([script isKindOfClass:[NSString class]] && [script hasPrefix:@"/"]) {
                NSString *root = [[[script stringByDeletingLastPathComponent] stringByDeletingLastPathComponent] stringByDeletingLastPathComponent];
                samplePath = [root stringByAppendingPathComponent:@"test/fixtures/facts-sample.json"];
            }
        }
        NSString *json = samplePath ? [NSString stringWithContentsOfFile:samplePath encoding:NSUTF8StringEncoding error:nil] : nil;
        if (json && [_jsc setFactsJSON:json]) [self renderNativeJSCFrame];
        return;
    }
    if (!_hasAttentionServer) {
        __weak OfficeApp *weakSelf = self;
        [self resolveDashboard:^(BOOL ok, OfficeDashboardInfo info) {
            OfficeApp *s = weakSelf;
            if (ok && s) {
                s->_attentionServer = info;
                s->_hasAttentionServer = YES;
                [s fetchAndRenderNativeFacts];
            }
        }];
        return;
    }
    _cgFetchingFacts = YES;
    OfficeDashboardInfo srv = _attentionServer;
    NSString *v = _cgViewName ?: @"live";
    NSString *r = _cgRange ?: @"week";
    int b = _cgBack;
    __weak OfficeApp *weakSelf = self;
    dispatch_async(_netQueue, ^{
        char path[256];
        snprintf(path, sizeof(path), "/facts?view=%s&range=%s&back=%d&token=%s",
                 v.UTF8String, r.UTF8String, b, srv.token);
        size_t flen = 0;
        char *body = office_get_loopback_body_http(srv.port, path, 4u * 1024u * 1024u, &flen);
        NSString *factsStr = (body && flen > 0) ? [[NSString alloc] initWithBytes:body length:flen encoding:NSUTF8StringEncoding] : nil;
        free(body);
        char cpath[160];
        snprintf(cpath, sizeof(cpath), "/conversations?token=%s", srv.token);
        size_t clen = 0;
        char *cbody = office_get_loopback_body_http(srv.port, cpath, 1024u * 1024u, &clen);
        NSString *convKeysJson = nil;
        if (cbody && clen > 0) {
            id cj = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytesNoCopy:cbody length:clen freeWhenDone:YES] options:0 error:nil];
            if ([cj isKindOfClass:[NSDictionary class]] && [cj[@"keys"] isKindOfClass:[NSDictionary class]]) {
                NSData *kd = [NSJSONSerialization dataWithJSONObject:cj[@"keys"] options:0 error:nil];
                if (kd) convKeysJson = [[NSString alloc] initWithData:kd encoding:NSUTF8StringEncoding];
            }
        } else {
            free(cbody);
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            OfficeApp *s = weakSelf;
            if (!s) return;
            s->_cgFetchingFacts = NO;
            if (!s->_jsc || !s->_cgView) return;
            if (convKeysJson) [s->_jsc setDeskKeysJSON:convKeysJson];
            if (factsStr && [s->_jsc setFactsJSON:factsStr]) [s renderNativeJSCFrame];
        });
    });
}

- (void)officeCGViewDidClickDeck:(NSString *)deckId zoneId:(NSString *)zoneId back:(NSInteger)back {
    BOOL needFacts = NO;
    if ([deckId isEqualToString:@"tabs"]) {
        if ([zoneId isEqualToString:@"quiet"]) _cgQuiet = !_cgQuiet;
        else if ([zoneId isEqualToString:@"zoom"]) _cgZoom = !_cgZoom;
        else if (isValidCGView(zoneId)) { _cgViewName = zoneId; _cgBack = 0; needFacts = !_cgSample; }
        else return;
    } else if ([deckId isEqualToString:@"lapse"]) {
        if (!isValidCGRange(zoneId)) return;
        _cgRange = zoneId;
        needFacts = !_cgSample;
    } else if ([deckId isEqualToString:@"strip"]) {
        _cgBack = (int)MIN(3660, MAX(0, back));
        needFacts = !_cgSample;
    }
    if (needFacts) [self fetchAndRenderNativeFacts];
    else [self renderNativeJSCFrame];
}

- (void)officeCGViewDidClickConversationKey:(NSString *)key {
    if (!key.length || !_hasAttentionServer) return;
    [self openConversationForKey:key completion:^{}];
}

- (void)officeCGViewDidPressKey:(NSString *)key {
    NSArray<NSString *> *views = @[@"live", @"today", @"week", @"month", @"work", @"timelapse"];
    if (key.length == 1) {
        unichar ch = [key characterAtIndex:0];
        if (ch >= '1' && ch <= '6') {
            [self officeCGViewDidClickDeck:@"tabs" zoneId:views[ch - '1'] back:0];
            return;
        }
    }
    if ([key isEqualToString:@"q"] && [_cgViewName isEqualToString:@"live"]) [self officeCGViewDidClickDeck:@"tabs" zoneId:@"quiet" back:0];
    else if ([key isEqualToString:@"z"]) [self officeCGViewDidClickDeck:@"tabs" zoneId:@"zoom" back:0];
    else if ([key isEqualToString:@"t"]) {
        NSArray<NSString *> *themes = @[@"auto", @"classic", @"christmas", @"nye"];
        NSUInteger idx = [themes indexOfObject:_cgTheme];
        _cgTheme = themes[(idx == NSNotFound ? 0 : idx + 1) % themes.count];
        [self renderNativeJSCFrame];
    } else if ([key isEqualToString:@"r"]) {
        [self fetchAndRenderNativeFacts];
    } else if ([key isEqualToString:@"y"] && [_cgViewName isEqualToString:@"timelapse"]) [self officeCGViewDidClickDeck:@"lapse" zoneId:@"yesterday" back:0];
    else if ([key isEqualToString:@"w"] && [_cgViewName isEqualToString:@"timelapse"]) [self officeCGViewDidClickDeck:@"lapse" zoneId:@"week" back:0];
    else if ([key isEqualToString:@"m"] && [_cgViewName isEqualToString:@"timelapse"]) [self officeCGViewDidClickDeck:@"lapse" zoneId:@"month" back:0];
    else if ([key isEqualToString:@"p"] && [self nativeUnitForView:_cgViewName]) [self officeCGViewDidClickDeck:@"strip" zoneId:@"older" back:_cgBack + 1];
    else if ([key isEqualToString:@"n"] && [self nativeUnitForView:_cgViewName]) [self officeCGViewDidClickDeck:@"strip" zoneId:@"newer" back:MAX(0, _cgBack - 1)];
    else if ([key isEqualToString:@"c"] && [self nativeUnitForView:_cgViewName]) [self officeCGViewDidClickDeck:@"strip" zoneId:@"now" back:0];
}

- (void)showNativePixelOffice:(id)sender {
    (void)sender;
    _nativeMode = YES;
    [self unloadWebView];
    [self makeWindowIfNeeded];

    NSString *enginePath = [[NSBundle mainBundle] pathForResource:@"office-engine" ofType:@"js"];
    NSString *err = nil;
    OfficeJSC *jsc = (enginePath && [OfficeJSC isAvailable])
        ? [[OfficeJSC alloc] initWithScriptPath:enginePath error:&err]
        : nil;
    if (jsc) {
        _jsc = jsc;
        NSScrollView *sv = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 1020, 820)];
        sv.hasVerticalScroller = YES;
        sv.hasHorizontalScroller = NO;
        sv.autohidesScrollers = YES;
        sv.drawsBackground = YES;
        sv.backgroundColor = [NSColor colorWithRed:0.098 green:0.098 blue:0.098 alpha:1.0];
        OfficeCGView *cgv = [[OfficeCGView alloc] initWithFrame:NSMakeRect(0, 0, 1020, 820)];
        cgv.delegate = self;
        sv.documentView = cgv;
        _cgScroll = sv;
        _cgView = cgv;
        _window.title = @"The Office (Native CG · 0 WebKit)";
        _window.contentView = sv;
        [_window setContentSize:NSMakeSize(1020, 820)];
        [_window center];
        if (@available(macOS 14.0, *)) [NSApp activate];
        else [NSApp activateIgnoringOtherApps:YES];
        if (_window.miniaturized) [_window deminiaturize:nil];
        [_window makeKeyAndOrderFront:nil];
        [_window makeFirstResponder:cgv];
        [self fetchAndRenderNativeFacts];
        return;
    }

    /* Fallback: pure-C 360x240 OfficeRaster.c if office-engine.js is unavailable. */
    _window.title = @"The Office (Native 2D · 0 WebKit)";
    OfficePixelView *pv = [[OfficePixelView alloc] initWithFrame:NSMakeRect(0, 0, 720, 480)];
    _pixelView = pv;
    _window.contentView = pv;
    [_window setContentSize:NSMakeSize(720, 480)];
    if (@available(macOS 14.0, *)) [NSApp activate];
    else [NSApp activateIgnoringOtherApps:YES];
    if (_window.miniaturized) [_window deminiaturize:nil];
    [_window makeKeyAndOrderFront:nil];
    [self refreshNativeStatusIfNeeded];
    [self startPixelTimerIfVisible];
}

- (void)toggleNativeNight:(id)sender {
    (void)sender;
    _nativeNight = !_nativeNight;
    if (_pixelView) {
        _pixelView.night = _nativeNight;
        [_pixelView refreshFrame];
    }
}

/* ---- Actions & Delegates ---- */
- (void)showDefaultOffice:(id)sender {
    (void)sender;
    if (hasNativeEngineBundle()) [self showNativePixelOffice:nil];
    else [self showOffice:nil];
}

- (void)openInBrowser:(id)sender {
    (void)sender;
    [self resolveDashboard:^(BOOL ok, OfficeDashboardInfo info) {
        if (!ok || info.port == 0) return;
        NSURL *url = [NSURL URLWithString:@(info.url)];
        if (!url || ![url.scheme isEqualToString:@"http"] || ![url.host isEqualToString:@"127.0.0.1"] ||
            url.port.integerValue != (NSInteger)info.port) return;
        [[NSWorkspace sharedWorkspace] openURL:url];
    }];
}

- (void)showOffice:(id)sender {
    (void)sender;
    _nativeMode = NO;
    [self makeWindowIfNeeded];
    _window.title = @"The Office";
    if (@available(macOS 14.0, *)) [NSApp activate];
    else [NSApp activateIgnoringOtherApps:YES];
    if (_window.miniaturized) [_window deminiaturize:nil];
    [_window makeKeyAndOrderFront:nil];
    [self openIfNeeded];
}

- (void)showConversations:(id)sender {
    (void)sender;
    _wantsConversations = YES;
    [self showOffice:nil];
    if (_loadedPage) [self openConversationsInWeb:(id<OfficeWKWebView>)_loadedPage];
}

- (void)hideOffice:(id)sender {
    (void)sender;
    _wantsConversations = NO;
    [self releaseWindowCompletely];
}

- (void)reloadOffice:(id)sender {
    (void)sender;
    BOOL wasNative = _nativeMode;
    if (!_connected) _hasServer = NO;
    [self unloadWebView];
    if (wasNative) [self showNativePixelOffice:nil];
    else [self showOffice:nil];
}

- (void)toggleAlerts:(id)sender {
    (void)sender;
    NSUserDefaults *defs = [NSUserDefaults standardUserDefaults];
    if (!_alertsEnabled) {
        [self startAlertsRequestingPermission:YES explainDenial:YES];
    } else {
        [defs setBool:NO forKey:kNotifyPreference];
        [defs removeObjectForKey:kPendingPermission];
        [self stopAlerts];
    }
}

static NSString *findOfficeCliScript(void) {
    NSBundle *bundle = [NSBundle mainBundle];
    NSFileManager *fm = [NSFileManager defaultManager];
    NSURL *resScript = [[bundle resourceURL] URLByAppendingPathComponent:@"scripts/office.mjs"];
    if ([fm isReadableFileAtPath:resScript.path]) return resScript.path;
    NSString *dashboard = [bundle objectForInfoDictionaryKey:@"OfficeDashboard"];
    if ([dashboard isKindOfClass:[NSString class]] && [dashboard hasPrefix:@"/"]) {
        NSString *sibling = [[dashboard stringByDeletingLastPathComponent] stringByAppendingPathComponent:@"office.mjs"];
        if ([fm isReadableFileAtPath:sibling]) return sibling;
    }
    return nil;
}

static BOOL isAllowedReleaseURL(NSString *urlStr) {
    if (![urlStr isKindOfClass:[NSString class]] || urlStr.length == 0) return NO;
    NSURL *url = [NSURL URLWithString:urlStr];
    if (!url || ![url.scheme.lowercaseString isEqualToString:@"https"]) return NO;
    if (url.user != nil || url.password != nil) return NO;
    NSString *host = url.host.lowercaseString;
    if ([host isEqualToString:@"theoffice.makio.io"] ||
        [host isEqualToString:@"objects.githubusercontent.com"]) {
        return YES;
    }
    if ([host isEqualToString:@"github.com"]) {
        NSString *path = url.path ?: @"";
        return [path hasPrefix:@"/Makio64/theoffice-agents/"];
    }
    return NO;
}

- (void)showUpdateAlertTitle:(NSString *)title message:(NSString *)message releaseURL:(NSString *)releaseURL {
    if (@available(macOS 14.0, *)) [NSApp activate];
    else [NSApp activateIgnoringOtherApps:YES];
    NSAlert *alert = [[NSAlert alloc] init];
    alert.alertStyle = NSAlertStyleInformational;
    alert.messageText = title;
    alert.informativeText = message ?: @"";
    BOOL canOpen = isAllowedReleaseURL(releaseURL);
    if (canOpen) {
        [alert addButtonWithTitle:@"Open Release Page"];
        [alert addButtonWithTitle:@"Later"];
    } else {
        [alert addButtonWithTitle:@"OK"];
    }
    NSModalResponse resp = [alert runModal];
    if (canOpen && resp == NSAlertFirstButtonReturn) {
        NSURL *url = [NSURL URLWithString:releaseURL];
        if (url) [[NSWorkspace sharedWorkspace] openURL:url];
    }
}

- (void)runUpdateCheckSilent:(BOOL)silent {
    if (_checkingUpdates) return;
    NSBundle *bundle = [NSBundle mainBundle];
    NSString *node = [bundle objectForInfoDictionaryKey:@"OfficeNode"];
    NSString *officeScript = findOfficeCliScript();
    NSString *bundleVer = [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
    if (![bundleVer isKindOfClass:[NSString class]] || !bundleVer.length) bundleVer = @"2.1.0";
    if (![node isKindOfClass:[NSString class]] || !node.length || !officeScript.length) {
        if (!silent) {
            [self showUpdateAlertTitle:@"Could not check for updates"
                               message:@"The bundled update checker (office.mjs) or Node.js was not found."
                            releaseURL:nil];
        }
        return;
    }

    _checkingUpdates = YES;
    __weak OfficeApp *weakSelf = self;
    dispatch_async(_netQueue, ^{
        int pipefd[2];
        if (pipe(pipefd) != 0) {
            dispatch_async(dispatch_get_main_queue(), ^{
                OfficeApp *s = weakSelf;
                if (!s) return;
                s->_checkingUpdates = NO;
                if (!silent) [s showUpdateAlertTitle:@"Could not check for updates" message:@"Failed to create output pipe." releaseURL:nil];
            });
            return;
        }
        (void)fcntl(pipefd[0], F_SETFD, FD_CLOEXEC);
        (void)fcntl(pipefd[1], F_SETFD, FD_CLOEXEC);

        posix_spawn_file_actions_t actions;
        posix_spawn_file_actions_init(&actions);
        posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0);
        posix_spawn_file_actions_adddup2(&actions, pipefd[1], STDOUT_FILENO);
        posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0);
        posix_spawn_file_actions_addclose(&actions, pipefd[0]);
        posix_spawn_file_actions_addclose(&actions, pipefd[1]);

        posix_spawnattr_t attr;
        posix_spawnattr_init(&attr);
        posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETPGROUP);
        posix_spawnattr_setpgroup(&attr, 0);

        const char *exec_c = node.fileSystemRepresentation;
        char *argv[] = {
            (char *)exec_c,
            (char *)officeScript.fileSystemRepresentation,
            "update",
            "--check",
            "--json",
            NULL
        };
        pid_t pid = -1;
        int err = posix_spawn(&pid, exec_c, &actions, &attr, argv, environ);
        posix_spawnattr_destroy(&attr);
        posix_spawn_file_actions_destroy(&actions);
        close(pipefd[1]);
        if (err != 0 || pid <= 0) {
            close(pipefd[0]);
            dispatch_async(dispatch_get_main_queue(), ^{
                OfficeApp *s = weakSelf;
                if (!s) return;
                s->_checkingUpdates = NO;
                if (!silent) [s showUpdateAlertTitle:@"Could not check for updates" message:@"Could not launch update checker." releaseURL:nil];
            });
            return;
        }

        NSMutableData *outData = [NSMutableData data];
        uint8_t chunk[4096];
        BOOL timedOut = NO;
        struct pollfd pfd;
        pfd.fd = pipefd[0];
        pfd.events = POLLIN;
        while (outData.length < 65536) {
            int pr = poll(&pfd, 1, 10000);
            if (pr < 0) {
                if (errno == EINTR) continue;
                break;
            }
            if (pr == 0) {
                timedOut = YES;
                break;
            }
            ssize_t n = read(pipefd[0], chunk, sizeof(chunk));
            if (n < 0) {
                if (errno == EINTR) continue;
                break;
            }
            if (n == 0) break;
            [outData appendBytes:chunk length:(NSUInteger)n];
        }
        close(pipefd[0]);

        pid_t reapPid = -1;
        int exitCode = -1;
        if (timedOut) {
            (void)kill(pid, SIGTERM);
            reapPid = pid;
        } else {
            int st = 0;
            while (waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
            if (WIFEXITED(st)) exitCode = WEXITSTATUS(st);
        }

        id parsed = outData.length > 0 ? [NSJSONSerialization JSONObjectWithData:outData options:0 error:nil] : nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            OfficeApp *s = weakSelf;
            if (!s) return;
            if (reapPid > 0) [s attachDaemonReaper:reapPid];
            s->_checkingUpdates = NO;
            if (timedOut) {
                if (!silent) [s showUpdateAlertTitle:@"Could not check for updates" message:@"The update check timed out." releaseURL:nil];
                return;
            }
            if (![parsed isKindOfClass:[NSDictionary class]]) {
                if (!silent) {
                    NSString *msg = exitCode == 0
                        ? @"Received an unexpected response from the update checker."
                        : @"The update checker did not return release details.";
                    [s showUpdateAlertTitle:@"Could not check for updates" message:msg releaseURL:nil];
                }
                return;
            }
            NSDictionary *dict = parsed;
            NSString *errMsg = [dict[@"error"] isKindOfClass:[NSString class]] ? dict[@"error"] : nil;
            if (errMsg.length || ([dict[@"ok"] isKindOfClass:[NSNumber class]] && ![dict[@"ok"] boolValue])) {
                if (!silent) {
                    [s showUpdateAlertTitle:@"Could not check for updates"
                                       message:errMsg.length ? errMsg : @"Release metadata could not be reached."
                                    releaseURL:nil];
                }
                return;
            }
            BOOL available = ([dict[@"updateAvailable"] isKindOfClass:[NSNumber class]] && [dict[@"updateAvailable"] boolValue]) ||
                             ([dict[@"available"] isKindOfClass:[NSNumber class]] && [dict[@"available"] boolValue]);
            NSString *current = [dict[@"current"] isKindOfClass:[NSString class]] ? dict[@"current"] : bundleVer;
            NSString *latest = [dict[@"latest"] isKindOfClass:[NSString class]] ? dict[@"latest"] : current;
            NSString *relURL = [dict[@"release_url"] isKindOfClass:[NSString class]] ? dict[@"release_url"]
                             : ([dict[@"releaseUrl"] isKindOfClass:[NSString class]] ? dict[@"releaseUrl"]
                             : ([dict[@"url"] isKindOfClass:[NSString class]] ? dict[@"url"] : nil));
            NSDictionary *cmds = [dict[@"commands"] isKindOfClass:[NSDictionary class]] ? dict[@"commands"] : nil;
            NSString *cmdHint = [dict[@"command"] isKindOfClass:[NSString class]] ? dict[@"command"]
                              : (cmds && [cmds[@"macos-tray"] isKindOfClass:[NSString class]] ? cmds[@"macos-tray"] : nil);
            if (available) {
                NSString *msg = cmdHint.length
                    ? [NSString stringWithFormat:@"You are running %@.\n\nUpdate command:\n%@", current, cmdHint]
                    : [NSString stringWithFormat:@"You are running %@.", current];
                [s showUpdateAlertTitle:[NSString stringWithFormat:@"The Office %@ is available", latest]
                                message:msg
                             releaseURL:relURL];
            } else if (!silent) {
                [s showUpdateAlertTitle:@"You’re up to date"
                                message:[NSString stringWithFormat:@"The Office %@ is the latest version.", current]
                             releaseURL:nil];
            }
        });
    });
}

- (void)checkForUpdates:(id)sender {
    (void)sender;
    [self runUpdateCheckSilent:NO];
}

- (void)toggleAutoCheckUpdates:(id)sender {
    (void)sender;
    NSUserDefaults *defs = [NSUserDefaults standardUserDefaults];
    BOOL next = ![defs boolForKey:kAutoCheckUpdatesPreference];
    [defs setBool:next forKey:kAutoCheckUpdatesPreference];
}

- (void)quitOffice:(id)sender {
    (void)sender;
    [NSApp terminate:nil];
}

- (void)menuWillOpen:(NSMenu *)menu {
    (void)menu;
    if (_hasHeadcount) [self showHeadcount:_headcount menuOpened:YES];
    if ([[NSUserDefaults standardUserDefaults] boolForKey:kPendingPermission]) {
        [self startAlertsRequestingPermission:NO explainDenial:NO];
    }
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action == @selector(toggleAlerts:)) {
        item.state = _alertsEnabled ? NSControlStateValueOn : NSControlStateValueOff;
        return !_authorizing;
    }
    if (item.action == @selector(toggleAutoCheckUpdates:)) {
        item.state = [[NSUserDefaults standardUserDefaults] boolForKey:kAutoCheckUpdatesPreference]
            ? NSControlStateValueOn
            : NSControlStateValueOff;
        return YES;
    }
    if (item.action == @selector(checkForUpdates:)) {
        return !_checkingUpdates;
    }
    return YES;
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
    (void)sender;
    [self hideOffice:nil];
    return NO;
}
- (void)windowDidMiniaturize:(NSNotification *)n { (void)n; [self unloadWebView]; }
- (void)windowDidDeminiaturize:(NSNotification *)n { (void)n; if (_nativeMode) [self showNativePixelOffice:nil]; else [self openIfNeeded]; }
- (void)applicationDidResignActive:(NSNotification *)n {
    (void)n;
    if (_cgTimer) { dispatch_source_cancel(_cgTimer); _cgTimer = nil; }
}
- (void)applicationDidBecomeActive:(NSNotification *)n {
    (void)n;
    if (_nativeMode && _cgView) [self startCGTimerIfVisible];
}
- (void)windowDidResignKey:(NSNotification *)n {
    (void)n;
    if (_cgTimer) { dispatch_source_cancel(_cgTimer); _cgTimer = nil; }
}
- (void)windowDidBecomeKey:(NSNotification *)n {
    (void)n;
    if (_nativeMode && _cgView) [self startCGTimerIfVisible];
}
- (void)windowDidChangeOcclusionState:(NSNotification *)n {
    (void)n;
    if (!_nativeMode) return;
    if (_cgView) {
        if ([self shouldAnimateCG]) [self startCGTimerIfVisible];
        else if (_cgTimer) { dispatch_source_cancel(_cgTimer); _cgTimer = nil; }
        return;
    }
    if (!_pixelView) return;
    if ([self isWindowShown]) [self startPixelTimerIfVisible];
    else [self stopPixelTimer];
}
- (void)windowDidResize:(NSNotification *)n {
    (void)n;
    if (_nativeMode && _cgView && _jsc && _cgScroll) [self renderNativeJSCFrame];
}
- (void)applicationDidHide:(NSNotification *)n { (void)n; [self unloadWebView]; }
- (void)applicationDidUnhide:(NSNotification *)n { (void)n; if (_nativeMode) [self showNativePixelOffice:nil]; else [self openIfNeeded]; }

- (void)applicationWillTerminate:(NSNotification *)n {
    (void)n;
    _stopping = YES;
    _connGen++;
    [self cancelRetryTimer];
    [self closeStreamOnly];
    if (_alertsEnabled || _authorizing) [self stopAlerts];
    for (dispatch_source_t src in _daemonReapers) dispatch_source_cancel(src);
    [_daemonReapers removeAllObjects];
    [self releaseWindowCompletely];
}

/* ---- WKNavigationDelegate (dynamic dispatch, zero WebKit link) ---- */
- (void)webView:(id)webView didFinishNavigation:(id)navigation {
    (void)navigation;
    if (webView != _window.contentView) return;
    _loadedPage = webView;
    [self openConversationsInWeb:(id<OfficeWKWebView>)webView];
}

- (void)webView:(id)webView decidePolicyForNavigationAction:(id<OfficeWKNavAction>)action decisionHandler:(void (^)(NSInteger))decisionHandler {
    (void)webView;
    NSURL *url = action.request.URL;
    BOOL allow = url && [url.scheme isEqualToString:@"http"] &&
                 [url.host isEqualToString:@"127.0.0.1"] &&
                 url.port.integerValue == (NSInteger)_webPort &&
                 action.targetFrame != nil;
    decisionHandler(allow ? kWKNavPolicyAllow : kWKNavPolicyCancel);
}

- (void)webView:(id)webView didFailProvisionalNavigation:(id)navigation withError:(NSError *)error {
    (void)navigation;
    if (webView != _window.contentView || error.code == NSURLErrorCancelled) return;
    [self showMessage:@"Could not reach the dashboard. Choose Reload Office to reconnect."];
}

@end

int main(int argc, const char **argv) {
    (void)argc; (void)argv;
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        OfficeApp *office = [[OfficeApp alloc] init];
        app.delegate = office;
        [app run];
    }
    return 0;
}
