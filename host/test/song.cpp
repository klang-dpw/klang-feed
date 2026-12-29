// What a VST3 plug-in is told of the song: that it plays, only together with where.
#include <cstdio>
#include "vst3-song.h"

int main() {
  using Now = Vst::ProcessContext;
  const Now none = songAt(48000, 0, 0, 48000), some = songAt(72000, 24000, 90, 48000);
  const bool right = !(none.state & Now::kPlaying) && none.state & Now::kTempoValid && none.tempo == 120 &&
                     some.state & Now::kPlaying && some.state & Now::kProjectTimeMusicValid &&
                     some.projectTimeSamples == 48000 && some.projectTimeMusic == 1.5 && some.barPositionMusic == 0 &&
                     songAt(48000 * 4, 0, 120, 48000).barPositionMusic == 8;
  puts(right ? "right" : "wrong");
  return right ? 0 : 1;
}
