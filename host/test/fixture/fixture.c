// A CLAP of plug-ins for the host's tests: some that are right, each in a way of its own, and some that go wrong in one.
// Built twice: with NEXT it is the version after, in which some that were right are changed, each in one way.
// With ALONE it holds the first of them, which is right.
#include <clap/clap.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

enum { RIGHT, FORGETS, BROKEN, CRASHES, HANGS, REFUSES, EMPTY, LATE, MIDI, SILENT, LOUDER, RENAMED, DELAYED, NARROW, UPSET,
  DRIVEN, ENDLESS, STATELESS, STALE, SLOW, TUNED, HURRIED, GONE, COUNT };
#ifdef NEXT
static const bool next = true;
#else
static const bool next = false;
#endif
#ifdef ALONE
static const bool alone = true;
#else
static const bool alone = false;
#endif
static const char* const effect[] = {CLAP_PLUGIN_FEATURE_AUDIO_EFFECT, CLAP_PLUGIN_FEATURE_STEREO, NULL};
#define ONE(id) {CLAP_VERSION_INIT, "org.example." id, "Example " id, "Acme", "", "", "", "1.2.3", "", effect}
static const clap_plugin_descriptor_t each[COUNT] = {ONE("right"), ONE("forgets"), ONE("broken"), ONE("crashes"), ONE("hangs"), ONE("refuses"),
  ONE("empty"), ONE("late"), ONE("midi"), ONE("silent"), ONE("louder"), ONE("renamed"), ONE("delayed"), ONE("narrow"), ONE("upset"),
  ONE("driven"), ONE("endless"), ONE("stateless"), ONE("stale"), ONE("slow"), ONE("tuned"), ONE("hurried"), ONE("gone")};

// SLOW is right for a host that is one: its gain counts once the main thread came by; it holds sound back by 64 frames once it
// was started anew, for which it asks; and it adds what it played half a second before.
enum { HELD = 64, ECHO = 24000, ROOM = ECHO + 2 * HELD };
typedef struct { clap_plugin_t plugin; int kind; double gain, later, shown; bool held; const clap_host_t* host;
  int started, at; float past[2][ROOM]; double loud, turns; int key; } Self;
static Self* of(const clap_plugin_t* plugin) { return plugin->plugin_data; }

static uint32_t ports(const clap_plugin_t* p, bool in) { return (void)p, (void)in, 1; }
static bool port(const clap_plugin_t* p, uint32_t i, bool in, clap_audio_port_info_t* info) {
  (void)in;
  memset(info, 0, sizeof *info);
  info->channel_count = next && of(p)->kind == NARROW ? 1 : 2;
  info->port_type = info->channel_count == 1 ? CLAP_PORT_MONO : CLAP_PORT_STEREO;
  return i == 0;
}
static const clap_plugin_audio_ports_t audio = {ports, port};
static uint32_t count(const clap_plugin_t* p) { return (void)p, 1; }
static bool info(const clap_plugin_t* p, uint32_t i, clap_param_info_t* into) {
  memset(into, 0, sizeof *into);
  into->id = next && of(p)->kind == RENAMED ? 8 : 7;
  into->flags = CLAP_PARAM_IS_AUTOMATABLE;
  strcpy(into->name, "Gain");
  into->max_value = 2, into->default_value = 1;
  return i == 0;
}
// One shows what was last set, and not what it opened since.
static bool value(const clap_plugin_t* p, clap_id id, double* into) { return *into = of(p)->kind == STALE ? of(p)->shown : of(p)->gain, id == 7 || id == 8; }
static bool to_text(const clap_plugin_t* p, clap_id id, double v, char* into, uint32_t size) { return (void)p, (void)id, snprintf(into, size, "%g", v) > 0; }
static bool to_value(const clap_plugin_t* p, clap_id id, const char* text, double* into) { return (void)p, (void)id, *into = atof(text), true; }
static void take(const clap_plugin_t* p, const clap_input_events_t* in) {
  for (uint32_t i = 0; i < in->size(in); i++) {
    const clap_event_header_t* event = in->get(in, i);
    if (event->type == CLAP_EVENT_PARAM_VALUE) {
      of(p)->shown = of(p)->later = ((const clap_event_param_value_t*)event)->value;
      if (of(p)->kind == SLOW) of(p)->host->request_callback(of(p)->host), of(p)->host->request_restart(of(p)->host);
      else of(p)->gain = of(p)->later;
    }
    if (event->type == CLAP_EVENT_MIDI) of(p)->held = ((const clap_event_midi_t*)event)->data[0] == 0x90;
  }
}
static void flush(const clap_plugin_t* p, const clap_input_events_t* in, const clap_output_events_t* out) { (void)out, take(p, in); }
static const clap_plugin_params_t params = {count, info, value, to_text, to_value, flush};
static bool save(const clap_plugin_t* p, const clap_ostream_t* to) {
  const double usual = 1;
  return to->write(to, of(p)->kind == EMPTY ? &usual : &of(p)->gain, 8) == 8;
}
static bool load(const clap_plugin_t* p, const clap_istream_t* from) {
  double gain;
  if (of(p)->kind == REFUSES || from->read(from, &gain, 8) != 8) return false;
  if (next && of(p)->kind == UPSET) gain = 1;
  if (of(p)->kind == LATE) of(p)->later = gain, of(p)->host->request_callback(of(p)->host);
  else if (of(p)->kind != FORGETS) of(p)->gain = gain;
  return true;
}
// What it opened counts once the main thread comes by.
static void on_main(const clap_plugin_t* p) { of(p)->gain = of(p)->later; }
// Plays where it plays: a host that calls this elsewhere is wrong.
static void rests(const clap_plugin_t* p) {
  (void)p;
  if (pthread_main_np()) abort();
}
static uint32_t notes(const clap_plugin_t* p, bool in) { return (void)p, in; }
static bool note(const clap_plugin_t* p, uint32_t i, bool in, clap_note_port_info_t* info) {
  (void)p;
  memset(info, 0, sizeof *info);
  info->supported_dialects = info->preferred_dialect = CLAP_NOTE_DIALECT_MIDI;
  return in && i == 0;
}
static const clap_plugin_note_ports_t note_ports = {notes, note};
static const clap_plugin_state_t state = {save, load};
static uint32_t delay(const clap_plugin_t* p) { return of(p)->kind == SLOW && of(p)->started > 1 ? HELD : next && of(p)->kind == DELAYED ? 64 : 0; }
static const clap_plugin_latency_t latency = {delay};

// HURRIED works in the background, and leaves a hole where somebody waits for its sound.
static bool waits(const clap_plugin_t* p) { return (void)p, false; }
static bool in_no_hurry(const clap_plugin_t* p, clap_plugin_render_mode mode) { return of(p)->held = mode == CLAP_RENDER_OFFLINE, true; }
static const clap_plugin_render_t render = {waits, in_no_hurry};

static bool yes(const clap_plugin_t* p) { return (void)p, true; }
static void none(const clap_plugin_t* p) { (void)p; }
static bool activate(const clap_plugin_t* p, double rate, uint32_t least, uint32_t most) { return of(p)->started++, (void)rate, (void)least, (void)most, true; }
static void destroy(const clap_plugin_t* p) { free(of(p)); }
static clap_process_status process(const clap_plugin_t* p, const clap_process_t* block) {
  take(p, block->in_events);
  puts("a plug-in may print what it likes");
  if (of(p)->kind == CRASHES) abort();
  while (of(p)->kind == HANGS) sleep(1);
  if (of(p)->kind == SLOW) {
    for (uint32_t i = 0; i < block->frames_count; i++, of(p)->at = (of(p)->at + 1) % ROOM)
      for (int channel = 0; channel < 2; channel++) {
        float* past = of(p)->past[channel];
        const int at = of(p)->at, held = delay(p) ? HELD : 0;
        past[at] = block->audio_inputs[0].data32[channel][i] * (float)of(p)->gain;
        block->audio_outputs[0].data32[channel][i] = past[(at + ROOM - held) % ROOM] + past[(at + ROOM - ECHO - held) % ROOM];
      }
    return CLAP_PROCESS_CONTINUE;
  }
  // One that plays notes, told in MIDI alone, and breaks when its control moves under one.
  // One in tune plays each key from the very frame it was asked for, and half as loud where nobody says which beat it is.
  if (of(p)->kind == TUNED) {
    const clap_event_transport_t* music = block->transport;
    const double beat = music ? (double)music->song_pos_beats / CLAP_BEATTIME_FACTOR : -1;
    const bool in_time = music && fabs(beat - (double)music->song_pos_seconds / CLAP_SECTIME_FACTOR * music->tempo / 60) < 1e-6;
    for (uint32_t i = 0, next_one = 0; i < block->frames_count; i++) {
      for (; next_one < block->in_events->size(block->in_events); next_one++) {
        const clap_event_midi_t* event = (const clap_event_midi_t*)block->in_events->get(block->in_events, next_one);
        if (event->header.time > i) break;
        if (event->header.type != CLAP_EVENT_MIDI) continue;
        const bool on = event->data[0] >> 4 == 9;
        if (on) of(p)->key = event->data[1], of(p)->loud = event->data[2] / 127.0, of(p)->turns = 0;
        else if (event->data[1] == of(p)->key) of(p)->loud = 0;
      }
      const double heard = of(p)->loud * (in_time ? 1 : 0.5) * of(p)->gain * 0.5;
      for (uint32_t channel = 0; channel < 2; channel++)
        block->audio_outputs[0].data32[channel][i] = (float)(heard * cos(6.283185307179586 * of(p)->turns));
      of(p)->turns += 440 * pow(2, (of(p)->key - 69) / 12.0) / 48000;
    }
    return CLAP_PROCESS_CONTINUE;
  }
  const float tone = !of(p)->held ? 0 : of(p)->gain == 2 ? NAN : 0.5f;
  // Louder at once, or only once somebody moved its control.
  const float also = of(p)->kind == SILENT || (of(p)->kind == HURRIED && !of(p)->held) ? 0 : !next ? 1 : of(p)->kind == LOUDER ? 1.1f :
      of(p)->kind == DRIVEN && of(p)->gain != 1 ? 6 : 1;
  for (uint32_t channel = 0; channel < block->audio_outputs[0].channel_count; channel++)
    for (uint32_t i = 0; i < block->frames_count; i++)
      block->audio_outputs[0].data32[channel][i] = of(p)->kind == MIDI ? tone :
          of(p)->kind == BROKEN && i == 3 ? NAN : next && of(p)->kind == ENDLESS && i == 3 ? INFINITY : block->audio_inputs[0].data32[channel][i] * (float)of(p)->gain * also;
  return CLAP_PROCESS_CONTINUE;
}
static const void* extension(const clap_plugin_t* p, const char* id) {
  (void)p;
  if (!strcmp(id, CLAP_EXT_AUDIO_PORTS)) return &audio;
  if (!strcmp(id, CLAP_EXT_PARAMS)) return &params;
  if (!strcmp(id, CLAP_EXT_LATENCY)) return &latency;
  if (!strcmp(id, CLAP_EXT_RENDER) && of(p)->kind == HURRIED) return &render;
  if (!strcmp(id, CLAP_EXT_NOTE_PORTS) && (of(p)->kind == MIDI || of(p)->kind == TUNED)) return &note_ports;
  return strcmp(id, CLAP_EXT_STATE) || of(p)->kind == STATELESS ? NULL : &state;
}
static uint32_t plugins(const clap_plugin_factory_t* f) { return (void)f, alone ? 1 : next ? GONE : COUNT; }
static const clap_plugin_descriptor_t* descriptor(const clap_plugin_factory_t* f, uint32_t i) { return (void)f, i < COUNT ? &each[i] : NULL; }
static const clap_plugin_t* create(const clap_plugin_factory_t* f, const clap_host_t* host, const char* id) {
  (void)f;
  for (int kind = 0; kind < COUNT; kind++) {
    if (strcmp(each[kind].id, id)) continue;
    Self* self = calloc(1, sizeof *self);
    self->kind = kind, self->gain = self->shown = 1, self->host = host;
    self->plugin = (clap_plugin_t){&each[kind], self, yes, destroy, activate, none, yes, rests, none, process, extension, on_main};
    return &self->plugin;
  }
  return NULL;
}
static const clap_plugin_factory_t factory = {plugins, descriptor, create};
static bool begin(const char* path) { return (void)path, true; }
static void end(void) {}
static const void* get(const char* id) { return strcmp(id, CLAP_PLUGIN_FACTORY_ID) ? NULL : &factory; }
CLAP_EXPORT const clap_plugin_entry_t clap_entry = {CLAP_VERSION_INIT, begin, end, get};
