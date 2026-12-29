// A sound example: music played through a plug-in with its controls set, as a DAW plays it.
#pragma once
#include "host.h"
#import <Foundation/Foundation.h>

/** Its controls, each with what it says of its values. */
NSArray* controlsOf(Bundle& bundle, const std::string& nativeId);
/** What it saves as it comes: for somebody to change, and to record with as `in.state`. */
std::vector<uint8_t> settingsOf(Bundle& bundle, const std::string& nativeId);
/**
 * Plays through it what the folder has: `in.f32`, two channels in turn at 48 kHz, or the notes of `in.notes`, or both, which
 * then has the tempo of the music. Leaves `example.f32`, what came out, and of sound `before.f32`, what it was given, alike
 * in length and channels. With `in.state`, settings that it saved, it opens those first. `settings` are `<control>=<words>`, in the plug-in's own,
 * or `<control>:=<number>`; a control is its name, or `#<id>`; `#program`, first, is which
 * of the programs that it brings.
 */
NSDictionary* recorded(Bundle& bundle, const std::string& nativeId, const std::string& folder,
                       const std::vector<std::string>& settings);
