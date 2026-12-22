// A sound example: music played through a plug-in with its controls set, as a DAW plays it.
#pragma once
#include "host.h"
#import <Foundation/Foundation.h>

/** Its controls, each with what it says of its values. */
NSArray* controlsOf(Bundle& bundle, const std::string& nativeId);
/**
 * Plays `in.f32` of the folder (two channels in turn, at 48 kHz) through it, and leaves `before.f32`, what it was given, and
 * `example.f32`, what came out, alike in length and channels. `settings` are `<control>=<words>`, in the plug-in's own,
 * or `<control>:=<number>`; a control is its name, or `#<id>`.
 */
NSDictionary* recorded(Bundle& bundle, const std::string& nativeId, const std::string& folder,
                       const std::vector<std::string>& settings);
