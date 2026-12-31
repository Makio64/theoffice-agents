#ifndef OFFICE_CGVIEW_H
#define OFFICE_CGVIEW_H

#import <AppKit/AppKit.h>

@class OfficeJSC;

NS_ASSUME_NONNULL_BEGIN

@protocol OfficeCGViewDelegate <NSObject>
- (void)officeCGViewDidClickDeck:(NSString *)deckId zoneId:(NSString *)zoneId back:(NSInteger)back;
- (void)officeCGViewDidClickConversationKey:(NSString *)key;
- (void)officeCGViewDidPressKey:(NSString *)key;
@end

/* Zero-WebKit native CoreGraphics + CoreText + CALayer (contentsScale=1.0, kCAFilterNearest)
 * direct drawRect: renderer over zero-copy Float32Array command buffers from OfficeJSC!
 * Eliminates CG Raster Data + CG Image duplicate copies (1 single CoreAnimation buffer). */
@interface OfficeCGView : NSView

@property (weak, nullable) id<OfficeCGViewDelegate> delegate;
@property (nonatomic, readonly) NSSize logicalSize;

/* Copies only compact Float32Array deck/scene commands & patterns; renders straight in drawRect:. */
- (void)applyBinaryTabDeck:(nullable id)tabDeck
                 lapseDeck:(nullable id)lapseDeck
                 stripDeck:(nullable id)stripDeck
                sceneValue:(nullable id)sceneValue
                   withJSC:(OfficeJSC *)jsc
                   atWidth:(CGFloat)viewportWidth;

/* Zero-copy dirty-rect beat update (triggers setNeedsDisplayInRect: on single CA backing!). */
- (void)applyBinaryBeat:(id)beatValue withJSC:(OfficeJSC *)jsc;

/* Release all command buffers, patterns, and backing immediately (hide / minimize / close). */
- (void)releaseBuffers;

@end

NS_ASSUME_NONNULL_END

#endif
