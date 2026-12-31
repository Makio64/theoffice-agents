#import "OfficeJSC.h"

#include <dlfcn.h>

typedef const void *OfficeJSGlobalCtxRef;
typedef const void *OfficeJSValueRef;
typedef void *OfficeJSObjectRef;

typedef void (*OfficeJSGarbageCollectFn)(OfficeJSGlobalCtxRef ctx);
typedef OfficeJSObjectRef (*OfficeJSValueToObjectFn)(OfficeJSGlobalCtxRef ctx, OfficeJSValueRef value, OfficeJSValueRef *exc);
typedef void *(*OfficeJSGetTypedArrayPtrFn)(OfficeJSGlobalCtxRef ctx, OfficeJSObjectRef obj, OfficeJSValueRef *exc);
typedef size_t (*OfficeJSGetTypedArrayLenFn)(OfficeJSGlobalCtxRef ctx, OfficeJSObjectRef obj, OfficeJSValueRef *exc);

@protocol OfficeJSValueProto <NSObject>
- (BOOL)isUndefined;
- (BOOL)isNull;
- (BOOL)isObject;
- (BOOL)toBool;
- (NSString *)toString;
- (nullable NSArray *)toArray;
- (nullable id)objectForKeyedSubscript:(id)key;
- (nullable id<OfficeJSValueProto>)callWithArguments:(NSArray *)arguments;
- (OfficeJSValueRef)JSValueRef;
@end

@protocol OfficeJSContextProto <NSObject>
@property (copy) void (^exceptionHandler)(id context, id<OfficeJSValueProto> exception);
- (id<OfficeJSValueProto>)evaluateScript:(NSString *)script withSourceURL:(nullable NSURL *)sourceURL;
- (nullable id<OfficeJSValueProto>)objectForKeyedSubscript:(id)key;
- (OfficeJSGlobalCtxRef)JSGlobalContextRef;
@end

static BOOL gJSCLoaded = NO;
static Class gJSContextCls = Nil;
static OfficeJSGarbageCollectFn gJSGC = NULL;
static OfficeJSValueToObjectFn gJSValToObj = NULL;
static OfficeJSGetTypedArrayPtrFn gJSTypedPtr = NULL;
static OfficeJSGetTypedArrayLenFn gJSTypedLen = NULL;

static BOOL ensureJSCLoaded(void) {
    if (gJSCLoaded) return gJSContextCls != Nil;
    gJSCLoaded = YES;
    void *h = dlopen("/System/Library/Frameworks/JavaScriptCore.framework/JavaScriptCore", RTLD_LAZY | RTLD_LOCAL);
    if (!h) return NO;
    gJSContextCls = NSClassFromString(@"JSContext");
    gJSGC = (OfficeJSGarbageCollectFn)dlsym(h, "JSGarbageCollect");
    gJSValToObj = (OfficeJSValueToObjectFn)dlsym(h, "JSValueToObject");
    gJSTypedPtr = (OfficeJSGetTypedArrayPtrFn)dlsym(h, "JSObjectGetTypedArrayBytesPtr");
    gJSTypedLen = (OfficeJSGetTypedArrayLenFn)dlsym(h, "JSObjectGetTypedArrayByteLength");
    return gJSContextCls != Nil;
}

@implementation OfficeJSC {
    id<OfficeJSContextProto> _ctx;
    id<OfficeJSValueProto> _engine;
    NSString *_lastError;
}

+ (BOOL)isAvailable {
    return ensureJSCLoaded();
}

- (nullable instancetype)initWithScriptPath:(NSString *)scriptPath error:(NSString * _Nullable * _Nullable)outError {
    self = [super init];
    if (!self) return nil;
    if (!ensureJSCLoaded()) {
        if (outError) *outError = @"JavaScriptCore.framework unavailable";
        return nil;
    }
    NSError *readErr = nil;
    NSString *src = [NSString stringWithContentsOfFile:scriptPath encoding:NSUTF8StringEncoding error:&readErr];
    if (!src || src.length == 0) {
        if (outError) *outError = readErr.localizedDescription ?: @"Missing office-engine.js";
        return nil;
    }
    _ctx = [[gJSContextCls alloc] init];
    __weak OfficeJSC *weakSelf = self;
    _ctx.exceptionHandler = ^(id ctx, id<OfficeJSValueProto> exception) {
        (void)ctx;
        OfficeJSC *s = weakSelf;
        if (s) s->_lastError = [exception toString] ?: @"JS exception";
    };
    [_ctx evaluateScript:src withSourceURL:[NSURL fileURLWithPath:scriptPath]];
    if (_lastError) {
        if (outError) *outError = _lastError;
        return nil;
    }
    id<OfficeJSValueProto> eng = [_ctx objectForKeyedSubscript:@"OfficeEngine"];
    if (!eng || [eng isUndefined] || [eng isNull]) {
        if (outError) *outError = @"office-engine.js did not define globalThis.OfficeEngine";
        return nil;
    }
    _engine = eng;
    return self;
}

- (BOOL)setFactsJSON:(NSString *)json {
    if (!_engine || !json) return NO;
    id<OfficeJSValueProto> fn = _engine[@"setFacts"];
    if (!fn || [fn isUndefined]) return NO;
    _lastError = nil;
    id<OfficeJSValueProto> res = [fn callWithArguments:@[json]];
    return !_lastError && res && [res toBool];
}

- (BOOL)setDeskKeysJSON:(NSString *)json {
    if (!_engine || !json) return NO;
    id<OfficeJSValueProto> fn = _engine[@"setDeskKeys"];
    if (!fn || [fn isUndefined]) return NO;
    _lastError = nil;
    id<OfficeJSValueProto> res = [fn callWithArguments:@[json]];
    return !_lastError && res && [res toBool];
}

- (nullable NSString *)todayDate {
    if (!_engine) return nil;
    id<OfficeJSValueProto> fn = _engine[@"todayDate"];
    if (!fn || [fn isUndefined]) return nil;
    id<OfficeJSValueProto> res = [fn callWithArguments:@[]];
    return res ? [res toString] : nil;
}

- (nullable id)callJSONFunc:(NSString *)name params:(NSDictionary *)params extraArg:(nullable id)extra {
    if (!_engine) return nil;
    id<OfficeJSValueProto> fn = _engine[name];
    if (!fn || [fn isUndefined]) return nil;
    _lastError = nil;
    NSData *pd = [NSJSONSerialization dataWithJSONObject:params ?: @{} options:0 error:nil];
    NSString *pjson = pd ? [[NSString alloc] initWithData:pd encoding:NSUTF8StringEncoding] : @"{}";
    NSArray *args = extra ? @[pjson ?: @"{}", extra] : @[pjson ?: @"{}"];
    id<OfficeJSValueProto> res = [fn callWithArguments:args];
    if (_lastError || !res || [res isUndefined] || [res isNull]) return nil;
    return res;
}

- (nullable id)renderDeckBinaryWithParams:(NSDictionary *)params {
    return [self callJSONFunc:@"renderDeckBinary" params:params extraArg:nil];
}

- (nullable id)renderSceneBinaryWithParams:(NSDictionary *)params atTime:(double)t {
    return [self callJSONFunc:@"renderSceneBinary" params:params extraArg:@(t)];
}

- (nullable id)stepSceneBinaryAtTime:(double)t {
    if (!_engine) return nil;
    id<OfficeJSValueProto> fn = _engine[@"stepSceneBinary"];
    if (!fn || [fn isUndefined]) return nil;
    _lastError = nil;
    id<OfficeJSValueProto> res = [fn callWithArguments:@[@(t)]];
    if (_lastError || !res || [res isUndefined] || [res isNull]) return nil;
    return res;
}

- (BOOL)readTypedArrayFloat:(id)jsValue outSpan:(OfficeFloatSpan *)outSpan {
    if (outSpan) { outSpan->data = NULL; outSpan->count = 0; }
    if (!_ctx || !jsValue || !outSpan || !gJSValToObj || !gJSTypedPtr || !gJSTypedLen) return NO;
    id<OfficeJSValueProto> v = jsValue;
    if ([v isUndefined] || [v isNull] || ![v isObject]) return NO;
    OfficeJSGlobalCtxRef gctx = [_ctx JSGlobalContextRef];
    OfficeJSValueRef exc = NULL;
    OfficeJSObjectRef obj = gJSValToObj(gctx, [v JSValueRef], &exc);
    if (!obj || exc) return NO;
    void *ptr = gJSTypedPtr(gctx, obj, &exc);
    size_t byteLen = gJSTypedLen(gctx, obj, &exc);
    if (!ptr || exc || byteLen < sizeof(float) || byteLen > 64u * 1024u * 1024u || (byteLen % sizeof(float)) != 0) return NO;
    outSpan->data = (const float *)ptr;
    outSpan->count = byteLen / sizeof(float);
    return YES;
}

- (nullable NSData *)copyTypedArrayFloatData:(id)jsValue {
    OfficeFloatSpan span = {0};
    if (![self readTypedArrayFloat:jsValue outSpan:&span]) return nil;
    NSData *copied = [NSData dataWithBytes:span.data length:span.count * sizeof(float)];
    (void)[jsValue self];
    return copied;
}

- (nullable NSArray<NSString *> *)readStringArray:(id)jsValue {
    if (!jsValue) return nil;
    id<OfficeJSValueProto> v = jsValue;
    if ([v isUndefined] || [v isNull] || ![v isObject]) return nil;
    NSArray *arr = [v toArray];
    return [arr isKindOfClass:[NSArray class]] ? arr : nil;
}

- (void)releaseTransient {
    if (_engine) {
        id<OfficeJSValueProto> fn = _engine[@"releaseLast"];
        if (fn && ![fn isUndefined]) [fn callWithArguments:@[]];
    }
    [self gc];
}

- (void)shutdownAndGC {
    if (_engine) {
        id<OfficeJSValueProto> fn = _engine[@"releaseLast"];
        if (fn && ![fn isUndefined]) [fn callWithArguments:@[]];
    }
    _engine = nil;
    if (_ctx) {
        [_ctx evaluateScript:@"globalThis.OfficeEngine = null;" withSourceURL:nil];
        if (gJSGC) gJSGC([_ctx JSGlobalContextRef]);
        _ctx = nil;
    }
}

- (void)gc {
    if (_ctx && gJSGC) gJSGC([_ctx JSGlobalContextRef]);
}

- (void)dealloc {
    [self shutdownAndGC];
}

@end
