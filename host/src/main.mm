// klang-test-host: loads one plug-in, plays through it, and says what it saw, as JSON on its standard output. It runs
// for one plug-in and ends, so one that crashes or hangs takes nothing with it: whoever starts it sees how it ended.
//
//   klang-test-host describe <bundle>            what the bundle holds
//   klang-test-host play <bundle> <native ID> [<folder>]
//                                                loads it, plays, moves every control, saves and opens its settings;
//                                                and leaves its sound and its settings in the folder
//   klang-test-host after <bundle> <native ID> <folder>
//                                                the version after the one that left them: whether it opens those
//                                                settings, and how far its sound is from that, as it comes and with them
//   klang-test-host controls <bundle> <native ID>
//                                                its controls, in its own words
//   klang-test-host record <bundle> <native ID> <folder> [<control>=<words>…]
//                                                plays the folder's sound or notes through it, as a DAW would (record.h)
//   klang-test-host picture [--sharp] <bundle> <native ID> <folder> [<settings>]
//                                                its window while it plays, as picture.png in the folder (picture.mm)
#include "picture.h"
#include "playing.h"
#include "record.h"
#include <cmath>
#include <unistd.h>

namespace {
constexpr size_t kLength = size_t(kRate * 3.25), kLoudest = size_t(kRate * 0.5), kLoudestEnd = size_t(kRate * 2.7);
constexpr size_t kMostMoved = 1000;
constexpr unsigned kLongest = 600;

/** Silence, a tone, a sweep, noise, silence: the same every time. */
Sound material(int channels) {
  const int length = int(kLength);
  Sound all((size_t)channels, std::vector<float>((size_t)length));
  uint32_t random = 1;
  double phase = 0;
  for (int i = 0; i < length; i++) {
    const double t = i / kRate;
    double value = 0;
    if (t >= 0.25 && t < 1.25) phase += 440 / kRate, value = sin(2 * M_PI * phase);
    else if (t >= 1.25 && t < 2.25) phase += 20 * pow(1000, t - 1.25) / kRate, value = sin(2 * M_PI * phase);
    else if (t >= 2.25 && t < 2.75) random = random * 1664525 + 1013904223, value = int32_t(random) / 2147483648.0;
    for (int channel = 0; channel < channels; channel++)
      all[size_t(channel)][size_t(i)] = float(value * (channel % 2 ? 0.2 : 0.25));
  }
  return all;
}
struct Level {
  double peak = 0, sum = 0;
  size_t count = 0, broken = 0;
  void add(const Sound& sound, int frames) {
    for (const auto& channel : sound)
      for (int i = 0; i < frames; i++) {
        const double value = channel[size_t(i)];
        if (!std::isfinite(value)) {
          broken++;
          continue;
        }
        peak = std::max(peak, std::fabs(value));
        sum += value * value;
        count++;
      }
  }
  double rms() const { return count ? sqrt(sum / double(count)) : 0; }
};
/** The whole of it through the plug-in. An instrument gets a note besides. */
Sound played(Instance& instance, const Sound& in) {
  Sound all((size_t)instance.outputs, std::vector<float>(kLength));
  onItsOwnThread([&] {
    Block block(instance);
    for (size_t at = 0; at + kFrames <= kLength; at += kFrames) {
      if (at == kFrames * 24) instance.note(true);
      if (at == kFrames * 200) instance.note(false);
      block.play(in, at);
      for (size_t channel = 0; channel < all.size(); channel++)
        std::copy_n(block.out[channel].begin(), kFrames, all[channel].begin() + long(at));
    }
  });
  return all;
}
// Within what JSON can say: a sound without end is 400.
NSNumber* decibels(double level) { return @(level > 0 ? std::clamp(20 * log10(level), -400.0, 400.0) : -400.0); }
NSArray* described(Bundle& bundle) {
  NSMutableArray* all = [NSMutableArray array];
  for (const auto& each : bundle.components()) {
    const id kind = each.kind.empty() ? (id)NSNull.null : (id)text(each.kind);
    [all addObject:@{
      @"nativeId" : text(each.id),
      @"name" : text(each.name),
      @"maker" : text(each.maker),
      @"version" : text(each.version),
      @"kind" : kind
    }];
  }
  return all;
}

// What one version leaves for the next to be held against: its sound as it comes, channel after channel; its settings with
// every control at an end; and the settings and the sound with every control moved a little, as somebody would have it.
NSString* soundIn(const std::string& folder) { return [text(folder) stringByAppendingPathComponent:@"sound.f32"]; }
NSString* settingsIn(const std::string& folder) { return [text(folder) stringByAppendingPathComponent:@"settings"]; }
NSString* movedSoundIn(const std::string& folder) { return [text(folder) stringByAppendingPathComponent:@"moved.f32"]; }
NSString* movedSettingsIn(const std::string& folder) { return [text(folder) stringByAppendingPathComponent:@"moved"]; }
void leave(NSData* what, NSString* at) {
  if (![what writeToFile:at atomically:YES]) throw Problem("Its sound and settings can't be written.");
}
void leave(const Sound& sound, NSString* at) {
  NSMutableData* all = [NSMutableData data];
  for (const auto& channel : sound) [all appendBytes:channel.data() length:channel.size() * sizeof(float)];
  leave(all, at);
}
void leave(const std::vector<uint8_t>& settings, NSString* at) {
  leave([NSData dataWithBytes:settings.data() length:settings.size()], at);
}
NSData* left(NSString* at) {
  NSData* what = [NSData dataWithContentsOfFile:at];
  if (!what) throw Problem("Nothing was left there to be held against.");
  return what;
}
std::vector<uint8_t> settingsLeft(NSString* at) {
  NSData* what = left(at);
  const auto* bytes = static_cast<const uint8_t*>(what.bytes);
  return std::vector<uint8_t>(bytes, bytes + what.length);
}
Sound soundLeft(NSString* at) {
  NSData* what = left(at);
  const float* all = static_cast<const float*>(what.bytes);
  Sound sound;
  for (size_t channel = 0; channel < what.length / sizeof(float) / kLength; channel++)
    sound.emplace_back(all + channel * kLength, all + (channel + 1) * kLength);
  return sound;
}
/** How far two sounds are apart at most. One that is no number is like another, and like nothing else. */
double between(const Sound& a, const Sound& b) {
  double most = 0;
  for (size_t channel = 0; channel < std::min(a.size(), b.size()); channel++)
    for (size_t i = 0; i < std::min(a[channel].size(), b[channel].size()); i++) {
      const float one = a[channel][i], other = b[channel][i];
      if (std::isfinite(one) && std::isfinite(other)) most = std::max(most, std::fabs(double(one) - other));
      else if (std::isfinite(one) != std::isfinite(other)) return INFINITY;
    }
  return most;
}
/** Opens settings, and waits until they count: some open them later, on a timer or with the next sound. */
bool opens(Instance& of, const std::vector<uint8_t>& settings, bool& same) {
  if (!of.load(settings)) return false;
  const Sound in = material(of.inputs);
  // One that didn't save the same again before isn't waited for as long.
  const int most = same ? 20 : 4;
  same = false;
  for (int tries = 0; tries < most && !same; tries++) {
    breathe(of, 0.1);
    onItsOwnThread([&] { Block(of).play(in, 0); });
    same = of.save() == settings;
  }
  return true;
}
/** What a new one plays with these settings; and by how much it says it holds that back. */
struct With {
  bool opened = false;
  Sound sound;
  double delay = 0;
  With(Bundle& bundle, const std::string& nativeId, const std::vector<uint8_t>& settings, bool& same) {
    auto one = bundle.make(nativeId, kRate, kFrames);
    one->parameters();
    breathe(*one);
    if (!(opened = opens(*one, settings, same))) return;
    sound = played(*one, material(one->inputs));
    breathe(*one);
    delay = one->latency();
  }
};
NSDictionary* valuesOf(Instance& of, const std::vector<Parameter>& parameters) {
  NSMutableDictionary* all = [NSMutableDictionary dictionary];
  for (size_t i = 0; i < parameters.size(); i++)
    if (parameters[i].moves) all[text(parameters[i].id)] = number(of.get(i));
  return all;
}

NSDictionary* tried(Bundle& bundle, const std::string& nativeId, const std::string& folder) {
  auto first = bundle.make(nativeId, kRate, kFrames);
  breathe(*first);
  const auto parameters = first->parameters();
  NSMutableArray* controls = [NSMutableArray array];
  for (const auto& each : parameters)
    [controls addObject:@{
      @"id" : text(each.id), @"name" : text(each.name), @"least" : number(each.least), @"most" : number(each.most),
      @"usual" : number(each.usual), @"moves" : @(each.moves)
    }];

  // As it comes, on sound a person would hear.
  const Sound in = material(first->inputs);
  Level level;
  const Sound out = played(*first, in);
  level.add(out, int(kLength));
  if (!folder.empty()) leave(out, soundIn(folder));
  // Now, and not once every control was at its ends: that is another delay.
  breathe(*first);
  const double delay = first->latency();

  // Another one plays the same: what isn't, plays differently every time by design, or by chance.
  double differs = 0;
  {
    auto other = bundle.make(nativeId, kRate, kFrames);
    breathe(*other);
    differs = between(out, played(*other, in));
  }

  // Every control to its ends, while it plays: an instrument a note, struck again as it dies away. Of very many
  // controls, some from all over.
  std::vector<size_t> moving;
  for (size_t i = 0; i < parameters.size(); i++)
    if (parameters[i].moves) moving.push_back(i);
  const size_t all = moving.size(), step = std::max<size_t>(1, (all + kMostMoved - 1) / kMostMoved);
  Level moved;
  size_t count = 0;
  onItsOwnThread([&] {
    Block block(*first);
    size_t at = kLoudest;
    for (size_t i = 0; i < all; i += step, count++) {
      const auto& each = parameters[moving[i]];
      if (count % 8 == 0) {
        if (count) first->note(false);
        first->note(true);
        block.play(in, at);
        moved.add(block.out, kFrames);
      }
      for (double value : {each.least, each.most, each.usual}) {
        first->set(moving[i], value);
        at = at + kFrames * 2 > kLoudestEnd ? kLoudest : at + kFrames;
        block.play(in, at);
        moved.add(block.out, kFrames);
      }
    }
    if (count) first->note(false);
  });
  breathe(*first);

  // Each control at the end farther from its usual place, which every kind of control can hold; saved; and opened in
  // another one. What moved and isn't there again was lost.
  NSMutableDictionary* state = [NSMutableDictionary dictionary];
  const auto moveAll = [&](double by) {
    for (size_t i : moving) {
      const auto& each = parameters[i];
      const double end = each.usual - each.least > each.most - each.usual ? each.least : each.most;
      first->set(i, each.usual + (end - each.usual) * by);
    }
    onItsOwnThread([&] {
      Block block(*first);
      for (int i = 0; i < 8; i++) block.play(in, 0);
    });
    breathe(*first, 0.5);  // what a plug-in saves follows its controls on a timer
  };
  moveAll(1);
  try {
    const auto saved = first->save();
    if (!folder.empty()) {
      leave(saved, settingsIn(folder));
      state[@"values"] = valuesOf(*first, parameters);
    }
    auto other = bundle.make(nativeId, kRate, kFrames);
    other->parameters();
    breathe(*other);
    // One that saves what a new one saves has saved nothing of what was set, however well that opens.
    state[@"kept"] = @(other->save() != saved);
    state[@"opens"] = @(other->load(saved));
    // Some open them later, on a timer or with the next sound: they get two seconds, or until every control is where
    // it was.
    NSMutableArray* lost = [NSMutableArray array];
    bool same = false;
    for (int tries = 0; tries < 20; tries++) {
      breathe(*other, 0.1);
      onItsOwnThread([&] { Block(*other).play(in, 0); });
      [lost removeAllObjects];
      for (size_t i : moving) {
        const auto& each = parameters[i];
        if (std::fabs(other->get(i) - first->get(i)) > 0.01 * std::fabs(each.most - each.least)) [lost addObject:text(each.id)];
      }
      same = other->save() == saved;
      if (same && !lost.count) break;
    }
    state[@"same"] = @(same);
    state[@"bytes"] = @(saved.size());
    state[@"lost"] = lost;
    // What a plug-in shows of its controls can be behind what it does: then it is heard, too.
    if ((!folder.empty() || lost.count) && [state[@"opens"] boolValue]) {
      // At its ends a control may switch everything off. A little way there it is as somebody has it.
      moveAll(0.25);
      const auto little = first->save();
      const With one(bundle, nativeId, little, same), again(bundle, nativeId, little, same);
      if (!folder.empty()) {
        leave(little, movedSettingsIn(folder));
        leave(one.sound, movedSoundIn(folder));
      }
      Level loud;
      loud.add(one.sound, int(kLength));
      state[@"moved"] = @{
        @"again" : decibels(between(one.sound, again.sound)),
        @"delay" : number(one.delay),
        @"peak" : decibels(loud.peak),
        @"apart" : decibels(between(played(*first, in), one.sound)),
        @"changed" : decibels(between(out, one.sound))
      };
    }
  } catch (const Problem& problem) {
    state[@"problem"] = text(problem.what());
  }
  return @{
    @"inputs" : @(first->inputs),
    @"outputs" : @(first->outputs),
    @"delay" : number(delay),
    @"controls" : controls,
    @"sound" : @{@"peak" : decibels(level.peak), @"level" : decibels(level.rms()), @"broken" : @(level.broken)},
    @"again" : decibels(differs),
    @"moved" : @{@"controls" : @(count), @"peak" : decibels(moved.peak), @"broken" : @(moved.broken)},
    @"state" : state,
  };
}
NSDictionary* after(Bundle& bundle, const std::string& nativeId, const std::string& folder) {
  NSMutableDictionary* said = [NSMutableDictionary dictionary];
  {
    auto fresh = bundle.make(nativeId, kRate, kFrames);
    breathe(*fresh);
    const Sound was = soundLeft(soundIn(folder));
    said[@"channels"] = @(was.size());
    said[@"apart"] = decibels(between(played(*fresh, material(fresh->inputs)), was));
  }
  // One that saves none left none.
  const auto has = [](NSString* at) { return [NSFileManager.defaultManager fileExistsAtPath:at]; };
  bool same = true;
  if (has(settingsIn(folder))) {
    auto other = bundle.make(nativeId, kRate, kFrames);
    const auto parameters = other->parameters();
    breathe(*other);
    said[@"opens"] = @(opens(*other, settingsLeft(settingsIn(folder)), same));
    said[@"values"] = valuesOf(*other, parameters);
  }
  if (has(movedSettingsIn(folder))) {
    const With one(bundle, nativeId, settingsLeft(movedSettingsIn(folder)), same);
    said[@"moved"] = @{
      @"opens" : @(one.opened),
      @"apart" : decibels(between(one.sound, soundLeft(movedSoundIn(folder)))),
      @"delay" : number(one.delay)
    };
  }
  return said;
}
std::unique_ptr<Bundle> opened(const std::string& path) {
  const std::string ending = text(path).pathExtension.lowercaseString.UTF8String;
  if (ending == "component") return openAudioUnit(path);
  if (ending == "vst3") return openVst3(path);
  if (ending == "clap") return openClap(path);
  throw Problem("Its name ends in none of .component, .vst3 and .clap.");
}
}  // namespace

int main(int count, const char** words) {
  @autoreleasepool {
    const std::string command = count > 2 ? words[1] : "";
    const bool sharp = command == "picture" && !strcmp(words[2], "--sharp");
    // From here on the words lie as without it.
    if (sharp) words++, count--;
    if (!(command == "describe" && count == 3) && !(command == "play" && (count == 4 || count == 5)) &&
        !(command == "after" && count == 5) && !(command == "settings" && count == 5) && !(command == "controls" && count == 4) &&
        !(command == "picture" && (count == 5 || count == 6)) && !(command == "record" && count >= 5)) {
      fputs("klang-test-host describe <bundle>\nklang-test-host play <bundle> <native ID> [<folder>]\n"
            "klang-test-host after <bundle> <native ID> <folder>\nklang-test-host controls <bundle> <native ID>\n"
            "klang-test-host settings <bundle> <native ID> <folder>\n"
            "klang-test-host record <bundle> <native ID> <folder> [<control>=<value>...]\n"
            "klang-test-host picture [--sharp] <bundle> <native ID> <folder> [<settings>]\n",
            stderr);
      return 2;
    }
    // Whoever waits for it may be gone: then it ends by itself.
    alarm(kLongest);
    // What a plug-in prints is not the answer: that goes out by a way of its own.
    const int answer = dup(STDOUT_FILENO);
    dup2(STDERR_FILENO, STDOUT_FILENO);
    NSMutableDictionary* said = [NSMutableDictionary dictionary];
    said[@"host"] = @"klang-test-host/1";
#if defined(__arm64__)
    said[@"processor"] = @"arm64";
#else
    said[@"processor"] = @"x86_64";
#endif
    int code = 0;
    try {
      auto bundle = opened(words[2]);
      said[@"format"] = text(bundle->format());
      if (command == "describe") said[@"components"] = described(*bundle);
      else if (command == "after") [said addEntriesFromDictionary:after(*bundle, words[3], words[4])];
      else if (command == "controls") said[@"controls"] = controlsOf(*bundle, words[3]);
      else if (command == "settings") leave(settingsOf(*bundle, words[3]), settingsIn(words[4]));
      else if (command == "picture")
        [said addEntriesFromDictionary:pictured(*bundle, words[3], words[4], count == 6 ? words[5] : "", sharp)];
      else if (command == "record")
        [said addEntriesFromDictionary:recorded(*bundle, words[3], words[4], {words + 5, words + count})];
      else [said addEntriesFromDictionary:tried(*bundle, words[3], count == 5 ? words[4] : "")];
    } catch (const std::exception& problem) {
      said[@"problem"] = text(problem.what());
      code = 1;
    }
    NSData* json = [NSJSONSerialization dataWithJSONObject:said options:NSJSONWritingSortedKeys error:nil];
    [[[NSFileHandle alloc] initWithFileDescriptor:answer] writeData:json];
    // Straight out: what plug-ins do when a process unwinds is not what is tried here.
    _exit(code);
  }
}
