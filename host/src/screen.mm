// A screen with two pixels to a point. What a plug-in draws is as sharp as the screen its window is on, and a Mac in a data
// centre has a plain one, or none. macOS makes such a screen for whoever asks (as it does for a second Mac's or an iPad's), but
// tells nobody how: its classes are looked up by name, and without them pictures are as sharp as before.
#include "screen.h"
#include <cmath>

@protocol VirtualDisplayDescriptor <NSObject>
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, copy) NSString* name;
@property(nonatomic) unsigned int maxPixelsWide, maxPixelsHigh, vendorID, productID, serialNum;
@property(nonatomic) CGSize sizeInMillimeters;
@end
@protocol VirtualDisplayMode <NSObject>
- (instancetype)initWithWidth:(unsigned int)width height:(unsigned int)height refreshRate:(double)rate;
@end
@protocol VirtualDisplaySettings <NSObject>
@property(nonatomic) unsigned int hiDPI;
@property(nonatomic, copy) NSArray* modes;
@end
@protocol VirtualDisplay <NSObject>
@property(nonatomic, readonly) unsigned int displayID;
- (instancetype)initWithDescriptor:(id)descriptor;
- (BOOL)applySettings:(id)settings;
@end

namespace {
/** In points: room for any plug-in's window. */
constexpr unsigned kWide = 2560, kHigh = 1600;

NSScreen* screenOf(CGDirectDisplayID display) {
  for (NSScreen* screen in NSScreen.screens)
    if ([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == display) return screen;
  return nil;
}
/** An app hears of a new screen as of a key that is pressed: only while it takes its events. */
void wait(double seconds) {
  NSDate* end = [NSDate dateWithTimeIntervalSinceNow:seconds];
  while (NSEvent* event = [NSApp nextEventMatchingMask:NSEventMaskAny
                                             untilDate:end
                                                inMode:NSDefaultRunLoopMode
                                               dequeue:YES])
    [NSApp sendEvent:event];
}
/** Of its modes, the one as large as ours with two pixels to a point: a new screen may begin with another. */
void sharpen(CGDirectDisplayID display) {
  NSDictionary* all = @{(__bridge NSString*)kCGDisplayShowDuplicateLowResolutionModes : @YES};
  NSArray* modes = CFBridgingRelease(CGDisplayCopyAllDisplayModes(display, (__bridge CFDictionaryRef)all));
  for (id each in modes) {
    auto mode = (__bridge CGDisplayModeRef)each;
    if (CGDisplayModeGetWidth(mode) != kWide || CGDisplayModeGetPixelWidth(mode) != 2 * kWide) continue;
    CGDisplaySetDisplayMode(display, mode, nullptr);
    return;
  }
}
}  // namespace

NSScreen* sharpScreen() {
  for (NSScreen* screen in NSScreen.screens)
    if (screen.backingScaleFactor >= 2) return screen;
  // As long as this program: the screen goes when the object does.
  static id<VirtualDisplay> display;
  Class describes = NSClassFromString(@"CGVirtualDisplayDescriptor"), sets = NSClassFromString(@"CGVirtualDisplaySettings"),
        modes = NSClassFromString(@"CGVirtualDisplayMode"), displays = NSClassFromString(@"CGVirtualDisplay");
  if (!describes || !sets || !modes || !displays) return nil;
  id<VirtualDisplayDescriptor> descriptor = [[describes alloc] init];
  descriptor.queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
  descriptor.name = @"Klang’s test host";
  descriptor.maxPixelsWide = 2 * kWide;
  descriptor.maxPixelsHigh = 2 * kHigh;
  descriptor.sizeInMillimeters = CGSizeMake(600, 375);
  descriptor.vendorID = 0x4b4c;
  descriptor.productID = 1;
  descriptor.serialNum = 1;
  display = [(id<VirtualDisplay>)[displays alloc] initWithDescriptor:descriptor];
  id<VirtualDisplaySettings> settings = [[sets alloc] init];
  settings.hiDPI = 1;
  settings.modes = @[ [(id<VirtualDisplayMode>)[modes alloc] initWithWidth:kWide height:kHigh refreshRate:60] ];
  if (!display || ![display applySettings:settings]) return nil;
  for (double waited = 0; waited < 5; waited += 0.25) {
    wait(0.25);
    NSScreen* screen = screenOf(display.displayID);
    if (screen.backingScaleFactor >= 2) return screen;
    if (screen) sharpen(display.displayID);
  }
  return nil;
}
