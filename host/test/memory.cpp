// What a VST3 plug-in reads its settings from, asked as some do: on, until nothing comes.
#include <cstdio>
#include "vst3-memory.h"

int main() {
  const auto memory = owned(new Memory);
  char bytes[4] = {1, 2, 3, 4};
  int32 count = -1;
  bool right = memory->write(bytes, 4, &count) == kResultOk && count == 4;
  right = right && memory->seek(0, IBStream::kIBSeekSet, nullptr) == kResultOk;
  right = right && memory->read(bytes, 3, &count) == kResultOk && count == 3;
  right = right && memory->read(bytes, 4, &count) == kResultOk && count == 1 && bytes[0] == 4;
  right = right && memory->read(bytes, 4, &count) == kResultOk && count == 0;
  puts(right ? "right" : "wrong");
  return right ? 0 : 1;
}
