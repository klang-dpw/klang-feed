// What a VST3 plug-in is told of the song it plays in.
#pragma once
#include <cmath>
#include "pluginterfaces/vst/ivstprocesscontext.h"

namespace {
using namespace Steinberg;
/** After `at` samples, with music of `bpm` since sample `began`; 0: there is none. Then nothing plays, though there is a tempo:
    a plug-in that hears “it plays” and not where waits at the beginning for ever, and seems to be silent. */
inline Vst::ProcessContext songAt(int64 at, int64 began, double bpm, double rate) {
  Vst::ProcessContext now = {};
  now.state = Vst::ProcessContext::kTempoValid | Vst::ProcessContext::kTimeSigValid;
  now.sampleRate = rate;
  now.projectTimeSamples = at;
  now.tempo = bpm ? bpm : 120;
  now.timeSigNumerator = now.timeSigDenominator = 4;
  if (!bpm) return now;
  now.state |= Vst::ProcessContext::kPlaying | Vst::ProcessContext::kProjectTimeMusicValid | Vst::ProcessContext::kBarPositionValid;
  now.projectTimeSamples = at - began;
  now.projectTimeMusic = double(at - began) / rate * bpm / 60;
  now.barPositionMusic = std::floor(now.projectTimeMusic / 4) * 4;
  return now;
}
}  // namespace
