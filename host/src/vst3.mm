// VST3, by Steinberg's published interfaces alone.
#include "playing.h"
#include "vst3-memory.h"
#import <Foundation/Foundation.h>
#include <map>
#include <mutex>
#include "pluginterfaces/base/ipluginbase.h"
#include "pluginterfaces/gui/iplugview.h"
#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "pluginterfaces/vst/ivstcomponent.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivsthostapplication.h"
#include "pluginterfaces/vst/ivstmessage.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"
#include "pluginterfaces/vst/ivstprocesscontext.h"

using namespace Steinberg;
namespace Steinberg {
DEF_CLASS_IID(Vst::IComponent)
DEF_CLASS_IID(Vst::IAudioProcessor)
DEF_CLASS_IID(Vst::IEditController)
DEF_CLASS_IID(Vst::IComponentHandler)
DEF_CLASS_IID(Vst::IConnectionPoint)
DEF_CLASS_IID(Vst::IHostApplication)
DEF_CLASS_IID(Vst::IMessage)
DEF_CLASS_IID(Vst::IAttributeList)
DEF_CLASS_IID(Vst::IEventList)
DEF_CLASS_IID(Vst::IParameterChanges)
DEF_CLASS_IID(Vst::IParamValueQueue)
DEF_CLASS_IID(IPlugFrame)
DEF_CLASS_IID(IPlugView)
}  // namespace Steinberg

namespace {
std::string textOf(const Vst::TChar* text) {
  size_t length = 0;
  while (length < 128 && text[length]) length++;
  return [[NSString alloc] initWithCharacters:(const unichar*)text length:length].UTF8String ?: "";
}


class Attributes : public Ours<Vst::IAttributeList> {
 public:
  tresult PLUGIN_API setInt(AttrID id, int64 value) override { return whole_[id] = value, kResultOk; }
  tresult PLUGIN_API getInt(AttrID id, int64& value) override { return given(whole_, id, value); }
  tresult PLUGIN_API setFloat(AttrID id, double value) override { return real_[id] = value, kResultOk; }
  tresult PLUGIN_API getFloat(AttrID id, double& value) override { return given(real_, id, value); }
  tresult PLUGIN_API setString(AttrID id, const Vst::TChar* text) override {
    std::u16string all;
    while (*text) all += char16_t(*text++);
    return texts_[id] = all, kResultOk;
  }
  tresult PLUGIN_API getString(AttrID id, Vst::TChar* into, uint32 bytes) override {
    const auto at = texts_.find(id);
    if (at == texts_.end() || bytes < 2) return kResultFalse;
    const size_t count = std::min<size_t>(at->second.size(), bytes / 2 - 1);
    memcpy(into, at->second.data(), count * 2);
    into[count] = 0;
    return kResultOk;
  }
  tresult PLUGIN_API setBinary(AttrID id, const void* data, uint32 size) override {
    return bytes_[id] = {(const char*)data, (const char*)data + size}, kResultOk;
  }
  tresult PLUGIN_API getBinary(AttrID id, const void*& data, uint32& size) override {
    const auto at = bytes_.find(id);
    if (at == bytes_.end()) return kResultFalse;
    data = at->second.data();
    size = uint32(at->second.size());
    return kResultOk;
  }

 private:
  std::map<std::string, int64> whole_;
  std::map<std::string, double> real_;
  std::map<std::string, std::u16string> texts_;
  std::map<std::string, std::vector<char>> bytes_;
  template <class T>
  tresult given(const std::map<std::string, T>& all, AttrID id, T& into) {
    const auto at = all.find(id);
    if (at == all.end()) return kResultFalse;
    into = at->second;
    return kResultOk;
  }
};
class Message : public Ours<Vst::IMessage> {
 public:
  FIDString PLUGIN_API getMessageID() override { return id_.c_str(); }
  void PLUGIN_API setMessageID(FIDString id) override { id_ = id ? id : ""; }
  Vst::IAttributeList* PLUGIN_API getAttributes() override { return attributes_; }

 private:
  std::string id_;
  IPtr<Attributes> attributes_ = owned(new Attributes);
};
class Application : public Ours<Vst::IHostApplication> {
 public:
  tresult PLUGIN_API getName(Vst::String128 name) override {
    const char16_t* mine = u"klang-test-host";
    for (int i = 0; (name[i] = mine[i]); i++);
    return kResultOk;
  }
  tresult PLUGIN_API createInstance(TUID cid, TUID, void** made) override {
    if (FUnknownPrivate::iidEqual(cid, Vst::IMessage::iid)) return *made = static_cast<Vst::IMessage*>(new Message), kResultOk;
    if (FUnknownPrivate::iidEqual(cid, Vst::IAttributeList::iid))
      return *made = static_cast<Vst::IAttributeList*>(new Attributes), kResultOk;
    *made = nullptr;
    return kResultFalse;
  }
};
class Handler : public Ours<Vst::IComponentHandler> {
 public:
  tresult PLUGIN_API beginEdit(Vst::ParamID) override { return kResultOk; }
  tresult PLUGIN_API performEdit(Vst::ParamID, Vst::ParamValue) override { return kResultOk; }
  tresult PLUGIN_API endEdit(Vst::ParamID) override { return kResultOk; }
  tresult PLUGIN_API restartComponent(int32 flags) override {
    if (flags & (Vst::kReloadComponent | Vst::kIoChanged | Vst::kLatencyChanged)) asked = true;
    return kResultOk;
  }
  std::atomic<bool> asked = false;  // to be started anew
};
class Queue : public Ours<Vst::IParamValueQueue> {
 public:
  Queue(Vst::ParamID id, double value) : id_(id), value_(value) {}
  double last() const { return value_; }
  Vst::ParamID PLUGIN_API getParameterId() override { return id_; }
  int32 PLUGIN_API getPointCount() override { return 1; }
  tresult PLUGIN_API getPoint(int32 index, int32& offset, Vst::ParamValue& value) override {
    if (index) return kInvalidArgument;
    offset = 0;
    value = value_;
    return kResultOk;
  }
  tresult PLUGIN_API addPoint(int32, Vst::ParamValue value, int32& index) override {
    value_ = value;
    index = 0;
    return kResultOk;
  }

 private:
  Vst::ParamID id_;
  double value_;
};
class Changes : public Ours<Vst::IParameterChanges> {
 public:
  std::vector<IPtr<Queue>> all;
  int32 PLUGIN_API getParameterCount() override { return int32(all.size()); }
  Vst::IParamValueQueue* PLUGIN_API getParameterData(int32 index) override {
    return index >= 0 && size_t(index) < all.size() ? all[size_t(index)].get() : nullptr;
  }
  Vst::IParamValueQueue* PLUGIN_API addParameterData(const Vst::ParamID& id, int32& index) override {
    index = int32(all.size());
    all.push_back(owned(new Queue(id, 0)));
    return all.back();
  }
};
class Events : public Ours<Vst::IEventList> {
 public:
  std::vector<Vst::Event> all;
  int32 PLUGIN_API getEventCount() override { return int32(all.size()); }
  tresult PLUGIN_API getEvent(int32 index, Vst::Event& event) override {
    if (index < 0 || size_t(index) >= all.size()) return kInvalidArgument;
    event = all[size_t(index)];
    return kResultOk;
  }
  tresult PLUGIN_API addEvent(Vst::Event& event) override { return all.push_back(event), kResultOk; }
};

class Frame : public Ours<IPlugFrame> {
 public:
  explicit Frame(std::function<void(int, int)> sized) : sized_(std::move(sized)) {}
  tresult PLUGIN_API resizeView(IPlugView* view, ViewRect* to) override {
    if (!view || !to) return kInvalidArgument;
    sized_(to->getWidth(), to->getHeight());
    return view->onSize(to);
  }

 private:
  std::function<void(int, int)> sized_;
};

class Vst3 : public Instance {
 public:
  Vst3(IPluginFactory* factory, FUnknown* host, const TUID id, double rate, int mostFrames, bool exports)
      : mode_(exports ? Vst::kOffline : Vst::kRealtime) {
    Vst::IComponent* component = nullptr;
    if (factory->createInstance(id, Vst::IComponent::iid, (void**)&component) != kResultOk || !component)
      throw Problem("It made no plug-in.");
    component_ = owned(component);
    if (component_->initialize(host) != kResultOk) throw Problem("It did not begin.");
    processor_ = FUnknownPtr<Vst::IAudioProcessor>(component_);
    if (!processor_) throw Problem("It plays no audio.");
    connect(factory, host);
    prepare(rate, mostFrames);
  }
  ~Vst3() override {
    if (view_) {
      view_->setFrame(nullptr);
      view_->removed();
      view_ = nullptr;
    }
    if (processor_) processor_->setProcessing(false);
    if (component_) component_->setActive(false);
    if (controller_) controller_->setComponentHandler(nullptr);
    if (from_ && to_) {
      from_->disconnect(to_);
      to_->disconnect(from_);
    }
    if (apart_ && controller_) controller_->terminate();
    controller_ = nullptr;
    if (component_) component_->terminate();
  }
  double latency() override { return processor_->getLatencySamples(); }
  std::vector<Parameter> parameters() override {
    std::vector<Parameter> all;
    ids_.clear();
    units_.clear();
    for (int32 i = 0; controller_ && i < controller_->getParameterCount(); i++) {
      Vst::ParameterInfo info = {};
      if (controller_->getParameterInfo(i, info) != kResultOk) continue;
      ids_.push_back(info.id);
      units_.push_back(textOf(info.units));
      all.push_back({std::to_string(info.id), textOf(info.title), 0, 1, info.defaultNormalizedValue,
                     moves(info)});
    }
    return all;
  }
  // Its controls live on the main thread: they hear there what was set and, as only the host can tell them, what the
  // plug-in itself moved while it played.
  void idle() override {
    if (!controller_) return;
    std::vector<IPtr<Queue>> all;
    all.swap(set_->all);
    {
      std::lock_guard lock(telling_);
      all.insert(all.end(), heard_.begin(), heard_.end());
      heard_.clear();
    }
    for (const auto& each : all) controller_->setParamNormalized(each->getParameterId(), each->last());
  }
  double get(size_t index) override {
    idle();
    return controller_->getParamNormalized(ids_.at(index));
  }
  void set(size_t index, double value) override {
    set_->all.push_back(owned(new Queue(ids_.at(index), value)));
    changes_->all.push_back(owned(new Queue(ids_.at(index), value)));
  }
  std::string says(size_t index, double value) override {
    Vst::String128 words = {};
    if (controller_->getParamStringByValue(ids_.at(index), value, words) != kResultOk) return std::to_string(value);
    const std::string said = textOf(words), unit = units_.at(index);
    // Some say the unit themselves.
    const bool twice = unit.empty() || (said.size() >= unit.size() && !said.compare(said.size() - unit.size(), unit.size(), unit));
    return twice ? said : said + " " + unit;
  }
  bool valueOf(size_t index, const std::string& words, double& value) override {
    NSString* all = [NSString stringWithUTF8String:words.c_str()];
    if (!all || all.length > 127) return false;
    Vst::String128 given = {};
    [all getCharacters:(unichar*)given range:NSMakeRange(0, all.length)];
    return controller_->getParamValueByString(ids_.at(index), given, value) == kResultOk;
  }
  bool restart() override {
    if (!handler_->asked.exchange(false)) return false;
    processor_->setProcessing(false);
    component_->setActive(false);
    if (component_->setActive(true) != kResultOk) throw Problem("It did not wake again.");
    processor_->setProcessing(true);
    return true;
  }
  void play(const Note& note) override {
    Vst::Event event = {};
    event.sampleOffset = note.at;
    event.type = note.on ? Vst::Event::kNoteOnEvent : Vst::Event::kNoteOffEvent;
    // Told apart by its key alone, as no two of one key sound at once.
    if (note.on) event.noteOn = {int16(note.channel), int16(note.key), 0, float(note.velocity), 0, -1};
    else event.noteOff = {int16(note.channel), int16(note.key), 0, -1, 0};
    events_->all.push_back(event);
  }
  void begin(double bpm) override {
    began_ = at_;
    bpm_ = bpm;
  }
  std::vector<std::string> programs() override {
    std::vector<std::string> all;
    const size_t index = programsAt();
    if (index == ids_.size()) return all;
    for (int32 i = 0; i <= steps_; i++) all.push_back(says(index, double(i) / std::max(1, steps_)));
    return all;
  }
  void program(size_t which) override { set(programsAt(), double(which) / std::max(1, steps_)); }
  void process(const std::vector<std::vector<float>>& in, std::vector<std::vector<float>>& out, int frames) override {
    fill(from_buses_, in_, [&](size_t channel) { return const_cast<float*>(in[channel].data()); }, silence_);
    fill(to_buses_, out_, [&](size_t channel) { return out[channel].data(); }, spare_);
    Vst::ProcessContext now = {};
    now.state = Vst::ProcessContext::kPlaying | Vst::ProcessContext::kTempoValid | Vst::ProcessContext::kTimeSigValid;
    now.sampleRate = rate_;
    now.projectTimeSamples = at_;
    now.tempo = bpm_ ? bpm_ : 120;
    now.timeSigNumerator = now.timeSigDenominator = 4;
    if (bpm_) {
      now.state |= Vst::ProcessContext::kProjectTimeMusicValid | Vst::ProcessContext::kBarPositionValid;
      now.projectTimeSamples = at_ - began_;
      now.projectTimeMusic = double(at_ - began_) / rate_ * bpm_ / 60;
      now.barPositionMusic = std::floor(now.projectTimeMusic / 4) * 4;
    }
    Vst::ProcessData data;
    data.processMode = mode_;
    data.symbolicSampleSize = Vst::kSample32;
    data.numSamples = frames;
    data.numInputs = int32(from_buses_.size());
    data.numOutputs = int32(to_buses_.size());
    data.inputs = from_buses_.data();
    data.outputs = to_buses_.data();
    data.inputParameterChanges = changes_;
    data.inputEvents = events_;
    data.outputParameterChanges = told_;
    data.outputEvents = played_;
    data.processContext = &now;
    if (processor_->process(data) != kResultOk) throw Problem("It says that it can’t play.");
    changes_->all.clear();
    events_->all.clear();
    played_->all.clear();
    if (!told_->all.empty()) {
      std::lock_guard lock(telling_);
      heard_.insert(heard_.end(), told_->all.begin(), told_->all.end());
      told_->all.clear();
    }
    at_ += frames;
  }
  std::vector<uint8_t> save() override {
    const auto own = owned(new Memory), window = owned(new Memory);
    if (component_->getState(own) != kResultOk) throw Problem("It doesn’t save its settings.");
    if (controller_) controller_->getState(window);
    const uint32_t size = uint32_t(own->bytes.size());
    std::vector<uint8_t> all((const uint8_t*)&size, (const uint8_t*)&size + 4);
    all.insert(all.end(), own->bytes.begin(), own->bytes.end());
    all.insert(all.end(), window->bytes.begin(), window->bytes.end());
    return all;
  }
  bool load(const std::vector<uint8_t>& state) override {
    uint32_t size;
    memcpy(&size, state.data(), 4);
    const auto of = [](const uint8_t* from, const uint8_t* to) {
      const auto made = owned(new Memory);
      made->bytes.assign(from, to);
      return made;
    };
    const uint8_t *begin = state.data() + 4, *middle = begin + size, *end = state.data() + state.size();
    const bool did = component_->setState(of(begin, middle)) == kResultOk;
    if (!controller_) return did;
    controller_->setComponentState(of(begin, middle));
    if (middle != end) controller_->setState(of(middle, end));
    return did;
  }
  bool show(void* view, const std::function<void(int, int)>& sized) override {
    if (!controller_) return false;
    const auto made = owned(controller_->createView(Vst::ViewType::kEditor));
    ViewRect size;
    if (!made || made->isPlatformTypeSupported(kPlatformTypeNSView) != kResultTrue || made->getSize(&size) != kResultOk)
      return false;
    sized(size.getWidth(), size.getHeight());
    frame_ = owned(new Frame(sized));
    made->setFrame(frame_);
    if (made->attached(view, kPlatformTypeNSView) != kResultOk) return false;
    view_ = made;
    return true;
  }

 private:
  IPtr<Vst::IComponent> component_;
  FUnknownPtr<Vst::IAudioProcessor> processor_{nullptr};
  IPtr<Vst::IEditController> controller_;
  IPtr<Vst::IConnectionPoint> from_, to_;
  IPtr<Handler> handler_ = owned(new Handler);
  IPtr<Frame> frame_;
  IPtr<IPlugView> view_;
  // For the sound, for its controls, and from the sound.
  IPtr<Changes> changes_ = owned(new Changes), set_ = owned(new Changes), told_ = owned(new Changes);
  IPtr<Events> events_ = owned(new Events), played_ = owned(new Events);
  std::vector<IPtr<Queue>> heard_;  // what it told while it played, for the main thread
  std::mutex telling_;
  std::vector<Vst::ParamID> ids_;
  std::vector<std::string> units_;
  std::vector<Vst::AudioBusBuffers> from_buses_, to_buses_;
  std::vector<std::vector<float*>> in_, out_;
  std::vector<float> silence_, spare_;
  bool apart_ = false;  // the controller is an object of its own
  const int32 mode_;
  double rate_ = 0;
  int64 at_ = 0, began_ = 0;
  double bpm_ = 0;  // 0: no music plays
  int32 steps_ = 0;  // of the control that chooses a program

  /** Which control chooses a program: one past the last where none does. */
  size_t programsAt() {
    if (ids_.empty()) parameters();
    for (size_t i = 0; i < ids_.size(); i++) {
      Vst::ParameterInfo info = {};
      if (controller_->getParameterInfo(int32(i), info) == kResultOk && info.flags & Vst::ParameterInfo::kIsProgramChange &&
          info.stepCount > 0) {
        steps_ = info.stepCount;
        return i;
      }
    }
    return ids_.size();
  }

  void connect(IPluginFactory* factory, FUnknown* host) {
    controller_ = FUnknownPtr<Vst::IEditController>(component_);
    TUID id;
    if (!controller_ && component_->getControllerClassId(id) == kResultOk) {
      Vst::IEditController* controller = nullptr;
      if (factory->createInstance(id, Vst::IEditController::iid, (void**)&controller) == kResultOk && controller) {
        controller_ = owned(controller);
        apart_ = true;
        if (controller_->initialize(host) != kResultOk) throw Problem("Its controls did not begin.");
        from_ = FUnknownPtr<Vst::IConnectionPoint>(component_);
        to_ = FUnknownPtr<Vst::IConnectionPoint>(controller_);
        if (from_ && to_) {
          from_->connect(to_);
          to_->connect(from_);
        }
      }
    }
    if (!controller_) return;
    controller_->setComponentHandler(handler_);
    const auto state = owned(new Memory);
    if (component_->getState(state) == kResultOk) {
      state->seek(0, IBStream::kIBSeekSet, nullptr);
      controller_->setComponentState(state);
    }
  }
  // Wrappers list a control for each of 16 channels' MIDI controllers: 130 a channel, and nobody's to turn.
  static bool moves(const Vst::ParameterInfo& info) {
    return info.flags & Vst::ParameterInfo::kCanAutomate && textOf(info.title).rfind("MIDI CC ", 0) != 0 &&
           !(info.flags & (Vst::ParameterInfo::kIsReadOnly | Vst::ParameterInfo::kIsHidden | Vst::ParameterInfo::kIsProgramChange));
  }
  int buses(Vst::BusDirection way, std::vector<Vst::AudioBusBuffers>& all, std::vector<std::vector<float*>>& pointers) {
    const int32 count = component_->getBusCount(Vst::kAudio, way);
    for (int32 i = 0; i < count; i++) {
      Vst::SpeakerArrangement arrangement = 0;
      processor_->getBusArrangement(way, i, arrangement);
      component_->activateBus(Vst::kAudio, way, i, i == 0);
      Vst::AudioBusBuffers bus;
      bus.numChannels = Vst::SpeakerArr::getChannelCount(arrangement);
      all.push_back(bus);
      pointers.emplace_back(size_t(bus.numChannels));
    }
    return all.empty() ? 0 : all[0].numChannels;
  }
  void prepare(double rate, int mostFrames) {
    rate_ = rate;
    const int32 ins = component_->getBusCount(Vst::kAudio, Vst::kInput);
    const int32 outs = component_->getBusCount(Vst::kAudio, Vst::kOutput);
    std::vector<Vst::SpeakerArrangement> from(size_t(ins), Vst::SpeakerArr::kStereo), to(size_t(outs), Vst::SpeakerArr::kStereo);
    // One that can't be stereo keeps what it is.
    processor_->setBusArrangements(from.data(), ins, to.data(), outs);
    Vst::ProcessSetup setup = {mode_, Vst::kSample32, mostFrames, rate};
    if (processor_->setupProcessing(setup) != kResultOk) throw Problem("It can’t be made ready to play.");
    inputs = buses(Vst::kInput, from_buses_, in_);
    outputs = buses(Vst::kOutput, to_buses_, out_);
    for (auto way : {Vst::kInput, Vst::kOutput})
      for (int32 i = 0; i < component_->getBusCount(Vst::kEvent, way); i++)
        component_->activateBus(Vst::kEvent, way, i, true);
    silence_.assign(size_t(mostFrames), 0);
    spare_.assign(size_t(mostFrames), 0);
    if (component_->setActive(true) != kResultOk) throw Problem("It did not wake.");
    processor_->setProcessing(true);
  }
  template <class Main>
  void fill(std::vector<Vst::AudioBusBuffers>& all, std::vector<std::vector<float*>>& pointers, Main main,
            std::vector<float>& other) {
    for (size_t bus = 0; bus < all.size(); bus++) {
      for (size_t channel = 0; channel < pointers[bus].size(); channel++)
        pointers[bus][channel] = bus ? other.data() : main(channel);
      all[bus].channelBuffers32 = pointers[bus].data();
      all[bus].silenceFlags = 0;
    }
  }
};

class Vst3s : public Bundle {
 public:
  explicit Vst3s(const std::string& path) {
    CFBundleRef bundle = loadBundle(path);
    auto* entry = (bool (*)(CFBundleRef))functionIn(bundle, "bundleEntry");
    auto* get = (IPluginFactory * (*)()) functionIn(bundle, "GetPluginFactory");
    if (!entry || !get) throw Problem("It is no VST3.");
    if (!entry(bundle)) throw Problem("It did not begin.");
    factory_ = owned(get());
    if (!factory_) throw Problem("It makes no plug-ins.");
    if (auto third = FUnknownPtr<IPluginFactory3>(factory_)) third->setHostContext(host_);
  }
  std::string format() override { return "VST3"; }
  std::vector<Listed> components() override {
    std::vector<Listed> all;
    PFactoryInfo maker = {};
    factory_->getFactoryInfo(&maker);
    const auto second = FUnknownPtr<IPluginFactory2>(factory_);
    for (int32 i = 0; i < factory_->countClasses(); i++) {
      PClassInfo info = {};
      if (factory_->getClassInfo(i, &info) != kResultOk || strcmp(info.category, kVstAudioEffectClass)) continue;
      Listed each = {hexOf((const uint8_t*)info.cid, 16), info.name, maker.vendor, "", ""};
      PClassInfo2 more = {};
      if (second && second->getClassInfo2(i, &more) == kResultOk) {
        each.version = more.version;
        if (more.vendor[0]) each.maker = more.vendor;
        const std::string kinds = more.subCategories;
        each.kind = kinds.find("Instrument") != std::string::npos ? "instrument"
                    : kinds.find("Fx") != std::string::npos       ? "effect"
                                                                  : "";
      }
      all.push_back(each);
    }
    return all;
  }
  std::unique_ptr<Instance> make(const std::string& id, double rate, int mostFrames, bool exports) override {
    for (int32 i = 0; i < factory_->countClasses(); i++) {
      PClassInfo info = {};
      if (factory_->getClassInfo(i, &info) == kResultOk && hexOf((const uint8_t*)info.cid, 16) == id)
        return std::make_unique<Vst3>(factory_, host_, info.cid, rate, mostFrames, exports);
    }
    throw Problem("It holds no " + id + ".");
  }

 private:
  IPtr<IPluginFactory> factory_;
  IPtr<Application> host_ = owned(new Application);
};
}  // namespace

std::unique_ptr<Bundle> openVst3(const std::string& path) { return std::make_unique<Vst3s>(path); }
