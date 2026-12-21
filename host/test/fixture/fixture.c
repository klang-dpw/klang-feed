// A CLAP of six plug-ins for the host's tests: one that is right, and five that each go wrong in one way.
#include <clap/clap.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

enum { RIGHT, FORGETS, BROKEN, CRASHES, HANGS, REFUSES, COUNT };
static const char* const effect[] = {CLAP_PLUGIN_FEATURE_AUDIO_EFFECT, CLAP_PLUGIN_FEATURE_STEREO, NULL};
#define ONE(id) {CLAP_VERSION_INIT, "org.example." id, "Example " id, "Acme", "", "", "", "1.2.3", "", effect}
static const clap_plugin_descriptor_t each[COUNT] = {ONE("right"), ONE("forgets"), ONE("broken"), ONE("crashes"), ONE("hangs"), ONE("refuses")};

typedef struct { clap_plugin_t plugin; int kind; double gain; } Self;
static Self* of(const clap_plugin_t* plugin) { return plugin->plugin_data; }

static uint32_t ports(const clap_plugin_t* p, bool in) { return (void)p, (void)in, 1; }
static bool port(const clap_plugin_t* p, uint32_t i, bool in, clap_audio_port_info_t* info) {
  (void)p, (void)in;
  memset(info, 0, sizeof *info);
  info->channel_count = 2;
  info->port_type = CLAP_PORT_STEREO;
  return i == 0;
}
static const clap_plugin_audio_ports_t audio = {ports, port};
static uint32_t count(const clap_plugin_t* p) { return (void)p, 1; }
static bool info(const clap_plugin_t* p, uint32_t i, clap_param_info_t* into) {
  (void)p;
  memset(into, 0, sizeof *into);
  into->id = 7;
  into->flags = CLAP_PARAM_IS_AUTOMATABLE;
  strcpy(into->name, "Gain");
  into->max_value = 2, into->default_value = 1;
  return i == 0;
}
static bool value(const clap_plugin_t* p, clap_id id, double* into) { return *into = of(p)->gain, id == 7; }
static bool to_text(const clap_plugin_t* p, clap_id id, double v, char* into, uint32_t size) { return (void)p, (void)id, snprintf(into, size, "%g", v) > 0; }
static bool to_value(const clap_plugin_t* p, clap_id id, const char* text, double* into) { return (void)p, (void)id, *into = atof(text), true; }
static void take(const clap_plugin_t* p, const clap_input_events_t* in) {
  for (uint32_t i = 0; i < in->size(in); i++) {
    const clap_event_header_t* event = in->get(in, i);
    if (event->type == CLAP_EVENT_PARAM_VALUE) of(p)->gain = ((const clap_event_param_value_t*)event)->value;
  }
}
static void flush(const clap_plugin_t* p, const clap_input_events_t* in, const clap_output_events_t* out) { (void)out, take(p, in); }
static const clap_plugin_params_t params = {count, info, value, to_text, to_value, flush};
static bool save(const clap_plugin_t* p, const clap_ostream_t* to) { return to->write(to, &of(p)->gain, 8) == 8; }
static bool load(const clap_plugin_t* p, const clap_istream_t* from) {
  double gain;
  if (of(p)->kind == REFUSES || from->read(from, &gain, 8) != 8) return false;
  if (of(p)->kind != FORGETS) of(p)->gain = gain;
  return true;
}
static const clap_plugin_state_t state = {save, load};

static bool yes(const clap_plugin_t* p) { return (void)p, true; }
static void none(const clap_plugin_t* p) { (void)p; }
static bool activate(const clap_plugin_t* p, double rate, uint32_t least, uint32_t most) { return (void)p, (void)rate, (void)least, (void)most, true; }
static void destroy(const clap_plugin_t* p) { free(of(p)); }
static clap_process_status process(const clap_plugin_t* p, const clap_process_t* block) {
  take(p, block->in_events);
  puts("a plug-in may print what it likes");
  if (of(p)->kind == CRASHES) abort();
  while (of(p)->kind == HANGS) sleep(1);
  for (int channel = 0; channel < 2; channel++)
    for (uint32_t i = 0; i < block->frames_count; i++)
      block->audio_outputs[0].data32[channel][i] =
          of(p)->kind == BROKEN && i == 3 ? NAN : block->audio_inputs[0].data32[channel][i] * (float)of(p)->gain;
  return CLAP_PROCESS_CONTINUE;
}
static const void* extension(const clap_plugin_t* p, const char* id) {
  (void)p;
  if (!strcmp(id, CLAP_EXT_AUDIO_PORTS)) return &audio;
  if (!strcmp(id, CLAP_EXT_PARAMS)) return &params;
  return strcmp(id, CLAP_EXT_STATE) ? NULL : &state;
}
static uint32_t plugins(const clap_plugin_factory_t* f) { return (void)f, COUNT; }
static const clap_plugin_descriptor_t* descriptor(const clap_plugin_factory_t* f, uint32_t i) { return (void)f, i < COUNT ? &each[i] : NULL; }
static const clap_plugin_t* create(const clap_plugin_factory_t* f, const clap_host_t* host, const char* id) {
  (void)f, (void)host;
  for (int kind = 0; kind < COUNT; kind++) {
    if (strcmp(each[kind].id, id)) continue;
    Self* self = calloc(1, sizeof *self);
    self->kind = kind, self->gain = 1;
    self->plugin = (clap_plugin_t){&each[kind], self, yes, destroy, activate, none, yes, none, none, process, extension, none};
    return &self->plugin;
  }
  return NULL;
}
static const clap_plugin_factory_t factory = {plugins, descriptor, create};
static bool begin(const char* path) { return (void)path, true; }
static void end(void) {}
static const void* get(const char* id) { return strcmp(id, CLAP_PLUGIN_FACTORY_ID) ? NULL : &factory; }
CLAP_EXPORT const clap_plugin_entry_t clap_entry = {CLAP_VERSION_INIT, begin, end, get};
