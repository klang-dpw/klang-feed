// Playing through a plug-in: sound on a thread of its own, and the main thread there for the plug-in's messages.
#pragma once
#include "host.h"
#import <Foundation/Foundation.h>
#include <algorithm>
#include <cmath>
#include <functional>
#include <thread>

constexpr double kRate = 48000;
constexpr int kFrames = 512;
using Sound = std::vector<std::vector<float>>;

// A plug-in's window, timers and messages live on the main thread's run loop: it gets a moment of it.
inline void breathe(Instance& of, double seconds = 0.02) {
  for (double left = seconds; left > 0; left -= 0.02) {
    of.idle();
    CFRunLoopRunInMode(kCFRunLoopDefaultMode, std::min(left, 0.02), false);
  }
  of.idle();
}
// Sound is made on a thread of its own, as in a DAW. A problem there is this thread's.
inline void onItsOwnThread(const std::function<void()>& work) {
  std::exception_ptr fault;
  std::thread([&] {
    try {
      work();
    } catch (...) {
      fault = std::current_exception();
    }
  }).join();
  if (fault) std::rethrow_exception(fault);
}

/** One block's worth of sound on its way through. */
struct Block {
  explicit Block(Instance& of)
      : of(of), in((size_t)of.inputs, std::vector<float>(kFrames)), out((size_t)of.outputs, std::vector<float>(kFrames)) {}
  Instance& of;
  Sound in, out;
  void play(const Sound& sound, size_t at) {
    for (size_t channel = 0; channel < in.size(); channel++)
      std::copy_n(sound[channel].begin() + long(at), kFrames, in[channel].begin());
    of.process(in, out, kFrames);
  }
};
inline NSString* text(const std::string& of) {
  NSString* made = [NSString stringWithUTF8String:of.c_str()];
  return made ? made : @"?";
}
/** As MIDI has it. A note that begins is never silent: that would end it. */
inline uint8_t velocityOf(const Note& note) { return uint8_t(std::clamp(int(std::lround(note.velocity * 127)), 1, 127)); }
inline NSNumber* number(double value) { return std::isfinite(value) ? @(value) : @0; }
