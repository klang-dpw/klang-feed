#pragma once
#import <AppKit/AppKit.h>

/** A Retina screen: this Mac's, or one that is only there while this program runs, as the Macs that try plug-ins have none.
    Nil: this macOS makes none. */
NSScreen* sharpScreen();
