// What the test host asks of a plug-in, the same for every format. Each format's file turns this into its own calls,
// using only the interfaces the format publishes: a plug-in is loaded, described, given sound, and let go.
#pragma once
#include <cstdint>
#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

struct Problem : std::runtime_error {
  using std::runtime_error::runtime_error;
};

struct Listed {
  std::string id;  // the native ID as klang-package/1 writes it
  std::string name, maker, version;
  std::string kind;  // effect, instrument, midi, or empty where it doesn't say
};
struct Parameter {
  std::string id, name;
  double least = 0, most = 1, usual = 0;
  bool moves = true;  // a person or a host may move it: not a reading, and not hidden
};

/** A note that begins or ends, so many samples into the next block. */
struct Note {
  int at = 0;
  bool on = true;
  int channel = 0, key = 60;
  double velocity = 0.8;  // of 1
};

class Instance {
 public:
  virtual ~Instance() = default;
  int inputs = 0, outputs = 0;  // of the main buses
  virtual double latency() = 0;  // in samples
  virtual std::vector<Parameter> parameters() = 0;
  virtual double get(size_t index) = 0;                // in the parameter's own range
  virtual void set(size_t index, double value) = 0;    // heard from the next block on; from any thread
  /** What the plug-in calls a value of a control, with its unit. */
  virtual std::string says(size_t index, double value) = 0;
  /** The value it takes such words for. False where it can't tell. */
  virtual bool valueOf(size_t index, const std::string& words, double& value) = 0;
  /** Starts it anew where it asked for that since. Not while it plays. */
  virtual bool restart() { return false; }
  virtual void play(const Note& note) = 0;
  void note(bool on) { play({0, on}); }  // middle C, heard from the next block on
  /** From the next block on, music of this tempo plays, in four quarters, from its beginning. Until then there is none. */
  virtual void begin(double bpm) = 0;
  /** Whole sets of settings it brings: what a synthesizer calls its presets. */
  virtual std::vector<std::string> programs() { return {}; }
  virtual void program(size_t /*which*/) {}
  virtual void idle() {}  // what waits for the main thread, on it
  virtual void process(const std::vector<std::vector<float>>& in, std::vector<std::vector<float>>& out,
                       int frames) = 0;
  virtual std::vector<uint8_t> save() = 0;
  virtual bool load(const std::vector<uint8_t>& state) = 0;  // whether it says that it did
  /** Puts its window into an NSView, having said how large that has to be, and says so again whenever it changes. False
      where it has none that this host can show. */
  virtual bool show(void* /*view*/, const std::function<void(int width, int height)>& /*sized*/) { return false; }
};

class Bundle {
 public:
  virtual ~Bundle() = default;
  virtual std::string format() = 0;
  virtual std::vector<Listed> components() = 0;
  /** `exports`: it is told that nobody waits for the sound, as when a DAW exports: one that works in the background may
      leave holes where it falls behind. */
  virtual std::unique_ptr<Instance> make(const std::string& id, double rate, int mostFrames, bool exports = false) = 0;
};

std::unique_ptr<Bundle> openAudioUnit(const std::string& path);
std::unique_ptr<Bundle> openVst3(const std::string& path);
std::unique_ptr<Bundle> openClap(const std::string& path);

std::string hexOf(const uint8_t* bytes, size_t count);
// The bundle's program, loaded by macOS as any host does. Throws with macOS's own words.
struct __CFBundle* loadBundle(const std::string& path);
void* functionIn(struct __CFBundle* bundle, const char* name);
