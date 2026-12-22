// What a VST3 plug-in saves into and opens from.
#pragma once
#include <algorithm>
#include <atomic>
#include <cstring>
#include <vector>
#include "pluginterfaces/base/ibstream.h"

namespace {
using namespace Steinberg;
// An object of the host's own, that lives as long as somebody holds it.
template <class Interface>
class Ours : public Interface {
 public:
  virtual ~Ours() = default;
  tresult PLUGIN_API queryInterface(const TUID iid, void** into) override {
    if (FUnknownPrivate::iidEqual(iid, Interface::iid) || FUnknownPrivate::iidEqual(iid, FUnknown::iid)) {
      *into = static_cast<Interface*>(this);
      addRef();
      return kResultOk;
    }
    *into = nullptr;
    return kNoInterface;
  }
  uint32 PLUGIN_API addRef() override { return ++held_; }
  uint32 PLUGIN_API release() override {
    const uint32 left = --held_;
    if (!left) delete this;
    return left;
  }

 private:
  std::atomic<uint32> held_{1};
};
class Memory : public Ours<IBStream> {
 public:
  std::vector<uint8_t> bytes;
  // At its end it says that all is well and gives nothing, as Steinberg's own does: some take anything else for a fault, and
  // refuse settings that they have read whole.
  tresult PLUGIN_API read(void* into, int32 count, int32* got) override {
    const int32 left = std::max<int32>(0, std::min<int32>(count, int32(bytes.size() - at_)));
    memcpy(into, bytes.data() + at_, size_t(left));
    at_ += size_t(left);
    if (got) *got = left;
    return kResultOk;
  }
  tresult PLUGIN_API write(void* from, int32 count, int32* put) override {
    if (count < 0) return kInvalidArgument;
    if (at_ + size_t(count) > bytes.size()) bytes.resize(at_ + size_t(count));
    memcpy(bytes.data() + at_, from, size_t(count));
    at_ += size_t(count);
    if (put) *put = count;
    return kResultOk;
  }
  tresult PLUGIN_API seek(int64 to, int32 from, int64* at) override {
    const int64 base = from == kIBSeekSet ? 0 : from == kIBSeekCur ? int64(at_) : int64(bytes.size());
    if (base + to < 0 || base + to > int64(bytes.size())) return kInvalidArgument;
    at_ = size_t(base + to);
    if (at) *at = int64(at_);
    return kResultOk;
  }
  tresult PLUGIN_API tell(int64* at) override { return *at = int64(at_), kResultOk; }

 private:
  size_t at_ = 0;
};
}  // namespace
