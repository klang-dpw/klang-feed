// CLAP. A plug-in is made, asked and saved on the main thread, and plays on another, as the format says.
#include "playing.h"
#include <atomic>
#include <clap/clap.h>
#include <cstring>
#include <deque>
#include <thread>
#import <Foundation/Foundation.h>

namespace {
const void* nothing(const clap_host_t*, const char*) { return nullptr; }
void quiet(const clap_host_t*) {}
/** What it asked the host for. */
struct Asked {
  std::atomic<bool> main = false, anew = false;
};
void askedMain(const clap_host_t* host) { static_cast<Asked*>(host->host_data)->main = true; }
void askedAnew(const clap_host_t* host) { static_cast<Asked*>(host->host_data)->anew = true; }

class Clap : public Instance {
 public:
  Clap(const clap_plugin_factory_t* factory, const std::string& id, double rate, int mostFrames, bool exports) {
    plugin_ = factory->create_plugin(factory, &host_, id.c_str());
    if (!plugin_) throw Problem("It made no plug-in.");
    if (!plugin_->init(plugin_)) {
      plugin_->destroy(plugin_);
      throw Problem("It did not begin.");
    }
    params_ = extension<clap_plugin_params_t>(CLAP_EXT_PARAMS);
    state_ = extension<clap_plugin_state_t>(CLAP_EXT_STATE);
    latency_ = extension<clap_plugin_latency_t>(CLAP_EXT_LATENCY);
    if (auto* notes = extension<clap_plugin_note_ports_t>(CLAP_EXT_NOTE_PORTS)) {
      clap_note_port_info_t info = {};
      if (notes->count(plugin_, true) && notes->get(plugin_, 0, true, &info))
        midi_ = !(info.supported_dialects & CLAP_NOTE_DIALECT_CLAP) && info.supported_dialects & CLAP_NOTE_DIALECT_MIDI;
    }
    if (auto* ports = extension<clap_plugin_audio_ports_t>(CLAP_EXT_AUDIO_PORTS)) {
      inputs = channels(ports, true, ins_);
      outputs = channels(ports, false, outs_);
    }
    if (exports)
      if (auto* render = extension<clap_plugin_render_t>(CLAP_EXT_RENDER)) render->set(plugin_, CLAP_RENDER_OFFLINE);
    rate_ = rate;
    most_ = uint32_t(mostFrames);
    if (!plugin_->activate(plugin_, rate_, 1, most_)) {
      plugin_->destroy(plugin_);
      throw Problem("It can’t be made ready to play.");
    }
    active_ = true;
    silence_.assign(size_t(mostFrames), 0);
    spare_.assign(size_t(mostFrames), 0);
  }
  ~Clap() override {
    // Where it played, and not here.
    if (playing_) std::thread([this] { plugin_->stop_processing(plugin_); }).join();
    if (active_) plugin_->deactivate(plugin_);
    plugin_->destroy(plugin_);
  }
  void idle() override {
    if (asked_.main.exchange(false)) plugin_->on_main_thread(plugin_);
  }
  double latency() override { return latency_ ? latency_->get(plugin_) : 0; }
  std::vector<Parameter> parameters() override {
    std::vector<Parameter> all;
    infos_.clear();
    for (uint32_t i = 0; params_ && i < params_->count(plugin_); i++) {
      clap_param_info_t info = {};
      if (!params_->get_info(plugin_, i, &info)) continue;
      infos_.push_back(info);
      all.push_back({std::to_string(info.id), info.name, info.min_value, info.max_value, info.default_value,
                     !(info.flags & (CLAP_PARAM_IS_READONLY | CLAP_PARAM_IS_HIDDEN))});
    }
    return all;
  }
  double get(size_t index) override {
    double value = 0;
    params_->get_value(plugin_, infos_.at(index).id, &value);
    return value;
  }
  void set(size_t index, double value) override {
    Event event = {};
    event.param.header = {sizeof(clap_event_param_value_t), 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_VALUE, 0};
    event.param.param_id = infos_.at(index).id;
    event.param.cookie = infos_.at(index).cookie;
    event.param.note_id = event.param.port_index = event.param.channel = event.param.key = -1;
    event.param.value = value;
    events_.push_back(event);
  }
  std::string says(size_t index, double value) override {
    char words[256] = {};
    return params_->value_to_text(plugin_, infos_.at(index).id, value, words, sizeof words) ? words : std::to_string(value);
  }
  bool valueOf(size_t index, const std::string& words, double& value) override {
    return params_->text_to_value(plugin_, infos_.at(index).id, words.c_str(), &value);
  }
  bool restart() override {
    if (!asked_.anew.exchange(false)) return false;
    if (playing_) std::thread([this] { plugin_->stop_processing(plugin_); }).join();
    playing_ = false;
    plugin_->deactivate(plugin_);
    if (!(active_ = plugin_->activate(plugin_, rate_, 1, most_))) throw Problem("It did not wake again.");
    return true;
  }
  void play(const Note& note) override {
    Event event = {};
    if (midi_) {
      event.midi.header = {sizeof(clap_event_midi_t), uint32_t(note.at), CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_MIDI, 0};
      event.midi.data[0] = uint8_t((note.on ? 0x90 : 0x80) | note.channel);
      event.midi.data[1] = uint8_t(note.key);
      event.midi.data[2] = note.on ? velocityOf(note) : 0;
      events_.push_back(event);
      return;
    }
    const uint16_t type = note.on ? CLAP_EVENT_NOTE_ON : CLAP_EVENT_NOTE_OFF;
    event.note.header = {sizeof(clap_event_note_t), uint32_t(note.at), CLAP_CORE_EVENT_SPACE_ID, type, 0};
    // Told apart by its key alone, as no two of one key sound at once.
    event.note.note_id = -1;
    event.note.channel = int16_t(note.channel);
    event.note.key = int16_t(note.key);
    event.note.velocity = note.velocity;
    events_.push_back(event);
  }
  void begin(double bpm) override {
    began_ = at_;
    bpm_ = bpm;
  }
  void process(const std::vector<std::vector<float>>& in, std::vector<std::vector<float>>& out, int frames) override {
    if (!playing_ && !(playing_ = plugin_->start_processing(plugin_))) throw Problem("It did not begin to play.");
    std::vector<std::vector<float*>> pointers;
    auto buffers = [&](const std::vector<uint32_t>& ports, bool input) {
      std::vector<clap_audio_buffer_t> all;
      for (size_t port = 0; port < ports.size(); port++) {
        std::vector<float*> data;
        for (uint32_t channel = 0; channel < ports[port]; channel++)
          data.push_back(port ? (input ? silence_ : spare_).data()
                              : input ? const_cast<float*>(in[channel].data()) : out[channel].data());
        pointers.push_back(std::move(data));
        clap_audio_buffer_t buffer = {};
        buffer.channel_count = ports[port];
        all.push_back(buffer);
      }
      return all;
    };
    auto from = buffers(ins_, true), to = buffers(outs_, false);
    // Taken only now, that no pointer moves any more.
    for (size_t i = 0; i < pointers.size(); i++)
      (i < from.size() ? from[i] : to[i - from.size()]).data32 = pointers[i].data();
    const clap_input_events_t given = {
        &events_,
        [](const clap_input_events_t* list) { return uint32_t(((std::deque<Event>*)list->ctx)->size()); },
        [](const clap_input_events_t* list, uint32_t i) {
          return (const clap_event_header_t*)&(*(std::deque<Event>*)list->ctx)[i];
        }};
    const clap_output_events_t taken = {nullptr, [](const clap_output_events_t*, const clap_event_header_t*) { return true; }};
    clap_process_t block = {};
    block.steady_time = at_;
    clap_event_transport_t music = {};
    if (bpm_) {
      const double seconds = double(at_ - began_) / rate_, beats = seconds * bpm_ / 60;
      music.header = {sizeof music, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_TRANSPORT, 0};
      music.flags = CLAP_TRANSPORT_HAS_TEMPO | CLAP_TRANSPORT_HAS_BEATS_TIMELINE | CLAP_TRANSPORT_HAS_SECONDS_TIMELINE |
                    CLAP_TRANSPORT_HAS_TIME_SIGNATURE | CLAP_TRANSPORT_IS_PLAYING;
      music.tempo = bpm_;
      music.song_pos_beats = clap_beattime(std::llround(beats * CLAP_BEATTIME_FACTOR));
      music.song_pos_seconds = clap_sectime(std::llround(seconds * CLAP_SECTIME_FACTOR));
      music.bar_number = int32_t(beats / 4);
      music.bar_start = clap_beattime(music.bar_number) * 4 * CLAP_BEATTIME_FACTOR;
      music.tsig_num = music.tsig_denom = 4;
      block.transport = &music;
    }
    block.frames_count = uint32_t(frames);
    block.audio_inputs = from.data();
    block.audio_outputs = to.data();
    block.audio_inputs_count = uint32_t(from.size());
    block.audio_outputs_count = uint32_t(to.size());
    block.in_events = &given;
    block.out_events = &taken;
    if (plugin_->process(plugin_, &block) == CLAP_PROCESS_ERROR) throw Problem("It says that it can’t play.");
    events_.clear();
    at_ += frames;
  }
  std::vector<uint8_t> save() override {
    std::vector<uint8_t> all;
    const clap_ostream_t into = {&all, [](const clap_ostream_t* stream, const void* bytes, uint64_t size) {
                                   auto* at = (std::vector<uint8_t>*)stream->ctx;
                                   at->insert(at->end(), (const uint8_t*)bytes, (const uint8_t*)bytes + size);
                                   return int64_t(size);
                                 }};
    if (!state_ || !state_->save(plugin_, &into)) throw Problem("It doesn’t save its settings.");
    return all;
  }
  bool load(const std::vector<uint8_t>& state) override {
    struct Reading {
      const std::vector<uint8_t>& of;
      size_t at;
    } reading = {state, 0};
    const clap_istream_t from = {&reading, [](const clap_istream_t* stream, void* into, uint64_t size) {
                                   auto* now = (Reading*)stream->ctx;
                                   const size_t left = std::min<size_t>(size, now->of.size() - now->at);
                                   memcpy(into, now->of.data() + now->at, left);
                                   now->at += left;
                                   return int64_t(left);
                                 }};
    return state_ && state_->load(plugin_, &from);
  }

 private:
  union Event {
    clap_event_header_t header;
    clap_event_param_value_t param;
    clap_event_note_t note;
    clap_event_midi_t midi;
  };
  const clap_plugin_t* plugin_ = nullptr;
  const clap_plugin_params_t* params_ = nullptr;
  const clap_plugin_state_t* state_ = nullptr;
  const clap_plugin_latency_t* latency_ = nullptr;
  std::vector<clap_param_info_t> infos_;
  std::vector<uint32_t> ins_, outs_;
  std::deque<Event> events_;
  std::vector<float> silence_, spare_;
  bool active_ = false, playing_ = false, midi_ = false;
  double rate_ = 0;
  uint32_t most_ = 0;
  Asked asked_;
  const clap_host_t host_ = {CLAP_VERSION, &asked_, "klang-test-host", "klang-feed", "", "1", nothing, askedAnew, quiet, askedMain};
  int64_t at_ = 0, began_ = 0;
  double bpm_ = 0;  // 0: no music plays

  template <class T>
  const T* extension(const char* name) {
    return static_cast<const T*>(plugin_->get_extension(plugin_, name));
  }
  int channels(const clap_plugin_audio_ports_t* ports, bool input, std::vector<uint32_t>& each) {
    for (uint32_t i = 0; i < ports->count(plugin_, input); i++) {
      clap_audio_port_info_t info = {};
      if (ports->get(plugin_, i, input, &info)) each.push_back(info.channel_count);
    }
    return each.empty() ? 0 : int(each[0]);
  }
};

class Claps : public Bundle {
 public:
  explicit Claps(const std::string& path) {
    const auto* entry = (const clap_plugin_entry_t*)CFBundleGetDataPointerForName(loadBundle(path), CFSTR("clap_entry"));
    if (!entry || !clap_version_is_compatible(entry->clap_version)) throw Problem("It is no CLAP this can load.");
    if (!entry->init(path.c_str())) throw Problem("It did not begin.");
    factory_ = (const clap_plugin_factory_t*)entry->get_factory(CLAP_PLUGIN_FACTORY_ID);
    if (!factory_) throw Problem("It makes no plug-ins.");
  }
  std::string format() override { return "CLAP"; }
  std::vector<Listed> components() override {
    std::vector<Listed> all;
    for (uint32_t i = 0; i < factory_->get_plugin_count(factory_); i++) {
      const auto* of = factory_->get_plugin_descriptor(factory_, i);
      if (!of) continue;
      Listed each = {of->id, of->name ?: "", of->vendor ?: "", of->version ?: "", ""};
      for (const char* const* feature = of->features; feature && *feature; feature++) {
        if (!strcmp(*feature, CLAP_PLUGIN_FEATURE_INSTRUMENT)) each.kind = "instrument";
        else if (!strcmp(*feature, CLAP_PLUGIN_FEATURE_NOTE_EFFECT)) each.kind = "midi";
        else if (!strcmp(*feature, CLAP_PLUGIN_FEATURE_AUDIO_EFFECT)) each.kind = "effect";
        else continue;
        break;
      }
      all.push_back(each);
    }
    return all;
  }
  std::unique_ptr<Instance> make(const std::string& id, double rate, int mostFrames, bool exports) override {
    return std::make_unique<Clap>(factory_, id, rate, mostFrames, exports);
  }

 private:
  const clap_plugin_factory_t* factory_;
};
}  // namespace

std::unique_ptr<Bundle> openClap(const std::string& path) { return std::make_unique<Claps>(path); }
