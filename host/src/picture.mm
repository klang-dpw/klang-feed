// The picture of a plug-in's window. It is shown for some seconds in front of everything, with sound going through it, and
// its image taken from the window server: many draw with the graphics card, which leaves nothing in the view itself; stop
// drawing where nobody could see them; or open their window only once a host plays.
#include "picture.h"
#import <AppKit/AppKit.h>
#include <dlfcn.h>
#include "playing.h"
#include "screen.h"

namespace {
constexpr double kShown = 6, kLongestWait = 14;

/** A chord that is not the same on both sides, so that whatever shows sound has something to show. */
void chord(Sound& in, double& at) {
  static constexpr double tones[] = {98, 147, 196.7, 293.1, 391};
  for (int i = 0; i < kFrames; i++, at++) {
    double sides[2] = {};
    int tone = 0;
    for (double hertz : tones) {
      tone++;
      for (int partial = 1; partial < 7; partial++)
        for (int side = 0; side < 2; side++)
          sides[side] += sin(2 * M_PI * hertz * partial * (side ? 1.003 : 1) * at / kRate + tone * (partial + side)) / partial;
    }
    for (size_t channel = 0; channel < in.size(); channel++)
      in[channel][size_t(i)] = float(0.05 * (0.8 * sides[channel % 2] + 0.3 * (sides[0] + sides[1])));
  }
}
// It is looked up, as newer SDKs hide it. A process may take its own windows without asking anybody.
NSBitmapImageRep* imageOf(NSWindow* window) {
  using Take = CGImageRef (*)(CGRect, uint32_t, uint32_t, uint32_t);
  static const auto take = (Take)dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
  if (!take) throw Problem("This macOS takes no picture of a window.");
  CGImageRef image = take(CGRectNull, kCGWindowListOptionIncludingWindow, uint32_t(window.windowNumber),
                          kCGWindowImageBoundsIgnoreFraming | kCGWindowImageBestResolution);
  if (!image) return nil;
  NSBitmapImageRep* made = [[NSBitmapImageRep alloc] initWithCGImage:image];
  CGImageRelease(image);
  return made;
}
/** Whether it is more than one colour, asked of a small copy. */
bool shows(NSBitmapImageRep* image) {
  constexpr size_t kSide = 64;
  std::vector<uint8_t> small(kSide * kSide * 4);
  CGColorSpaceRef colours = CGColorSpaceCreateDeviceRGB();
  CGContextRef into = CGBitmapContextCreate(small.data(), kSide, kSide, 8, kSide * 4, colours, uint32_t(kCGImageAlphaPremultipliedLast));
  CGColorSpaceRelease(colours);
  CGContextDrawImage(into, CGRectMake(0, 0, kSide, kSide), image.CGImage);
  CGContextRelease(into);
  int most = 0;
  for (size_t part = 0; part < 3; part++) {
    uint8_t least = 255, highest = 0;
    for (size_t i = part; i < small.size(); i += 4) least = std::min(least, small[i]), highest = std::max(highest, small[i]);
    most = std::max(most, highest - least);
  }
  return most > 8;
}
}  // namespace

NSDictionary* pictured(Bundle& bundle, const std::string& nativeId, const std::string& folder, const std::string& settings, bool sharp) {
  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  [NSApp finishLaunching];
  // Before the plug-in is there: many ask once how sharp the screen is.
  NSScreen* screen = sharp ? sharpScreen() : nil;
  if (sharp && !screen) throw Problem("This Mac has no Retina screen, and makes none.");
  auto instance = bundle.make(nativeId, kRate, kFrames);
  instance->parameters();
  breathe(*instance);
  if (!settings.empty()) {
    NSData* saved = [NSData dataWithContentsOfFile:text(settings)];
    if (saved.length < 4) throw Problem("Those settings can’t be read.");
    const auto* bytes = (const uint8_t*)saved.bytes;
    if (!instance->load({bytes, bytes + saved.length})) throw Problem("It doesn’t open those settings.");
    breathe(*instance, 1);
  }
  Block block(*instance);
  double at = 0, peak = 0;
  const auto play = [&](double seconds) {
    const double until = CFAbsoluteTimeGetCurrent() + seconds;
    while (CFAbsoluteTimeGetCurrent() < until) {
      onItsOwnThread([&] {
        chord(block.in, at);
        instance->process(block.in, block.out, kFrames);
      });
      for (const auto& channel : block.out)
        for (float value : channel)
          if (std::isfinite(value)) peak = std::max(peak, double(std::fabs(value)));
      breathe(*instance, double(kFrames) / kRate);
    }
  };
  play(0.2);
  const NSPoint corner = screen ? screen.frame.origin : NSZeroPoint;
  NSRect frame = NSMakeRect(corner.x + 40, corner.y + 40, 400, 300);
  NSWindow* window = [[NSWindow alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
  window.releasedWhenClosed = NO;
  window.level = NSFloatingWindowLevel;
  NSView* view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 400, 300)];
  window.contentView = view;
  const bool has = instance->show((__bridge void*)view, [=](int width, int height) {
    if (width < 1 || height < 1 || width > 8000 || height > 8000) return;
    [window setContentSize:NSMakeSize(width, height)];
    [view setFrameSize:NSMakeSize(width, height)];
  });
  if (!has) throw Problem("It has no window that can be shown here.");
  [window orderFrontRegardless];
  instance->note(true);
  NSBitmapImageRep* image = nil;
  for (double waited = 0; waited < kLongestWait; waited += 2) {
    play(waited ? 2 : kShown);
    image = imageOf(window);
    if (image && shows(image)) break;
  }
  if (!image || !shows(image)) throw Problem("Its window stays empty.");
  NSData* png = [image representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
  if (![png writeToFile:[text(folder) stringByAppendingPathComponent:@"picture.png"] atomically:YES])
    throw Problem("Its picture can’t be written.");
  return @{
    @"width" : @(image.pixelsWide),
    @"height" : @(image.pixelsHigh),
    @"points" : @[ @(view.frame.size.width), @(view.frame.size.height) ],
    @"scale" : @(window.backingScaleFactor),
    @"peak" : number(peak > 0 ? 20 * log10(peak) : -400),
  };
}
