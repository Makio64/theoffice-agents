#import "OfficeCGView.h"
#import "OfficeJSC.h"

#import <CoreGraphics/CoreGraphics.h>
#import <CoreText/CoreText.h>
#import <QuartzCore/QuartzCore.h>

#include <ctype.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

/* Exact DRAW_OP opcodes from plugin/lib/svg-drawlist.mjs (#92) */
enum {
    OP_RECT = 1,
    OP_PATH_BEGIN = 2,
    OP_PATH_MOVE = 3,
    OP_PATH_LINE = 4,
    OP_PATH_QUAD = 5,
    OP_PATH_CUBIC = 6,
    OP_PATH_CLOSE = 7,
    OP_PATH_END = 8,
    OP_LINE = 9,
    OP_CIRCLE = 10,
    OP_TEXT = 11,
    OP_PUSH_CLIP = 12,
    OP_POP_CLIP = 13,
    OP_PUSH_ALPHA = 14,
    OP_POP_ALPHA = 15,
    OP_PUSH_MAT = 16,
    OP_POP_MAT = 17,
    OP_TEXT_PARTS = 18
};

static BOOL parseHexByte(const char *p, uint8_t *out) {
    unsigned v = 0;
    for (int i = 0; i < 2; i++) {
        char c = p[i];
        v <<= 4;
        if (c >= '0' && c <= '9') v |= (unsigned)(c - '0');
        else if (c >= 'a' && c <= 'f') v |= (unsigned)(c - 'a' + 10);
        else if (c >= 'A' && c <= 'F') v |= (unsigned)(c - 'A' + 10);
        else return NO;
    }
    *out = (uint8_t)v;
    return YES;
}

static BOOL parseColor(const char *s, CGFloat *r, CGFloat *g, CGFloat *b, CGFloat *a) {
    if (!s || !*s || strcmp(s, "none") == 0 || strcmp(s, "transparent") == 0) {
        *r = *g = *b = *a = 0;
        return NO;
    }
    if (s[0] == '#') {
        size_t len = strlen(s + 1);
        uint8_t br = 0, bg = 0, bb = 0, ba = 255;
        if (len == 3 || len == 4) {
            char ex[2] = { s[1], s[1] }; parseHexByte(ex, &br);
            ex[0] = ex[1] = s[2]; parseHexByte(ex, &bg);
            ex[0] = ex[1] = s[3]; parseHexByte(ex, &bb);
            if (len == 4) { ex[0] = ex[1] = s[4]; parseHexByte(ex, &ba); }
        } else if (len == 6 || len == 8) {
            parseHexByte(s + 1, &br);
            parseHexByte(s + 3, &bg);
            parseHexByte(s + 5, &bb);
            if (len == 8) parseHexByte(s + 7, &ba);
        } else {
            return NO;
        }
        *r = br / 255.0; *g = bg / 255.0; *b = bb / 255.0; *a = ba / 255.0;
        return YES;
    }
    if (strncmp(s, "rgb(", 4) == 0 || strncmp(s, "rgba(", 5) == 0) {
        const char *p = strchr(s, '(');
        if (!p) return NO;
        p++;
        double vr = strtod(p, (char **)&p);
        while (*p == ',' || *p == ' ') p++;
        double vg = strtod(p, (char **)&p);
        while (*p == ',' || *p == ' ') p++;
        double vb = strtod(p, (char **)&p);
        double va = 1.0;
        while (*p == ',' || *p == ' ' || *p == '/') p++;
        if (isdigit((unsigned char)*p) || *p == '.') va = strtod(p, NULL);
        *r = vr / 255.0; *g = vg / 255.0; *b = vb / 255.0; *a = va;
        return YES;
    }
    if (strcmp(s, "black") == 0) { *r = 0; *g = 0; *b = 0; *a = 1; return YES; }
    if (strcmp(s, "white") == 0) { *r = 1; *g = 1; *b = 1; *a = 1; return YES; }
    return NO;
}

static CTFontRef cachedMonoFont(CGFloat size, BOOL bold) {
    static NSMutableDictionary<NSString *, id> *sCache = nil;
    if (!sCache) sCache = [NSMutableDictionary dictionary];
    int qSize = (int)llround(size * 4.0);
    if (qSize < 4) qSize = 4;
    NSString *key = [NSString stringWithFormat:@"%d_%d", qSize, bold ? 1 : 0];
    id existing = sCache[key];
    if (existing) return (__bridge CTFontRef)existing;
    CTFontRef font = CTFontCreateWithName(bold ? CFSTR("Menlo-Bold") : CFSTR("Menlo-Regular"),
                                          qSize * 0.25, NULL);
    if (!font) font = CTFontCreateUIFontForLanguage(kCTFontUIFontUserFixedPitch, qSize * 0.25, NULL);
    if (font) {
        sCache[key] = (__bridge id)font;
        CFRelease(font);
    }
    return font;
}

static inline NSString *strAt(NSArray<NSString *> *strs, int idx) {
    if (idx < 0 || !strs || (NSUInteger)idx >= strs.count) return nil;
    id obj = strs[(NSUInteger)idx];
    return [obj isKindOfClass:[NSString class]] ? obj : nil;
}

/* Owned flat Float32 command buffer (single compact allocation per deck/scene). */
@interface OfficeBinBuf : NSObject
@property (nonatomic) float *data;
@property (nonatomic) size_t count;
@property (strong) NSArray<NSString *> *strings;
- (instancetype)initWithFloatData:(NSData *)floatData strings:(NSArray<NSString *> *)strings;
@end

@implementation OfficeBinBuf
- (instancetype)initWithFloatData:(NSData *)floatData strings:(NSArray<NSString *> *)strings {
    self = [super init];
    if (!self) return nil;
    if (floatData.length >= sizeof(float) && (floatData.length % sizeof(float)) == 0) {
        _data = (float *)malloc(floatData.length);
        if (_data) {
            memcpy(_data, floatData.bytes, floatData.length);
            _count = floatData.length / sizeof(float);
        }
    }
    _strings = strings ?: @[];
    return self;
}
- (void)dealloc {
    free(_data);
}
@end

@interface OfficeBinPat : NSObject
@property (strong) OfficeBinBuf *buf;
@property (weak) NSDictionary<NSString *, OfficeBinPat *> *cache;
@property CGFloat x, y, w, h;
@property BOOL hasTf;
@property CGAffineTransform tf;
@end
@implementation OfficeBinPat
@end

@interface OfficeBinLayer : NSObject
@property (strong) OfficeBinBuf *buf;
@property (strong) NSDictionary<NSString *, OfficeBinPat *> *patterns;
@property CGFloat width, height, offsetY, scale;
@end
@implementation OfficeBinLayer
@end

static void drawBinStream(CGContextRef ctx, CGColorSpaceRef rgbCS,
                          const float *f, size_t n,
                          NSArray<NSString *> *strs,
                          NSDictionary<NSString *, OfficeBinPat *> *patCache,
                          CGAffineTransform patBaseCtm);

static void binPatternCallback(void *info, CGContextRef ctx) {
    OfficeBinPat *tile = (__bridge OfficeBinPat *)info;
    if (!tile || !tile.buf || !tile.buf.data) return;
    CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, -tile.x, -tile.y);
    /* Pass nil pattern cache to prevent recursive/cyclic pattern stack overflow. */
    drawBinStream(ctx, cs, tile.buf.data, tile.buf.count, tile.buf.strings, nil, CGAffineTransformIdentity);
    CGContextRestoreGState(ctx);
    CGColorSpaceRelease(cs);
}

static void binPatternRelease(void *info) {
    if (info) CFRelease(info);
}

static BOOL setBinFill(CGContextRef ctx, CGColorSpaceRef rgbCS, NSString *fillStr, CGFloat fillAlpha,
                       NSDictionary<NSString *, OfficeBinPat *> *patCache, CGAffineTransform patBaseCtm) {
    if (!fillStr || fillStr.length == 0 || fillAlpha <= 0.001) return NO;
    if ([fillStr hasPrefix:@"url(#"]) {
        NSRange end = [fillStr rangeOfString:@")"];
        if (end.location == NSNotFound || end.location <= 5) return NO;
        NSString *pid = [fillStr substringWithRange:NSMakeRange(5, end.location - 5)];
        OfficeBinPat *tile = patCache[pid];
        if (!tile) return NO;
        CGAffineTransform tf = tile.hasTf ? CGAffineTransformConcat(tile.tf, patBaseCtm) : patBaseCtm;
        tf = CGAffineTransformConcat(CGAffineTransformMakeTranslation(tile.x, tile.y), tf);
        CGPatternCallbacks cbs = { 0, binPatternCallback, binPatternRelease };
        void *retainedTile = (void *)CFRetain((__bridge CFTypeRef)tile);
        CGPatternRef pat = CGPatternCreate(retainedTile, CGRectMake(0, 0, tile.w, tile.h),
                                           tf, tile.w, tile.h,
                                           kCGPatternTilingConstantSpacingMinimalDistortion,
                                           true, &cbs);
        if (!pat) {
            CFRelease(retainedTile);
            return NO;
        }
        CGColorSpaceRef pcs = CGColorSpaceCreatePattern(NULL);
        CGContextSetFillColorSpace(ctx, pcs);
        CGColorSpaceRelease(pcs);
        CGFloat a = fillAlpha;
        CGContextSetFillPattern(ctx, pat, &a);
        CGPatternRelease(pat);
        return YES;
    }
    CGFloat r = 0, g = 0, b = 0, a = 0;
    if (!parseColor(fillStr.UTF8String, &r, &g, &b, &a)) return NO;
    CGContextSetFillColorSpace(ctx, rgbCS);
    CGContextSetRGBFillColor(ctx, r, g, b, a * fillAlpha);
    return YES;
}

static size_t readPathSubcmds(const float *f, size_t n, size_t i, CGMutablePathRef path) {
    while (i < n) {
        int op = (int)f[i];
        if (op == OP_PATH_END) return i + 1;
        if (op == OP_PATH_MOVE && i + 2 < n) {
            CGPathMoveToPoint(path, NULL, f[i + 1], f[i + 2]);
            i += 3;
        } else if (op == OP_PATH_LINE && i + 2 < n) {
            CGPathAddLineToPoint(path, NULL, f[i + 1], f[i + 2]);
            i += 3;
        } else if (op == OP_PATH_QUAD && i + 4 < n) {
            CGPathAddQuadCurveToPoint(path, NULL, f[i + 1], f[i + 2], f[i + 3], f[i + 4]);
            i += 5;
        } else if (op == OP_PATH_CUBIC && i + 6 < n) {
            CGPathAddCurveToPoint(path, NULL, f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5], f[i + 6]);
            i += 7;
        } else if (op == OP_PATH_CLOSE) {
            CGPathCloseSubpath(path);
            i += 1;
        } else {
            break;
        }
    }
    return i;
}

static void drawBinStream(CGContextRef ctx, CGColorSpaceRef rgbCS,
                          const float *f, size_t n,
                          NSArray<NSString *> *strs,
                          NSDictionary<NSString *, OfficeBinPat *> *patCache,
                          CGAffineTransform patBaseCtm) {
    if (!f || n == 0) return;
    CGContextSetShouldAntialias(ctx, false);
    CGContextSetInterpolationQuality(ctx, kCGInterpolationNone);
    CGContextSetStrokeColorSpace(ctx, rgbCS);

    CGFloat alphaStack[32];
    int alphaSp = 0;
    int gstateDepth = 0;
    CGFloat curAlpha = 1.0;
    CGContextSetAlpha(ctx, 1.0);

    size_t i = 0;
    while (i < n) {
        int op = (int)f[i];
        switch (op) {
        case OP_RECT: {
            if (i + 12 > n) goto done;
            CGFloat x = f[i+1], y = f[i+2], w = f[i+3], h = f[i+4], rx = f[i+5];
            NSString *fillStr = strAt(strs, (int)f[i+6]);
            CGFloat fa = f[i+7];
            NSString *strokeStr = strAt(strs, (int)f[i+8]);
            CGFloat sw = f[i+9], sa = f[i+10], oa = f[i+11];
            i += 12;
            BOOL saveA = (oa < 0.999);
            if (saveA) { CGContextSaveGState(ctx); CGContextSetAlpha(ctx, curAlpha * oa); }
            CGRect r = CGRectMake(x, y, w, h);
            if (rx > 0.01) {
                CGContextSetShouldAntialias(ctx, true);
                CGPathRef rp = CGPathCreateWithRoundedRect(r, MIN(rx, w * 0.5), MIN(rx, h * 0.5), NULL);
                if (fillStr && setBinFill(ctx, rgbCS, fillStr, fa, patCache, patBaseCtm)) {
                    CGContextAddPath(ctx, rp); CGContextFillPath(ctx);
                }
                CGFloat sr, sg, sb, sba;
                if (strokeStr && sw > 0 && sa > 0 && parseColor(strokeStr.UTF8String, &sr, &sg, &sb, &sba)) {
                    CGContextSetRGBStrokeColor(ctx, sr, sg, sb, sba * sa);
                    CGContextSetLineWidth(ctx, sw);
                    CGContextAddPath(ctx, rp); CGContextStrokePath(ctx);
                }
                CGPathRelease(rp);
                CGContextSetShouldAntialias(ctx, false);
            } else {
                if (fillStr && setBinFill(ctx, rgbCS, fillStr, fa, patCache, patBaseCtm)) CGContextFillRect(ctx, r);
                CGFloat sr, sg, sb, sba;
                if (strokeStr && sw > 0 && sa > 0 && parseColor(strokeStr.UTF8String, &sr, &sg, &sb, &sba)) {
                    CGContextSetRGBStrokeColor(ctx, sr, sg, sb, sba * sa);
                    CGContextSetLineWidth(ctx, sw);
                    CGContextStrokeRect(ctx, r);
                }
            }
            if (saveA) CGContextRestoreGState(ctx);
            break;
        }
        case OP_PATH_BEGIN: {
            if (i + 8 > n) goto done;
            NSString *fillStr = strAt(strs, (int)f[i+1]);
            CGFloat fa = f[i+2];
            NSString *strokeStr = strAt(strs, (int)f[i+3]);
            CGFloat sw = f[i+4], sa = f[i+5], oa = f[i+6];
            int dc = (int)f[i+7];
            i += 8;
            CGFloat dashes[16];
            int dlen = (dc > 0 && dc <= 16) ? dc : 0;
            for (int k = 0; k < dc && i < n; k++, i++) {
                if (k < 16) dashes[k] = f[i];
            }
            CGMutablePathRef path = CGPathCreateMutable();
            i = readPathSubcmds(f, n, i, path);
            BOOL saveS = (oa < 0.999 || dlen > 0);
            if (saveS) {
                CGContextSaveGState(ctx);
                if (oa < 0.999) CGContextSetAlpha(ctx, curAlpha * oa);
                if (dlen > 0) CGContextSetLineDash(ctx, 0, dashes, (size_t)dlen);
            }
            if (fillStr && setBinFill(ctx, rgbCS, fillStr, fa, patCache, patBaseCtm)) {
                CGContextAddPath(ctx, path);
                CGContextFillPath(ctx);
            }
            CGFloat sr, sg, sb, sba;
            if (strokeStr && sw > 0 && sa > 0 && parseColor(strokeStr.UTF8String, &sr, &sg, &sb, &sba)) {
                CGContextSetRGBStrokeColor(ctx, sr, sg, sb, sba * sa);
                CGContextSetLineWidth(ctx, sw);
                CGContextAddPath(ctx, path);
                CGContextStrokePath(ctx);
            }
            if (saveS) CGContextRestoreGState(ctx);
            CGPathRelease(path);
            break;
        }
        case OP_LINE: {
            if (i + 9 > n) goto done;
            CGFloat x1 = f[i+1], y1 = f[i+2], x2 = f[i+3], y2 = f[i+4];
            NSString *strokeStr = strAt(strs, (int)f[i+5]);
            CGFloat sw = f[i+6], sa = f[i+7], oa = f[i+8];
            i += 9;
            CGFloat sr, sg, sb, sba;
            if (strokeStr && sw > 0 && sa > 0 && parseColor(strokeStr.UTF8String, &sr, &sg, &sb, &sba)) {
                BOOL saveA = (oa < 0.999);
                if (saveA) { CGContextSaveGState(ctx); CGContextSetAlpha(ctx, curAlpha * oa); }
                CGContextSetRGBStrokeColor(ctx, sr, sg, sb, sba * sa);
                CGContextSetLineWidth(ctx, sw);
                CGContextMoveToPoint(ctx, x1, y1);
                CGContextAddLineToPoint(ctx, x2, y2);
                CGContextStrokePath(ctx);
                if (saveA) CGContextRestoreGState(ctx);
            }
            break;
        }
        case OP_CIRCLE: {
            if (i + 10 > n) goto done;
            CGFloat cx = f[i+1], cy = f[i+2], r = f[i+3];
            NSString *fillStr = strAt(strs, (int)f[i+4]);
            CGFloat fa = f[i+5];
            NSString *strokeStr = strAt(strs, (int)f[i+6]);
            CGFloat sw = f[i+7], sa = f[i+8], oa = f[i+9];
            i += 10;
            BOOL saveA = (oa < 0.999);
            if (saveA) { CGContextSaveGState(ctx); CGContextSetAlpha(ctx, curAlpha * oa); }
            CGContextSetShouldAntialias(ctx, true);
            CGRect box = CGRectMake(cx - r, cy - r, r * 2, r * 2);
            if (fillStr && setBinFill(ctx, rgbCS, fillStr, fa, patCache, patBaseCtm)) CGContextFillEllipseInRect(ctx, box);
            CGFloat sr, sg, sb, sba;
            if (strokeStr && sw > 0 && sa > 0 && parseColor(strokeStr.UTF8String, &sr, &sg, &sb, &sba)) {
                CGContextSetRGBStrokeColor(ctx, sr, sg, sb, sba * sa);
                CGContextSetLineWidth(ctx, sw);
                CGContextStrokeEllipseInRect(ctx, box);
            }
            CGContextSetShouldAntialias(ctx, false);
            if (saveA) CGContextRestoreGState(ctx);
            break;
        }
        case OP_TEXT: {
            if (i + 13 > n) goto done;
            CGFloat x = f[i+1], y = f[i+2];
            NSString *txt = strAt(strs, (int)f[i+3]);
            NSString *fillStr = strAt(strs, (int)f[i+4]);
            CGFloat fa = f[i+5], size = f[i+6];
            NSString *weightStr = strAt(strs, (int)f[i+7]);
            int anchor = (int)f[i+8];
            CGFloat oa = f[i+12];
            i += 13;
            if (txt.length > 0 && fillStr) {
                CGFloat fr, fg, fb, fba;
                if (parseColor(fillStr.UTF8String, &fr, &fg, &fb, &fba)) {
                    BOOL bold = weightStr && ([weightStr isEqualToString:@"bold"] || weightStr.integerValue >= 600);
                    CTFontRef font = cachedMonoFont(size > 0 ? size : 10.0, bold);
                    if (font) {
                        CGFloat comps[4] = { fr, fg, fb, fba * fa };
                        CGColorRef col = CGColorCreate(rgbCS, comps);
                        NSDictionary *attrs = @{
                            (__bridge NSString *)kCTFontAttributeName: (__bridge id)font,
                            (__bridge NSString *)kCTForegroundColorAttributeName: (__bridge id)col,
                        };
                        CGColorRelease(col);
                        NSAttributedString *as = [[NSAttributedString alloc] initWithString:txt attributes:attrs];
                        CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)as);
                        double adv = CTLineGetTypographicBounds(line, NULL, NULL, NULL);
                        if (anchor == 1) x -= adv * 0.5;
                        else if (anchor == 2) x -= adv;
                        CGContextSaveGState(ctx);
                        if (oa < 0.999) CGContextSetAlpha(ctx, curAlpha * oa);
                        CGContextSetShouldAntialias(ctx, true);
                        CGContextSetTextMatrix(ctx, CGAffineTransformMakeScale(1.0, -1.0));
                        CGContextSetTextPosition(ctx, x, y);
                        CTLineDraw(line, ctx);
                        CGContextRestoreGState(ctx);
                        CFRelease(line);
                    }
                }
            }
            break;
        }
        case OP_TEXT_PARTS: {
            if (i + 10 > n) goto done;
            CGFloat x = f[i+1], y = f[i+2];
            int count = (int)f[i+3];
            int anchor = (int)f[i+4];
            CGFloat baseSize = f[i+5];
            NSString *baseWeight = strAt(strs, (int)f[i+7]);
            CGFloat oa = f[i+9];
            i += 10;
            BOOL baseBold = baseWeight && ([baseWeight isEqualToString:@"bold"] || baseWeight.integerValue >= 600);
            NSMutableAttributedString *mas = [[NSMutableAttributedString alloc] init];
            for (int k = 0; k < count && i + 5 <= n; k++, i += 5) {
                NSString *pt = strAt(strs, (int)f[i]);
                NSString *pf = strAt(strs, (int)f[i+1]);
                CGFloat pfa = f[i+2], psz = f[i+3];
                NSString *pw = strAt(strs, (int)f[i+4]);
                if (!pt.length) continue;
                CGFloat pr = 1, pg = 1, pb = 1, pba = 1;
                if (pf) parseColor(pf.UTF8String, &pr, &pg, &pb, &pba);
                BOOL pbold = pw ? ([pw isEqualToString:@"bold"] || pw.integerValue >= 600) : baseBold;
                CTFontRef font = cachedMonoFont(psz > 0 ? psz : (baseSize > 0 ? baseSize : 10.0), pbold);
                if (!font) continue;
                CGFloat comps[4] = { pr, pg, pb, pba * pfa };
                CGColorRef col = CGColorCreate(rgbCS, comps);
                NSDictionary *attrs = @{
                    (__bridge NSString *)kCTFontAttributeName: (__bridge id)font,
                    (__bridge NSString *)kCTForegroundColorAttributeName: (__bridge id)col,
                };
                CGColorRelease(col);
                [mas appendAttributedString:[[NSAttributedString alloc] initWithString:pt attributes:attrs]];
            }
            if (mas.length > 0) {
                CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)mas);
                double adv = CTLineGetTypographicBounds(line, NULL, NULL, NULL);
                if (anchor == 1) x -= adv * 0.5;
                else if (anchor == 2) x -= adv;
                CGContextSaveGState(ctx);
                if (oa < 0.999) CGContextSetAlpha(ctx, curAlpha * oa);
                CGContextSetShouldAntialias(ctx, true);
                CGContextSetTextMatrix(ctx, CGAffineTransformMakeScale(1.0, -1.0));
                CGContextSetTextPosition(ctx, x, y);
                CTLineDraw(line, ctx);
                CGContextRestoreGState(ctx);
                CFRelease(line);
            }
            break;
        }
        case OP_PUSH_CLIP: {
            if (i + 2 > n || gstateDepth >= 32) goto done;
            int rc = (int)f[i+1];
            i += 2;
            CGContextSaveGState(ctx);
            gstateDepth++;
            if (rc == -1) {
                CGMutablePathRef cp = CGPathCreateMutable();
                i = readPathSubcmds(f, n, i, cp);
                CGContextAddPath(ctx, cp);
                CGContextClip(ctx);
                CGPathRelease(cp);
            } else if (rc > 0) {
                CGMutablePathRef cp = CGPathCreateMutable();
                for (int k = 0; k < rc && i + 5 <= n; k++, i += 5) {
                    CGRect cr = CGRectMake(f[i], f[i+1], f[i+2], f[i+3]);
                    CGFloat rx = f[i+4];
                    if (rx > 0.01) CGPathAddRoundedRect(cp, NULL, cr, MIN(rx, cr.size.width * 0.5), MIN(rx, cr.size.height * 0.5));
                    else CGPathAddRect(cp, NULL, cr);
                }
                CGContextAddPath(ctx, cp);
                CGContextClip(ctx);
                CGPathRelease(cp);
            }
            break;
        }
        case OP_POP_CLIP:
            i += 1;
            if (gstateDepth > 0) {
                CGContextRestoreGState(ctx);
                gstateDepth--;
            }
            break;
        case OP_PUSH_ALPHA:
            if (i + 2 > n) goto done;
            if (alphaSp < 32) alphaStack[alphaSp++] = curAlpha;
            curAlpha *= f[i+1];
            CGContextSetAlpha(ctx, curAlpha);
            i += 2;
            break;
        case OP_POP_ALPHA:
            i += 1;
            curAlpha = alphaSp > 0 ? alphaStack[--alphaSp] : 1.0;
            CGContextSetAlpha(ctx, curAlpha);
            break;
        case OP_PUSH_MAT:
            if (i + 7 > n || gstateDepth >= 32) goto done;
            CGContextSaveGState(ctx);
            gstateDepth++;
            CGContextConcatCTM(ctx, CGAffineTransformMake(f[i+1], f[i+2], f[i+3], f[i+4], f[i+5], f[i+6]));
            i += 7;
            break;
        case OP_POP_MAT:
            i += 1;
            if (gstateDepth > 0) {
                CGContextRestoreGState(ctx);
                gstateDepth--;
            }
            break;
        default:
            goto done;
        }
    }
done:
    while (gstateDepth > 0) {
        CGContextRestoreGState(ctx);
        gstateDepth--;
    }
}

@protocol OfficeJSValStub <NSObject>
- (nullable NSArray *)toArray;
- (nullable NSString *)toString;
- (BOOL)toBool;
- (double)toDouble;
- (int32_t)toInt32;
- (nullable id)objectForKeyedSubscript:(id)key;
@end

static double jsDoubleVal(id v) {
    if (!v || v == [NSNull null]) return 0;
    if ([v respondsToSelector:@selector(toDouble)]) return [(id<OfficeJSValStub>)v toDouble];
    if ([v respondsToSelector:@selector(doubleValue)]) return [v doubleValue];
    return 0;
}

static int jsIntVal(id v) {
    if (!v || v == [NSNull null]) return 0;
    if ([v respondsToSelector:@selector(toInt32)]) return [(id<OfficeJSValStub>)v toInt32];
    if ([v respondsToSelector:@selector(intValue)]) return [v intValue];
    return 0;
}

static inline NSDictionary *nsDict(id v) {
    return [v isKindOfClass:[NSDictionary class]] ? (NSDictionary *)v : nil;
}

static inline NSString *nsStr(id v) {
    return [v isKindOfClass:[NSString class]] ? (NSString *)v : nil;
}

static inline double nsDouble(id v) {
    return (v && v != [NSNull null] && [v respondsToSelector:@selector(doubleValue)]) ? [v doubleValue] : 0.0;
}

static inline NSInteger nsInteger(id v) {
    return (v && v != [NSNull null] && [v respondsToSelector:@selector(integerValue)]) ? [v integerValue] : 0;
}

static NSDictionary<NSString *, OfficeBinPat *> *decodePatterns(id patArrayVal, OfficeJSC *jsc) {
    id<OfficeJSValStub> pArr = patArrayVal;
    NSArray *arr = [pArr respondsToSelector:@selector(toArray)] ? [pArr toArray] : nil;
    if (![arr isKindOfClass:[NSArray class]] || arr.count == 0) return @{};
    NSMutableDictionary<NSString *, OfficeBinPat *> *map = [NSMutableDictionary dictionaryWithCapacity:arr.count];
    for (NSUInteger idx = 0; idx < arr.count; idx++) {
        id<OfficeJSValStub> entry = [pArr objectForKeyedSubscript:@(idx)];
        if (!entry) continue;
        id<OfficeJSValStub> idVal = [entry objectForKeyedSubscript:@"id"];
        NSString *pid = [idVal respondsToSelector:@selector(toString)] ? [idVal toString] : nil;
        if (!pid.length) continue;
        NSData *fData = [jsc copyTypedArrayFloatData:[entry objectForKeyedSubscript:@"buf"]];
        if (!fData) continue;
        NSArray<NSString *> *pstrs = [jsc readStringArray:[entry objectForKeyedSubscript:@"strings"]];
        OfficeBinPat *tile = [[OfficeBinPat alloc] init];
        tile.buf = [[OfficeBinBuf alloc] initWithFloatData:fData strings:pstrs];
        tile.x = jsDoubleVal([entry objectForKeyedSubscript:@"x"]);
        tile.y = jsDoubleVal([entry objectForKeyedSubscript:@"y"]);
        tile.w = MAX(0.01, jsDoubleVal([entry objectForKeyedSubscript:@"w"]));
        tile.h = MAX(0.01, jsDoubleVal([entry objectForKeyedSubscript:@"h"]));
        id<OfficeJSValStub> tfVal = [entry objectForKeyedSubscript:@"tf"];
        NSArray *tfArr = [tfVal respondsToSelector:@selector(toArray)] ? [tfVal toArray] : nil;
        if ([tfArr isKindOfClass:[NSArray class]] && tfArr.count == 6) {
            tile.hasTf = YES;
            tile.tf = CGAffineTransformMake(
                nsDouble(tfArr[0]), nsDouble(tfArr[1]),
                nsDouble(tfArr[2]), nsDouble(tfArr[3]),
                nsDouble(tfArr[4]), nsDouble(tfArr[5]));
        }
        tile.cache = map;
        map[pid] = tile;
    }
    return map;
}

@interface OfficeHitRect : NSObject
@property CGRect rect;
@property (copy) NSString *kind;
@property (copy, nullable) NSString *deckId;
@property (copy, nullable) NSString *zoneId;
@property NSInteger back;
@property (copy, nullable) NSString *key;
@property (copy, nullable) NSString *title;
@end
@implementation OfficeHitRect
@end

@interface OfficeCGView () <CALayerDelegate>
@end

@implementation OfficeCGView {
    CGColorSpaceRef _cs;
    NSMutableArray<OfficeBinLayer *> *_deckLayers;
    OfficeBinBuf *_sceneBuf;
    NSDictionary<NSString *, OfficeBinPat *> *_scenePats;
    CGFloat _sceneW, _sceneH, _sceneOffsetY, _sceneScale;
    CGFloat _sceneBgR, _sceneBgG, _sceneBgB, _sceneBgA;
    NSMutableArray<OfficeHitRect *> *_hits;
    NSTrackingArea *_tracking;
    NSSize _logicalSize;
    CGFloat _viewportW;
}

- (CALayer *)makeBackingLayer {
    CALayer *layer = [CALayer layer];
    layer.delegate = self;
    layer.contentsScale = 1.0;
    layer.magnificationFilter = kCAFilterNearest;
    layer.minificationFilter = kCAFilterNearest;
    layer.opaque = YES;
    layer.drawsAsynchronously = NO;
    return layer;
}

- (BOOL)layer:(CALayer *)layer shouldInheritContentsScale:(CGFloat)newScale fromWindow:(NSWindow *)window {
    (void)newScale; (void)window;
    layer.contentsScale = 1.0;
    return NO;
}

- (instancetype)initWithFrame:(NSRect)frame {
    self = [super initWithFrame:frame];
    if (!self) return nil;
    self.wantsLayer = YES;
    self.layerContentsRedrawPolicy = NSViewLayerContentsRedrawOnSetNeedsDisplay;
    /* Single CoreAnimation backing store at 1x art pixels (0 CG Raster Data, 0 CG Image!). */
    self.layer.contentsScale = 1.0;
    self.layer.magnificationFilter = kCAFilterNearest;
    self.layer.minificationFilter = kCAFilterNearest;
    self.layer.opaque = YES;
    self.layer.drawsAsynchronously = NO;
    CGColorRef bg = CGColorCreateGenericRGB(0.098, 0.098, 0.098, 1.0);
    if (bg) { self.layer.backgroundColor = bg; CGColorRelease(bg); }
    _cs = CGColorSpaceCreateDeviceRGB();
    _deckLayers = [NSMutableArray array];
    _hits = [NSMutableArray array];
    _sceneBgR = 0.055; _sceneBgG = 0.082; _sceneBgB = 0.149; _sceneBgA = 1.0;
    return self;
}

- (void)dealloc {
    [self releaseBuffers];
    if (_cs) CGColorSpaceRelease(_cs);
}

- (BOOL)isFlipped { return YES; }
- (BOOL)isOpaque { return YES; }
- (BOOL)wantsUpdateLayer { return NO; }
- (BOOL)acceptsFirstResponder { return YES; }
- (NSSize)logicalSize { return _logicalSize; }

- (void)viewDidChangeBackingProperties {
    [super viewDidChangeBackingProperties];
    /* Keep single 1x art-pixel backing store with nearest scaling regardless of Retina factor. */
    self.layer.contentsScale = 1.0;
}

- (void)releaseBuffers {
    [_deckLayers removeAllObjects];
    _sceneBuf = nil;
    _scenePats = nil;
    [_hits removeAllObjects];
    self.layer.contents = nil;
}

- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_tracking) [self removeTrackingArea:_tracking];
    _tracking = [[NSTrackingArea alloc] initWithRect:self.bounds
                                             options:NSTrackingMouseMoved | NSTrackingActiveInKeyWindow | NSTrackingInVisibleRect
                                               owner:self
                                            userInfo:nil];
    [self addTrackingArea:_tracking];
}

- (void)applyBinaryTabDeck:(nullable id)tabDeck
                 lapseDeck:(nullable id)lapseDeck
                 stripDeck:(nullable id)stripDeck
                sceneValue:(nullable id)sceneValue
                   withJSC:(OfficeJSC *)jsc
                   atWidth:(CGFloat)viewportWidth {
    _viewportW = MAX(360.0, viewportWidth);
    CGFloat padX = 10.0;
    CGFloat drawW = MAX(320.0, _viewportW - padX * 2.0);
    [_deckLayers removeAllObjects];
    [_hits removeAllObjects];

    CGFloat y = 8.0;
    NSArray *deckDefs = @[
        @{@"id": @"tabs", @"v": tabDeck ?: (id)[NSNull null]},
        @{@"id": @"lapse", @"v": lapseDeck ?: (id)[NSNull null]},
        @{@"id": @"strip", @"v": stripDeck ?: (id)[NSNull null]},
    ];
    for (NSDictionary *entry in deckDefs) {
        id<OfficeJSValStub> dk = entry[@"v"];
        if ((id)dk == [NSNull null]) continue;
        CGFloat dw = MAX(1.0, jsDoubleVal([dk objectForKeyedSubscript:@"W"]));
        CGFloat dh = MAX(1.0, jsDoubleVal([dk objectForKeyedSubscript:@"H"]));
        CGFloat sc = drawW / dw;
        NSData *fData = [jsc copyTypedArrayFloatData:[dk objectForKeyedSubscript:@"buf"]];
        if (!fData) continue;
        NSArray<NSString *> *strs = [jsc readStringArray:[dk objectForKeyedSubscript:@"strings"]];
        OfficeBinLayer *layer = [[OfficeBinLayer alloc] init];
        layer.buf = [[OfficeBinBuf alloc] initWithFloatData:fData strings:strs];
        layer.patterns = decodePatterns([dk objectForKeyedSubscript:@"patterns"], jsc);
        layer.width = dw;
        layer.height = dh;
        layer.offsetY = y;
        layer.scale = sc;
        [_deckLayers addObject:layer];

        NSArray *zones = [[dk objectForKeyedSubscript:@"zones"] toArray];
        if ([zones isKindOfClass:[NSArray class]]) {
            for (id rawZ in zones) {
                NSDictionary *z = nsDict(rawZ);
                if (!z) continue;
                OfficeHitRect *hr = [[OfficeHitRect alloc] init];
                hr.kind = @"deck";
                hr.deckId = entry[@"id"];
                hr.zoneId = nsStr(z[@"id"]);
                hr.back = nsInteger(z[@"back"]);
                hr.rect = CGRectMake(padX + nsDouble(z[@"x"]) * sc, y, nsDouble(z[@"w"]) * sc, dh * sc);
                [_hits addObject:hr];
            }
        }
        y += dh * sc;
    }

    _sceneOffsetY = y + 8.0;
    CGFloat sceneH = 200.0;
    _sceneBuf = nil;
    _scenePats = nil;
    if (sceneValue) {
        id<OfficeJSValStub> sv = sceneValue;
        NSString *bg = [[sv objectForKeyedSubscript:@"bg"] toString];
        if (bg.length > 0) parseColor(bg.UTF8String, &_sceneBgR, &_sceneBgG, &_sceneBgB, &_sceneBgA);
        _sceneW = MAX(1.0, jsDoubleVal([sv objectForKeyedSubscript:@"w"]));
        _sceneH = MAX(1.0, jsDoubleVal([sv objectForKeyedSubscript:@"h"]));
        _sceneScale = drawW / _sceneW;
        sceneH = _sceneH * _sceneScale;

        NSData *sData = [jsc copyTypedArrayFloatData:[sv objectForKeyedSubscript:@"buf"]];
        if (sData) {
            NSArray<NSString *> *strs = [jsc readStringArray:[sv objectForKeyedSubscript:@"strings"]];
            _sceneBuf = [[OfficeBinBuf alloc] initWithFloatData:sData strings:strs];
        }
        _scenePats = decodePatterns([sv objectForKeyedSubscript:@"patterns"], jsc);

        NSArray *desks = [[sv objectForKeyedSubscript:@"desks"] toArray];
        if ([desks isKindOfClass:[NSArray class]]) {
            for (id rawH in desks) {
                NSDictionary *h = nsDict(rawH);
                if (!h) continue;
                OfficeHitRect *hr = [[OfficeHitRect alloc] init];
                hr.kind = @"conversation";
                hr.key = nsStr(h[@"key"]);
                hr.title = nsStr(h[@"title"]);
                hr.rect = CGRectMake(padX + nsDouble(h[@"x"]) * _sceneScale,
                                     _sceneOffsetY + nsDouble(h[@"y"]) * _sceneScale,
                                     nsDouble(h[@"w"]) * _sceneScale,
                                     nsDouble(h[@"h"]) * _sceneScale);
                [_hits addObject:hr];
            }
        }
        NSArray *tips = [[sv objectForKeyedSubscript:@"tips"] toArray];
        if ([tips isKindOfClass:[NSArray class]]) {
            for (id rawTip in tips) {
                NSDictionary *tip = nsDict(rawTip);
                if (!tip) continue;
                OfficeHitRect *hr = [[OfficeHitRect alloc] init];
                hr.kind = @"tooltip";
                hr.title = nsStr(tip[@"text"]);
                hr.rect = CGRectMake(padX + nsDouble(tip[@"x"]) * _sceneScale,
                                     _sceneOffsetY + nsDouble(tip[@"y"]) * _sceneScale,
                                     nsDouble(tip[@"w"]) * _sceneScale,
                                     nsDouble(tip[@"h"]) * _sceneScale);
                [_hits addObject:hr];
            }
        }
    }

    CGFloat totalH = ceil(_sceneOffsetY + sceneH + 12.0);
    _logicalSize = NSMakeSize(_viewportW, totalH);
    [self setFrameSize:_logicalSize];
    self.layer.contentsScale = 1.0;
    [self setNeedsDisplay:YES];
}

- (void)applyBinaryBeat:(id)beatValue withJSC:(OfficeJSC *)jsc {
    if (!beatValue || !_sceneBuf) return;
    id<OfficeJSValStub> bv = beatValue;
    NSData *bData = [jsc copyTypedArrayFloatData:[bv objectForKeyedSubscript:@"buf"]];
    if (!bData) return;
    NSArray<NSString *> *strs = [jsc readStringArray:[bv objectForKeyedSubscript:@"strings"]];
    _sceneBuf = [[OfficeBinBuf alloc] initWithFloatData:bData strings:strs];

    BOOL full = [[bv objectForKeyedSubscript:@"full"] toBool];
    int dirtyCount = jsIntVal([bv objectForKeyedSubscript:@"dirtyCount"]);
    NSData *dData = (!full && dirtyCount > 0)
        ? [jsc copyTypedArrayFloatData:[bv objectForKeyedSubscript:@"dirty"]]
        : nil;
    if (dData) {
        const float *dFloats = (const float *)dData.bytes;
        size_t dCount = dData.length / sizeof(float);
        CGFloat padX = 10.0;
        for (int k = 0; k < dirtyCount && (size_t)(k * 4 + 3) < dCount; k++) {
            CGFloat x0 = dFloats[k * 4], y0 = dFloats[k * 4 + 1];
            CGFloat x1 = dFloats[k * 4 + 2], y1 = dFloats[k * 4 + 3];
            if (x1 > x0 && y1 > y0) {
                NSRect nr = NSMakeRect(padX + x0 * _sceneScale - 1.0,
                                       _sceneOffsetY + y0 * _sceneScale - 1.0,
                                       (x1 - x0) * _sceneScale + 2.0,
                                       (y1 - y0) * _sceneScale + 2.0);
                [self setNeedsDisplayInRect:nr];
            }
        }
    } else {
        [self setNeedsDisplayInRect:NSMakeRect(10.0, _sceneOffsetY, _sceneW * _sceneScale, _sceneH * _sceneScale)];
    }
}

- (void)drawRect:(NSRect)dirtyRect {
    CGContextRef ctx = [NSGraphicsContext currentContext].CGContext;
    if (!ctx) return;
    CGFloat padX = 10.0;

    CGContextSaveGState(ctx);
    CGContextSetFillColorSpace(ctx, _cs);
    CGContextSetRGBFillColor(ctx, 0.098, 0.098, 0.098, 1.0);
    CGContextFillRect(ctx, dirtyRect);

    for (OfficeBinLayer *layer in _deckLayers) {
        NSRect lr = NSMakeRect(padX, layer.offsetY, layer.width * layer.scale, layer.height * layer.scale);
        if (!NSIntersectsRect(dirtyRect, lr)) continue;
        CGContextSaveGState(ctx);
        CGContextTranslateCTM(ctx, padX, layer.offsetY);
        CGContextScaleCTM(ctx, layer.scale, layer.scale);
        drawBinStream(ctx, _cs, layer.buf.data, layer.buf.count, layer.buf.strings,
                      layer.patterns, CGContextGetCTM(ctx));
        CGContextRestoreGState(ctx);
    }

    if (_sceneBuf && _sceneW > 0) {
        NSRect sr = NSMakeRect(padX, _sceneOffsetY, _sceneW * _sceneScale, _sceneH * _sceneScale);
        if (NSIntersectsRect(dirtyRect, sr)) {
            CGContextSaveGState(ctx);
            CGContextTranslateCTM(ctx, padX, _sceneOffsetY);
            CGContextScaleCTM(ctx, _sceneScale, _sceneScale);
            CGContextClipToRect(ctx, CGRectMake(0, 0, _sceneW, _sceneH));
            CGContextSetFillColorSpace(ctx, _cs);
            CGContextSetRGBFillColor(ctx, _sceneBgR, _sceneBgG, _sceneBgB, _sceneBgA);
            CGContextFillRect(ctx, CGRectMake(0, 0, _sceneW, _sceneH));
            drawBinStream(ctx, _cs, _sceneBuf.data, _sceneBuf.count, _sceneBuf.strings,
                          _scenePats, CGContextGetCTM(ctx));
            CGContextRestoreGState(ctx);
        }
    }
    CGContextRestoreGState(ctx);
}

- (void)mouseMoved:(NSEvent *)event {
    NSPoint p = [self convertPoint:event.locationInWindow fromView:nil];
    NSString *tip = nil;
    for (OfficeHitRect *hr in [_hits reverseObjectEnumerator]) {
        if (CGRectContainsPoint(hr.rect, p)) {
            if (hr.title.length > 0) { tip = hr.title; break; }
            if ([hr.kind isEqualToString:@"deck"]) break;
        }
    }
    if (![tip isEqualToString:self.toolTip]) self.toolTip = tip;
}

- (void)mouseDown:(NSEvent *)event {
    NSPoint p = [self convertPoint:event.locationInWindow fromView:nil];
    for (OfficeHitRect *hr in [_hits reverseObjectEnumerator]) {
        if (!CGRectContainsPoint(hr.rect, p)) continue;
        if ([hr.kind isEqualToString:@"deck"] && hr.deckId && hr.zoneId) {
            [self.delegate officeCGViewDidClickDeck:hr.deckId zoneId:hr.zoneId back:hr.back];
            return;
        }
        if ([hr.kind isEqualToString:@"conversation"] && hr.key.length > 0) {
            [self.delegate officeCGViewDidClickConversationKey:hr.key];
            return;
        }
    }
}

- (void)keyDown:(NSEvent *)event {
    NSString *chars = event.charactersIgnoringModifiers;
    if (chars.length == 1 && !(event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl))) {
        [self.delegate officeCGViewDidPressKey:chars.lowercaseString];
        return;
    }
    [super keyDown:event];
}

@end
