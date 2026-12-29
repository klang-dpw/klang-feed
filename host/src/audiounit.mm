// Audio Units, version 2. The bundle names its components and their factories; each is registered in this process
// alone, so a plug-in is tried without lying in any folder that a DAW reads.
#include "host.h"
#include "playing.h"
#include <cmath>
#include <map>
#import <AudioToolbox/AudioToolbox.h>
#import <Foundation/Foundation.h>

namespace {
void check(OSStatus status, const char* what) {
  if (status != noErr) throw Problem(std::string(what) + " answered " + std::to_string(status) + ".");
}
OSType codeOf(id text) {
  NSData* bytes = [[text description] dataUsingEncoding:NSMacOSRomanStringEncoding];
  if (bytes.length != 4) return 0;
  const uint8_t* at = (const uint8_t*)bytes.bytes;
  return OSType(at[0]) << 24 | OSType(at[1]) << 16 | OSType(at[2]) << 8 | at[3];
}
std::string idOf(const AudioComponentDescription& of) {
  std::string all;
  for (OSType code : {of.componentType, of.componentSubType, of.componentManufacturer}) {
    uint8_t bytes[4] = {uint8_t(code >> 24), uint8_t(code >> 16), uint8_t(code >> 8), uint8_t(code)};
    all += (all.empty() ? "" : ":") + hexOf(bytes, 4);
  }
  return all;
}

class Unit : public Instance {
 public:
  Unit(AudioComponent component, OSType type, double rate, int mostFrames, bool exports) : type_(type) {
    check(AudioComponentInstanceNew(component, &unit_), "Making it");
    // One that knows no such property is alike in both.
    const UInt32 offline = exports;
    AudioUnitSetProperty(unit_, kAudioUnitProperty_OfflineRender, kAudioUnitScope_Global, 0, &offline, sizeof offline);
    try {
      prepare(rate, mostFrames);
    } catch (...) {
      AudioComponentInstanceDispose(unit_);
      throw;
    }
  }
  ~Unit() override {
    AudioUnitUninitialize(unit_);
    AudioComponentInstanceDispose(unit_);
  }
  double latency() override {
    Float64 seconds = 0;
    UInt32 size = sizeof seconds;
    AudioUnitGetProperty(unit_, kAudioUnitProperty_Latency, kAudioUnitScope_Global, 0, &seconds, &size);
    return seconds * rate_;
  }
  std::vector<Parameter> parameters() override {
    std::vector<Parameter> all;
    for (AudioUnitParameterID id : ids()) {
      AudioUnitParameterInfo info = {};
      UInt32 size = sizeof info;
      Parameter each;
      each.id = std::to_string(id);
      if (AudioUnitGetProperty(unit_, kAudioUnitProperty_ParameterInfo, kAudioUnitScope_Global, id, &info, &size) ==
          noErr) {
        each.name = info.flags & kAudioUnitParameterFlag_HasCFNameString && info.cfNameString
                        ? ((__bridge NSString*)info.cfNameString).UTF8String ?: ""
                        : info.name;
        if (info.flags & kAudioUnitParameterFlag_HasCFNameString && info.flags & kAudioUnitParameterFlag_CFNameRelease &&
            info.cfNameString)
          CFRelease(info.cfNameString);
        each.least = info.minValue;
        each.most = info.maxValue;
        each.usual = info.defaultValue;
        each.moves = info.flags & kAudioUnitParameterFlag_IsWritable && !(info.flags & kAudioUnitParameterFlag_ExpertMode);
      }
      all.push_back(each);
    }
    return all;
  }
  double get(size_t index) override {
    AudioUnitParameterValue value = 0;
    AudioUnitGetParameter(unit_, ids().at(index), kAudioUnitScope_Global, 0, &value);
    return value;
  }
  void set(size_t index, double value) override {
    AudioUnitSetParameter(unit_, ids().at(index), kAudioUnitScope_Global, 0, AudioUnitParameterValue(value), 0);
  }
  std::string says(size_t index, double value) override {
    const AudioUnitParameterID id = ids().at(index);
    const AudioUnitParameterValue at = AudioUnitParameterValue(value);
    AudioUnitParameterStringFromValue asks = {id, &at, nullptr};
    UInt32 size = sizeof asks;
    if (AudioUnitGetProperty(unit_, kAudioUnitProperty_ParameterStringFromValue, kAudioUnitScope_Global, 0, &asks, &size) ==
            noErr &&
        asks.outString)
      return ((NSString*)CFBridgingRelease(asks.outString)).UTF8String ?: "";
    // A list of names, one for each whole number.
    CFArrayRef names = nullptr;
    size = sizeof names;
    if (AudioUnitGetProperty(unit_, kAudioUnitProperty_ParameterValueStrings, kAudioUnitScope_Global, id, &names, &size) ==
            noErr &&
        names) {
      NSArray* all = CFBridgingRelease(names);
      AudioUnitParameterInfo info = {};
      size = sizeof info;
      AudioUnitGetProperty(unit_, kAudioUnitProperty_ParameterInfo, kAudioUnitScope_Global, id, &info, &size);
      if (info.flags & kAudioUnitParameterFlag_HasCFNameString && info.flags & kAudioUnitParameterFlag_CFNameRelease &&
          info.cfNameString)
        CFRelease(info.cfNameString);
      const long which = lround(value - info.minValue);
      if (which >= 0 && size_t(which) < all.count) return [all[size_t(which)] description].UTF8String ?: "";
    }
    return [NSString stringWithFormat:@"%g", value].UTF8String;
  }
  bool valueOf(size_t index, const std::string& words, double& value) override {
    CFStringRef given = CFStringCreateWithCString(nullptr, words.c_str(), kCFStringEncodingUTF8);
    if (!given) return false;
    AudioUnitParameterValueFromString asks = {ids().at(index), given, 0};
    UInt32 size = sizeof asks;
    const bool did = AudioUnitGetProperty(unit_, kAudioUnitProperty_ParameterValueFromString, kAudioUnitScope_Global, 0,
                                          &asks, &size) == noErr;
    CFRelease(given);
    value = asks.outValue;
    return did;
  }
  void play(const Note& note) override {
    MusicDeviceMIDIEvent(unit_, UInt32((note.on ? 0x90 : 0x80) | note.channel), UInt32(note.key),
                         note.on ? velocityOf(note) : 0, UInt32(note.at));
  }
  void begin(double bpm) override {
    began_ = at_;
    if (!bpm_) {
      HostCallbackInfo tells = {this, beat, bar, moving, nullptr};
      AudioUnitSetProperty(unit_, kAudioUnitProperty_HostCallbacks, kAudioUnitScope_Global, 0, &tells, sizeof tells);
    }
    bpm_ = bpm;
  }
  std::vector<std::string> programs() override {
    std::vector<std::string> all;
    for (const auto& [number, name] : presets()) all.push_back(name);
    return all;
  }
  void program(size_t which) override {
    const auto [number, name] = presets().at(which);
    AUPreset preset = {number, (__bridge CFStringRef)text(name)};
    check(AudioUnitSetProperty(unit_, kAudioUnitProperty_PresentPreset, kAudioUnitScope_Global, 0, &preset, sizeof preset),
          "Choosing its preset");
    AudioUnitParameter all = {unit_, kAUParameterListener_AnyParameter, kAudioUnitScope_Global, 0};
    AUParameterListenerNotify(nullptr, nullptr, &all);
  }
  void process(const std::vector<std::vector<float>>& in, std::vector<std::vector<float>>& out, int frames) override {
    in_ = &in;
    AudioBufferList* list = lists(out, frames);
    AudioTimeStamp now = {};
    now.mFlags = kAudioTimeStampSampleTimeValid;
    now.mSampleTime = at_;
    AudioUnitRenderActionFlags flags = 0;
    check(AudioUnitRender(unit_, &flags, &now, 0, UInt32(frames), list), "Playing through it");
    // A unit may answer with buffers of its own.
    for (int channel = 0; channel < outputs; channel++)
      if (list->mBuffers[channel].mData != out[channel].data())
        memcpy(out[channel].data(), list->mBuffers[channel].mData, frames * sizeof(float));
    at_ += frames;
  }
  std::vector<uint8_t> save() override {
    CFPropertyListRef state = nullptr;
    UInt32 size = sizeof state;
    check(AudioUnitGetProperty(unit_, kAudioUnitProperty_ClassInfo, kAudioUnitScope_Global, 0, &state, &size),
          "Saving its settings");
    id owned = CFBridgingRelease(state);
    NSData* data = [NSPropertyListSerialization dataWithPropertyList:owned
                                                              format:NSPropertyListBinaryFormat_v1_0
                                                             options:0
                                                               error:nil];
    if (!data) throw Problem("Its settings can’t be written down.");
    const uint8_t* bytes = (const uint8_t*)data.bytes;
    return {bytes, bytes + data.length};
  }
  bool load(const std::vector<uint8_t>& state) override {
    NSData* data = [NSData dataWithBytes:state.data() length:state.size()];
    id list = [NSPropertyListSerialization propertyListWithData:data options:0 format:nil error:nil];
    CFPropertyListRef given = (__bridge CFPropertyListRef)list;
    return AudioUnitSetProperty(unit_, kAudioUnitProperty_ClassInfo, kAudioUnitScope_Global, 0, &given,
                                sizeof given) == noErr;
  }

 private:
  AudioUnit unit_ = nullptr;
  OSType type_;
  double rate_ = 0;
  Float64 at_ = 0, began_ = 0;
  double bpm_ = 0;  // 0: no music plays
  const std::vector<std::vector<float>>* in_ = nullptr;
  std::map<UInt32, std::vector<float>> room_;
  std::vector<uint8_t> list_;
  std::vector<AudioUnitParameterID> ids_;

  AudioBufferList* lists(std::vector<std::vector<float>>& out, int frames) {
    list_.resize(offsetof(AudioBufferList, mBuffers) + size_t(outputs) * sizeof(AudioBuffer));
    auto* list = (AudioBufferList*)list_.data();
    list->mNumberBuffers = UInt32(outputs);
    for (int channel = 0; channel < outputs; channel++)
      list->mBuffers[channel] = {1, UInt32(frames * sizeof(float)), out[channel].data()};
    return list;
  }
  const std::vector<AudioUnitParameterID>& ids() {
    if (!ids_.empty()) return ids_;
    UInt32 size = 0;
    if (AudioUnitGetPropertyInfo(unit_, kAudioUnitProperty_ParameterList, kAudioUnitScope_Global, 0, &size, nullptr) ==
        noErr) {
      ids_.resize(size / sizeof(AudioUnitParameterID));
      AudioUnitGetProperty(unit_, kAudioUnitProperty_ParameterList, kAudioUnitScope_Global, 0, ids_.data(), &size);
      ids_.resize(size / sizeof(AudioUnitParameterID));
    }
    return ids_;
  }
  std::vector<std::pair<SInt32, std::string>> presets() {
    CFArrayRef given = nullptr;
    UInt32 size = sizeof given;
    if (AudioUnitGetProperty(unit_, kAudioUnitProperty_FactoryPresets, kAudioUnitScope_Global, 0, &given, &size) != noErr ||
        !given)
      return {};
    std::vector<std::pair<SInt32, std::string>> all;
    for (CFIndex i = 0; i < CFArrayGetCount(given); i++) {
      // The array holds bare structures, which nobody may retain.
      const auto* each = (const AUPreset*)CFArrayGetValueAtIndex(given, i);
      if (each && each->presetName) all.push_back({each->presetNumber, ((__bridge NSString*)each->presetName).UTF8String ?: ""});
    }
    CFRelease(given);
    return all;
  }
  // Where the music is, for whoever asks: an arpeggiator, an echo in time.
  double beats() const { return (at_ - began_) / rate_ * bpm_ / 60; }
  static OSStatus beat(void* self, Float64* beat, Float64* bpm) {
    if (beat) *beat = static_cast<Unit*>(self)->beats();
    if (bpm) *bpm = static_cast<Unit*>(self)->bpm_;
    return noErr;
  }
  static OSStatus bar(void* self, UInt32* toNext, Float32* over, UInt32* under, Float64* downbeat) {
    const double beats = static_cast<Unit*>(self)->beats();
    if (toNext) *toNext = UInt32((std::ceil(beats) - beats) * 60 / static_cast<Unit*>(self)->bpm_ * static_cast<Unit*>(self)->rate_);
    if (over) *over = 4;
    if (under) *under = 4;
    if (downbeat) *downbeat = std::floor(beats / 4) * 4;
    return noErr;
  }
  static OSStatus moving(void* self, Boolean* plays, Boolean* changed, Float64* sample, Boolean* loops, Float64* from, Float64* to) {
    if (plays) *plays = true;
    if (changed) *changed = false;
    if (sample) *sample = static_cast<Unit*>(self)->at_ - static_cast<Unit*>(self)->began_;
    if (loops) *loops = false;
    if (from) *from = 0;
    if (to) *to = 0;
    return noErr;
  }
  static OSStatus pull(void* self, AudioUnitRenderActionFlags*, const AudioTimeStamp*, UInt32 bus, UInt32 frames,
                       AudioBufferList* list) {
    auto* in = static_cast<Unit*>(self)->in_;
    for (UInt32 i = 0; i < list->mNumberBuffers; i++) {
      auto* into = (float*)list->mBuffers[i].mData;
      if (!into) {
        // It has no room of its own, and asks for ours.
        auto& room = static_cast<Unit*>(self)->room_[bus * 64 + i];
        room.resize(frames);
        list->mBuffers[i].mData = into = room.data();
        list->mBuffers[i].mDataByteSize = frames * sizeof(float);
      }
      if (bus == 0 && in && i < in->size()) memcpy(into, (*in)[i].data(), frames * sizeof(float));
      else memset(into, 0, frames * sizeof(float));
    }
    return noErr;
  }
  bool takes(int in, int out) {
    const auto format = [&](int channels) {
      AudioStreamBasicDescription of = {};
      of.mSampleRate = rate_;
      of.mFormatID = kAudioFormatLinearPCM;
      of.mFormatFlags = UInt32(kAudioFormatFlagsNativeFloatPacked) | UInt32(kAudioFormatFlagIsNonInterleaved);
      of.mBytesPerPacket = of.mBytesPerFrame = sizeof(float);
      of.mFramesPerPacket = 1;
      of.mChannelsPerFrame = UInt32(channels);
      of.mBitsPerChannel = 32;
      return of;
    };
    AudioStreamBasicDescription from = format(in), to = format(out);
    if (in && AudioUnitSetProperty(unit_, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &from,
                                   sizeof from) != noErr)
      return false;
    return AudioUnitSetProperty(unit_, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 0, &to, sizeof to) ==
               noErr &&
           AudioUnitInitialize(unit_) == noErr;
  }
  void prepare(double rate, int mostFrames) {
    rate_ = rate;
    const bool plays = type_ == kAudioUnitType_MusicDevice || type_ == kAudioUnitType_Generator;
    UInt32 most = UInt32(mostFrames);
    AudioUnitSetProperty(unit_, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &most, sizeof most);
    if (!plays) {
      AURenderCallbackStruct from = {pull, this};
      check(AudioUnitSetProperty(unit_, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &from,
                                 sizeof from),
            "Connecting its input");
    }
    for (auto [in, out] : {std::pair{2, 2}, {1, 2}, {1, 1}})
      if (takes(plays ? 0 : in, out)) {
        inputs = plays ? 0 : in;
        outputs = out;
        return;
      }
    throw Problem("It takes neither stereo nor mono.");
  }
};

class Units : public Bundle {
 public:
  explicit Units(const std::string& path) : bundle_(loadBundle(path)) {
    NSDictionary* info = (__bridge NSDictionary*)CFBundleGetInfoDictionary(bundle_);
    for (NSDictionary* each in [info[@"AudioComponents"] isKindOfClass:NSArray.class] ? info[@"AudioComponents"] : @[]) {
      One one;
      one.of.componentType = codeOf(each[@"type"]);
      one.of.componentSubType = codeOf(each[@"subtype"]);
      one.of.componentManufacturer = codeOf(each[@"manufacturer"]);
      NSString* name = [each[@"name"] description] ?: @"";
      const NSRange colon = [name rangeOfString:@": "];
      one.says.maker = colon.length ? [name substringToIndex:colon.location].UTF8String : "";
      one.says.name = (colon.length ? [name substringFromIndex:NSMaxRange(colon)] : name).UTF8String;
      const UInt32 version = [each[@"version"] unsignedIntValue];
      one.says.version = std::to_string(version >> 16) + "." + std::to_string(version >> 8 & 255) + "." +
                         std::to_string(version & 255);
      one.says.id = idOf(one.of);
      switch (one.of.componentType) {
        case kAudioUnitType_MusicDevice: one.says.kind = "instrument"; break;
        case kAudioUnitType_MIDIProcessor: one.says.kind = "midi"; break;
        case kAudioUnitType_Effect:
        case kAudioUnitType_MusicEffect: one.says.kind = "effect"; break;
        default: break;
      }
      NSString* factory = [each[@"factoryFunction"] description];
      // Behind a fence of macOS (sandbox-exec) it makes none that doesn't say this. The fence holds what is made all the same.
      one.of.componentFlags = kAudioComponentFlag_SandboxSafe;
      auto* made = factory ? (AudioComponentFactoryFunction)functionIn(bundle_, factory.UTF8String) : nullptr;
      if (made)
        one.component = AudioComponentRegister(&one.of, (__bridge CFStringRef)(name), version, made);
      all_.push_back(one);
    }
    if (all_.empty()) throw Problem("Its Info.plist names no Audio Unit.");
  }
  std::string format() override { return "AU"; }
  std::vector<Listed> components() override {
    std::vector<Listed> all;
    for (const auto& each : all_) all.push_back(each.says);
    return all;
  }
  std::unique_ptr<Instance> make(const std::string& id, double rate, int mostFrames, bool exports) override {
    for (const auto& each : all_)
      if (each.says.id == id) {
        if (!each.component) throw Problem("Its factory function isn’t in it.");
        return std::make_unique<Unit>(each.component, each.of.componentType, rate, mostFrames, exports);
      }
    throw Problem("It holds no " + id + ".");
  }

 private:
  struct One {
    AudioComponentDescription of = {};
    Listed says;
    AudioComponent component = nullptr;
  };
  CFBundleRef bundle_;
  std::vector<One> all_;
};
}  // namespace

std::unique_ptr<Bundle> openAudioUnit(const std::string& path) { return std::make_unique<Units>(path); }
