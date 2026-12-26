#pragma once
#include "host.h"
#import <Foundation/Foundation.h>

/** Its window, while sound plays through it, as `picture.png` in the folder: how large it is, and what came out. Where
    there is a file of settings, as `play` leaves them, it is opened first. `sharp`: on a Retina screen, or not at all. */
NSDictionary* pictured(Bundle& bundle, const std::string& nativeId, const std::string& folder, const std::string& settings,
                       bool sharp);
