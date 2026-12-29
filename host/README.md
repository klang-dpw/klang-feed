# The test host

Loads one plug-in (an Audio Unit version 2, a VST3 or a CLAP), plays through it, and says what it saw, as JSON.

```sh
make -C host
host/build/klang-test-host describe Gate.vst3                                      # its native IDs, names, versions
host/build/klang-test-host play Gate.vst3 abcdef019182faeb54696c7267743132 before/ # and one of them, tried
host/build/klang-test-host after New/Gate.vst3 abcdef019182faeb54696c7267743132 before/
```

It takes a bundle where it lies: nothing has to be installed. **It runs the plug-in's code as you**, like a DAW. For a
plug-in you wouldn't run, use a Mac you can throw away.

One process tries one plug-in and ends, so a crash or a hang is an answer: whoever starts it sees how it ended. `play`

1. plays silence, a tone, a sweep and noise through it as it comes, at 48 kHz, and measures what comes out (`sound`);
2. does the same with another one, and says how far apart they are (`again`, in dB; −400 is no difference). Many
   plug-ins differ by design: noise, a free-running modulation. `delay` is what it says now that it holds sound back;
3. moves every control to its ends while it plays (an instrument a note), or a thousand from all over (`moved`);
4. sets every control away from its usual place, saves its settings, opens them in another one, and says whether they
   came back (`state`): `kept`, whether they are others than a new one saves, as else nothing was saved; `same`, saved
   again they are the same bytes; and `lost`, which controls
   are elsewhere, by what it shows of them.

With a folder, `play` leaves the sound of step 1 and the settings of step 4 in it, and says where each control was
(`values`). And as a control at its end may switch everything off, it moves each a quarter of the way there, and leaves those
settings too, with the sound a new one makes with them. `moved` in `state` says how loud that is (`peak`), and how far from the
one that saved them (`apart`) and from one that is new (`changed`): some show a host old values of controls that did come back. `after` is for another version of the plug-in: it
says how far its sound is from that one's (`apart`, in dB), whether it opens those settings, where its controls are then, and
the same of what was `moved`.

`picture` leaves `picture.png` in a folder: the window of a VST3 as it comes, shown for some seconds while a chord and a note play
through it. Many draw nothing without sound, or where nobody could see them, so it is in front of everything for that long. It
answers with its size, how many pixels it has to a point, and the loudest that came out. With `--sharp` that is two: where this Mac
has no Retina screen it makes one that is there for as long, and where macOS makes none (as on GitHub's Apple silicon Macs) it says so. A sampler has nothing to show or play until it holds a sample: it may
be given settings to open first, in the form `play` leaves them.

```sh
host/build/klang-test-host picture Gate.vst3 abcdef019182faeb54696c7267743132 pictures/
```

`controls` lists what it can be set to: each control with its number, its name and what it says at its ends or at each of its
choices, and the presets that it opens by itself. `record` sets some of them, plays a sound or notes through it, and leaves
what came out in a folder; where that has an `in.state`, it opens those settings first. It tells the plug-in that nobody waits
for the sound, as a DAW does that exports. `settings` leaves what a plug-in saves as it comes, for somebody to change.
`klang-feed page` makes the sounds of a plugin's page with the three.

**It reports, and judges nothing.** What stops a plug-in from being offered is for whoever asks. And it finds
accidents, never malice: a plug-in runs in the process that writes the answer, so one that wants to can write it itself.

It is a universal program: which processor's code of the plug-in it loads is its own, so
`arch -x86_64 host/build/klang-test-host …` tries the Intel code on an Apple silicon Mac.

`vendor/` holds the published interfaces of [CLAP](https://github.com/free-audio/clap) and
[VST3](https://github.com/steinbergmedia/vst3_pluginterfaces), unchanged, under their own licences (both MIT).
`test/fixture/` is a CLAP that goes wrong on purpose, for the tests in `cli/klang-feed/test/host.test.ts`.
