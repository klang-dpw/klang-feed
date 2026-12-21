#include "host.h"
#import <Foundation/Foundation.h>

std::string hexOf(const uint8_t* bytes, size_t count) {
  static const char digits[] = "0123456789abcdef";
  std::string text;
  for (size_t i = 0; i < count; i++) {
    text += digits[bytes[i] >> 4];
    text += digits[bytes[i] & 15];
  }
  return text;
}

CFBundleRef loadBundle(const std::string& path) {
  NSURL* url = [NSURL fileURLWithPath:@(path.c_str()) isDirectory:YES];
  CFBundleRef bundle = CFBundleCreate(nullptr, (__bridge CFURLRef)url);
  if (!bundle) throw Problem("It is no bundle.");
  CFErrorRef error = nullptr;
  if (!CFBundleLoadExecutableAndReturnError(bundle, &error)) {
    NSError* why = CFBridgingRelease(error);
    std::string says = why.localizedDescription.UTF8String ?: "macOS did not load it.";
    CFRelease(bundle);
    throw Problem(says);
  }
  // Never unloaded: many plug-ins leave threads and classes behind, and the process ends soon.
  return bundle;
}
void* functionIn(CFBundleRef bundle, const char* name) {
  return CFBundleGetFunctionPointerForName(bundle, (__bridge CFStringRef) @(name));
}
