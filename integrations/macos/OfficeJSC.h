#ifndef OFFICE_JSC_H
#define OFFICE_JSC_H

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef struct {
    const float *data;
    size_t count;
} OfficeFloatSpan;

/* Lazy dlopen wrapper around macOS JavaScriptCore.framework (0 link-time dependency).
 * Exposes zero-copy Float32Array draw buffers via JSObjectGetTypedArrayBytesPtr. */
@interface OfficeJSC : NSObject

+ (BOOL)isAvailable;
- (nullable instancetype)initWithScriptPath:(NSString *)scriptPath error:(NSString * _Nullable * _Nullable)outError;
- (BOOL)setFactsJSON:(NSString *)json;
- (BOOL)setDeskKeysJSON:(NSString *)json;
- (nullable NSString *)todayDate;

/* Returns raw JSValue objects so OfficeCGView reads Float32Array views zero-copy! */
- (nullable id)renderDeckBinaryWithParams:(NSDictionary *)params;
- (nullable id)renderSceneBinaryWithParams:(NSDictionary *)params atTime:(double)t;
- (nullable id)stepSceneBinaryAtTime:(double)t;

- (BOOL)readTypedArrayFloat:(id)jsValue outSpan:(OfficeFloatSpan *)outSpan;
- (nullable NSData *)copyTypedArrayFloatData:(id)jsValue;
- (nullable NSArray<NSString *> *)readStringArray:(id)jsValue;
- (void)releaseTransient;
- (void)shutdownAndGC;
- (void)gc;

@end

NS_ASSUME_NONNULL_END

#endif
