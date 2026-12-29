#include "record.h"
#include "playing.h"
#include <atomic>
#include <chrono>
#include <fstream>

namespace {
constexpr int kSteps = 4000;    // a control is looked through in as many, for a value it can't be asked for
constexpr size_t kChoices = 40;  // one that says no more than so many things is a list of them

// Words.

NSString* plainly(const std::string& of) {
  NSString* said = [text(of) stringByReplacingOccurrencesOfString:@"\u2212" withString:@"-"];
  return [[said componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
              componentsJoinedByString:@""].lowercaseString;
}
/** "-24.0 dB" as a number and the rest. */
struct Said {
  explicit Said(const std::string& of) : all(plainly(of)) {
    NSScanner* scanner = [NSScanner scannerWithString:all];
    scanner.locale = nil;
    if ([all hasPrefix:@"+"]) scanner.scanLocation = 1;
    isNumber = [scanner scanDouble:&number] && std::isfinite(number);
    rest = [all substringFromIndex:isNumber ? scanner.scanLocation : 0];
  }
  NSString *all, *rest;
  double number = 0;
  bool isNumber = false;
};
/** How far what it says is from what was asked for; endless where it is another thing. */
double apart(const Said& asked, const Said& said) {
  if ([asked.all isEqualToString:said.all]) return 0;
  const bool alike = asked.isNumber && said.isNumber &&
                     (!asked.rest.length || !said.rest.length || [asked.rest isEqualToString:said.rest]);
  return alike ? std::fabs(asked.number - said.number) : INFINITY;
}
/** As near as makes no difference to who reads it. */
bool meets(const Said& asked, const Said& said) {
  return apart(asked, said) <= 0.005 * std::max(1.0, std::fabs(asked.number));
}

/** What can be set of a plug-in: its controls and, where it brings programs, which of them, as one more. */
class Controls {
 public:
  explicit Controls(Instance& of) : of_(of), all_(of.parameters()), own_(all_.size()), programs_(of.programs()) {
    if (programs_.size() > 1) all_.push_back({"program", "Program", 0, double(programs_.size() - 1), 0, true});
  }
  const std::vector<Parameter>& all() const { return all_; }
  bool isProgram(size_t index) const { return index == own_; }
  double get(size_t index) { return isProgram(index) ? double(chosen_) : of_.get(index); }
  std::string says(size_t index, double value) {
    return isProgram(index) ? programs_[std::min(size_t(std::lround(value)), programs_.size() - 1)] : of_.says(index, value);
  }
  bool valueOf(size_t index, const std::string& words, double& value) {
    if (!isProgram(index)) return of_.valueOf(index, words, value);
    for (size_t i = 0; i < programs_.size(); i++)
      if ([plainly(programs_[i]) isEqualToString:plainly(words)]) return value = double(i), true;
    return false;
  }
  void set(size_t index, double value) {
    if (isProgram(index)) of_.program(chosen_ = size_t(std::lround(value)));
    else of_.set(index, value);
  }

 private:
  Instance& of_;
  std::vector<Parameter> all_;
  size_t own_;
  std::vector<std::string> programs_;
  size_t chosen_ = 0;
};

/** The value at which a control says this: as the plug-in answers, or else found by going through all it says. */
double valueSaying(Controls& of, size_t index, const Parameter& control, const std::string& wanted) {
  const Said asked(wanted);
  double answer = 0;
  if (of.valueOf(index, wanted, answer) && answer >= control.least && answer <= control.most &&
      meets(asked, Said(of.says(index, answer))))
    return answer;
  double from = control.least, to = control.most, found = 0, nearest = INFINITY;
  // Once through all of it, and once through where it was nearest, as many controls are finer at one end.
  for (int round = 0; round < 2 && nearest != 0; round++) {
    const double step = (to - from) / kSteps;
    int first = -1, last = -1;
    for (int i = 0; i <= kSteps; i++) {
      const double is = apart(asked, Said(of.says(index, from + step * i)));
      if (is < nearest || (first < 0 && is == nearest && std::isfinite(is))) nearest = is, first = last = i;
      else if (is == nearest && last == i - 1) last = i;
    }
    if (first < 0) break;
    // In the middle of where it says so: at an edge it may say something else once it is set.
    found = from + step * (first + last) / 2;
    from = std::max(control.least, found - step * 2);
    to = std::min(control.most, found + step * 2);
  }
  const std::string says = std::isfinite(nearest) ? of.says(index, found) : "";
  if (says.empty())
    throw Problem(control.name + " never says \"" + wanted + "\". It goes from \"" + of.says(index, control.least) +
                  "\" to \"" + of.says(index, control.most) + "\".");
  if (!meets(asked, Said(says)))
    throw Problem(control.name + " can't be \"" + wanted + "\". The nearest is \"" + says + "\".");
  return found;
}

struct Set {
  size_t index;
  Parameter control;
  double value;
  std::string says;
};
Set wantedBy(Controls& of, const std::string& setting) {
  const auto& controls = of.all();
  const size_t equals = setting.find('=');
  if (equals == std::string::npos || !equals) throw Problem("\"" + setting + "\" is no <control>=<value>.");
  const bool plain = equals > 1 && setting[equals - 1] == ':';
  const std::string name = setting.substr(0, plain ? equals - 1 : equals), value = setting.substr(equals + 1);
  const bool byId = name[0] == '#';
  std::vector<size_t> found;
  for (size_t i = 0; i < controls.size(); i++)
    if (byId ? controls[i].id == name.substr(1) : controls[i].moves && [plainly(controls[i].name) isEqualToString:plainly(name)])
      found.push_back(i);
  if (found.empty()) throw Problem("It has no control " + name + ".");
  if (found.size() > 1) throw Problem("It has several controls called " + name + ": say which by its ID, as #" + controls[found[0]].id + ".");
  const auto& control = controls[found[0]];
  double at = 0;
  if (plain) {
    char* end = nullptr;
    at = strtod(value.c_str(), &end);
    if (end == value.c_str() || *end || !(at >= control.least && at <= control.most))
      throw Problem("\"" + value + "\" is no number that " + control.name + " takes.");
  } else {
    at = valueSaying(of, found[0], control, value);
  }
  return {found[0], control, at, of.says(found[0], at)};
}

// Sound.

/** While `work` plays on its own thread, the main one is there for the plug-in, as in a DAW. */
void served(Instance& of, const std::function<void()>& work) {
  std::atomic<bool> done = false;
  std::exception_ptr fault;
  std::thread sound([&] {
    try {
      work();
    } catch (...) {
      fault = std::current_exception();
    }
    done = true;
  });
  while (!done) {
    breathe(of, 0.005);
    // The run loop answers at once where nothing waits in it.
    std::this_thread::sleep_for(std::chrono::milliseconds(2));
  }
  sound.join();
  if (fault) std::rethrow_exception(fault);
}
/** Notes to play, and how fast the music is: what a sequencer says. */
struct Score {
  double bpm = 0;
  size_t length = 0;
  std::vector<Note> notes;  // in their order, each `at` its place in the whole
};
/** The first line has the tempo and the length, each other a note: where, on or off, its channel, key and velocity. */
Score scoreAt(NSString* path) {
  Score all;
  std::ifstream file(path.UTF8String);
  if (!(file >> all.bpm >> all.length) || !(all.bpm > 0) || !all.length) throw Problem("Its notes can't be read.");
  Note note;
  while (file >> note.at >> note.on >> note.channel >> note.key >> note.velocity) all.notes.push_back(note);
  if (!file.eof()) throw Problem("Its notes can't be read.");
  return all;
}
/**
 * Plays this over and over for so many frames, no faster than it sounds: some plug-ins load what they need in the
 * background meanwhile. Answers with what came out.
 */
Sound looped(Instance& of, const Sound& in, size_t length, size_t frames, const std::vector<Note>& notes = {}) {
  Sound all(size_t(of.outputs), std::vector<float>(frames));
  served(of, [&] {
    Block block(of);
    const auto began = std::chrono::steady_clock::now();
    for (size_t at = 0; at < frames; at += kFrames) {
      std::this_thread::sleep_until(began + std::chrono::duration<double>(double(at) / kRate));
      for (size_t channel = 0; channel < in.size(); channel++)
        for (size_t i = 0; i < size_t(kFrames); i++) block.in[channel][i] = in[channel][(at + i) % length];
      // Those of this block. It may hold the end and the beginning; what comes after the last frame would sound twice.
      std::vector<Note> now;
      for (Note note : notes) {
        note.at = int((size_t(note.at) + length - at % length) % length);
        if (note.at < kFrames && at + size_t(note.at) < frames) now.push_back(note);
      }
      std::stable_sort(now.begin(), now.end(), [](const Note& one, const Note& other) { return one.at < other.at; });
      for (const Note& note : now) of.play(note);
      of.process(block.in, block.out, kFrames);
      for (size_t channel = 0; channel < all.size(); channel++)
        std::copy_n(block.out[channel].begin(), std::min(size_t(kFrames), frames - at), all[channel].begin() + long(at));
    }
  });
  return all;
}
NSString* soundAt(const std::string& folder, NSString* name) {
  return [[text(folder) stringByAppendingPathComponent:name] stringByAppendingPathExtension:@"f32"];
}
/** `count` frames of a sound from `at` on, in so many channels: one that is alone goes into each. */
void leave(const Sound& sound, size_t at, size_t count, size_t channels, NSString* path) {
  NSMutableData* data = [NSMutableData dataWithLength:count * channels * sizeof(float)];
  float* into = (float*)data.mutableBytes;
  for (size_t i = 0; i < count; i++)
    for (size_t channel = 0; channel < channels; channel++) {
      const float value = sound[std::min(channel, sound.size() - 1)][at + i];
      if (!std::isfinite(value)) throw Problem("It plays what is no sound.");
      *into++ = value;
    }
  if (![data writeToFile:path atomically:YES]) throw Problem("What it played can't be written.");
}
}  // namespace

NSArray* controlsOf(Bundle& bundle, const std::string& nativeId) {
  auto one = bundle.make(nativeId, kRate, kFrames);
  Controls of(*one);
  const auto& controls = of.all();
  breathe(*one, 0.5);
  NSMutableArray* all = [NSMutableArray array];
  for (size_t i = 0; i < controls.size(); i++) {
    const auto& each = controls[i];
    if (!each.moves) continue;
    NSMutableDictionary* said = [@{
      @"id" : text(each.id), @"name" : text(each.name),
      @"least" : text(of.says(i, each.least)), @"usual" : text(of.says(i, each.usual)),
      @"most" : text(of.says(i, each.most)), @"now" : text(of.says(i, of.get(i)))
    } mutableCopy];
    NSMutableOrderedSet* choices = [NSMutableOrderedSet orderedSet];
    // Its programs are a list however many there are, each on a value of its own.
    const int steps = of.isProgram(i) ? int(each.most) : 1000;
    for (int step = 0; step <= steps && (of.isProgram(i) || choices.count <= kChoices); step++)
      [choices addObject:text(of.says(i, each.least + (each.most - each.least) * step / steps))];
    if (of.isProgram(i) || choices.count <= kChoices) said[@"choices"] = choices.array;
    [all addObject:said];
  }
  return all;
}

std::vector<uint8_t> settingsOf(Bundle& bundle, const std::string& nativeId) {
  auto one = bundle.make(nativeId, kRate, kFrames);
  // Many save only once they have played, or on a timer.
  looped(*one, Sound(size_t(one->inputs), std::vector<float>(1)), 1, size_t(kRate / 2));
  breathe(*one, 0.5);
  return one->save();
}

NSDictionary* recorded(Bundle& bundle, const std::string& nativeId, const std::string& folder,
                       const std::vector<std::string>& settings) {
  NSData* given = [NSData dataWithContentsOfFile:soundAt(folder, @"in")];
  NSString* notes = [text(folder) stringByAppendingPathComponent:@"in.notes"];
  const Score score = [NSFileManager.defaultManager fileExistsAtPath:notes] ? scoreAt(notes) : Score();
  const size_t length = given ? given.length / sizeof(float) / 2 : score.length;
  if (!length) throw Problem("There is nothing to play.");
  auto one = bundle.make(nativeId, kRate, kFrames, true);
  Controls controls(*one);
  // What only its window can set, such as a curve that is drawn: settings that were saved, opened before anything is set.
  NSData* saved = [NSData dataWithContentsOfFile:[text(folder) stringByAppendingPathComponent:@"in.state"]];
  if (saved) {
    breathe(*one);
    const uint8_t* bytes = (const uint8_t*)saved.bytes;
    if (!one->load({bytes, bytes + saved.length})) throw Problem("It doesn't open the settings that it is given.");
  }
  if (given && one->inputs < 1) throw Problem("It takes no sound in: give it notes, as a MIDI file.");
  if (one->inputs > 2 || one->outputs > 2 || one->outputs < 1) throw Problem("It is neither mono nor stereo.");
  // One that takes one channel is given both in one, and is held against just that.
  Sound in(size_t(one->inputs), std::vector<float>(length));
  const float* from = (const float*)given.bytes;
  for (size_t i = 0; given && i < length; i++)
    if (in.size() == 1) in[0][i] = (from[i * 2] + from[i * 2 + 1]) / 2;
    else in[0][i] = from[i * 2], in[1][i] = from[i * 2 + 1];

  const Sound silence(in.size(), std::vector<float>(1));
  const auto settle = [&] {
    looped(*one, silence, 1, size_t(kRate / 2));
    breathe(*one, 0.25);
  };
  settle();
  // One after the other: one control may change what another one means.
  std::vector<Set> all;
  for (const auto& each : settings) {
    all.push_back(wantedBy(controls, each));
    if (controls.isProgram(all.back().index) && all.size() > 1)
      throw Problem("Choose its program first: it moves every other control.");
    controls.set(all.back().index, all.back().value);
    settle();
  }
  NSMutableArray* set = [NSMutableArray array];
  for (const auto& each : all) {
    const std::string now = controls.says(each.index, controls.get(each.index));
    if (!meets(Said(each.says), Said(now)))
      throw Problem(each.control.name + " was set to \"" + each.says + "\", and says \"" + now + "\".");
    [set addObject:@{
      @"id" : text(each.control.id), @"name" : text(each.control.name), @"value" : @(each.value), @"says" : text(now)
    }];
  }
  const auto play = [&](size_t frames) {
    if (score.bpm) one->begin(score.bpm);
    return looped(*one, in, length, frames, score.notes);
  };
  // Once through with the music: some ask to be started anew, or say another delay, only then.
  play(length);
  breathe(*one, 0.25);
  if (one->restart()) settle();
  const double delay = one->latency();
  if (!(delay >= 0 && delay <= kRate * 10)) throw Problem("It says that it holds sound back by no time there is.");
  // The second time is kept: what went before runs into its beginning, as in a loop. And as much of a third as it holds back.
  const size_t begins = length + size_t(std::lround(delay));
  const Sound out = play(begins + length);
  breathe(*one);
  if (one->latency() != delay) throw Problem("It changed by how much it holds sound back while it played.");
  // Without sound to go in there is nothing before it, whatever else the plug-in could take.
  const size_t channels = size_t(std::max(given ? one->inputs : 1, one->outputs));
  if (given) leave(in, 0, length, channels, soundAt(folder, @"before"));
  leave(out, begins, length, channels, soundAt(folder, @"example"));
  NSMutableArray* programs = [NSMutableArray array];
  for (const auto& each : one->programs()) [programs addObject:text(each)];
  return @{
    @"channels" : @(channels), @"frames" : @(length), @"delay" : number(delay), @"set" : set, @"programs" : programs
  };
}
