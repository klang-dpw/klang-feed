# The open test host, for both kinds of Mac. `make` is all it takes, with Apple's command line tools.
ARCHS ?= arm64 x86_64
OUT := build
FLAGS := -std=c++20 -O2 -g -mmacosx-version-min=12.0 $(addprefix -arch ,$(ARCHS)) \
  -fobjc-arc -Wall -Wextra -Werror -DRELEASE=1 -Isrc -isystem vendor/vst3 -isystem vendor/clap/include
VST3 := vendor/vst3/pluginterfaces/base/funknown.cpp vendor/vst3/pluginterfaces/base/coreiids.cpp

$(OUT)/klang-test-host: $(wildcard src/*) $(VST3) Makefile
	@mkdir -p $(OUT)
	clang++ $(FLAGS) src/*.mm -x c++ -fno-objc-arc $(VST3) -o $@.$$$$ \
	  -framework Foundation -framework AudioToolbox -framework CoreAudio \
	  && mv $@.$$$$ $@; rm -rf $@.$$$$*

# A plug-in for the tests, that goes wrong on purpose.
FIXTURE := $(OUT)/Fixture.clap
$(FIXTURE)/Contents/MacOS/Fixture: test/fixture/fixture.c test/fixture/Info.plist Makefile
	@mkdir -p $(dir $@)
	cp test/fixture/Info.plist $(FIXTURE)/Contents/Info.plist
	clang -std=c11 -O1 -Wall -Wextra -Werror $(addprefix -arch ,$(ARCHS)) -bundle -isystem vendor/clap/include $< -o $@.$$$$ \
	  && mv $@.$$$$ $@
# And the version after it.
NEXT := $(OUT)/next/Fixture.clap
$(NEXT)/Contents/MacOS/Fixture: test/fixture/fixture.c test/fixture/Info.plist Makefile
	@mkdir -p $(dir $@)
	cp test/fixture/Info.plist $(NEXT)/Contents/Info.plist
	clang -std=c11 -O1 -Wall -Wextra -Werror -DNEXT $(addprefix -arch ,$(ARCHS)) -bundle -isystem vendor/clap/include $< -o $@.$$$$ \
	  && mv $@.$$$$ $@
all: $(OUT)/klang-test-host $(FIXTURE)/Contents/MacOS/Fixture $(NEXT)/Contents/MacOS/Fixture

clean:
	rm -rf $(OUT)
.PHONY: all clean
.DEFAULT_GOAL := all
