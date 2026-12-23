# The open test host, for both kinds of Mac. `make` is all it takes, with Apple's command line tools.
ARCHS ?= arm64 x86_64
OUT := build
FLAGS := -std=c++20 -O2 -g -mmacosx-version-min=12.0 $(addprefix -arch ,$(ARCHS)) \
  -fobjc-arc -Wall -Wextra -Werror -DRELEASE=1 -Isrc -isystem vendor/vst3 -isystem vendor/clap/include
VST3 := vendor/vst3/pluginterfaces/base/funknown.cpp vendor/vst3/pluginterfaces/base/coreiids.cpp

$(OUT)/klang-test-host: $(wildcard src/*) $(VST3) Makefile
	@mkdir -p $(OUT)
	clang++ $(FLAGS) src/*.mm -x c++ -fno-objc-arc $(VST3) -o $@.$$$$ \
	  -framework AppKit -framework Foundation -framework AudioToolbox -framework CoreAudio \
	  && mv $@.$$$$ $@; rm -rf $@.$$$$*

# Plug-ins for the tests, many of which go wrong on purpose; the version after them; and of both, one that is right alone.
FIXTURES := $(OUT) $(OUT)/next $(OUT)/alone $(OUT)/alone/next
$(OUT)/next/%: DEFINES := -DNEXT
$(OUT)/alone/%: DEFINES := -DALONE
$(OUT)/alone/next/%: DEFINES := -DALONE -DNEXT
PROGRAMS := $(addsuffix /Fixture.clap/Contents/MacOS/Fixture,$(FIXTURES))
$(PROGRAMS): test/fixture/fixture.c test/fixture/Info.plist Makefile
	@mkdir -p $(dir $@)
	cp test/fixture/Info.plist $(dir $@)../Info.plist
	clang -std=c11 -O1 -Wall -Wextra -Werror $(DEFINES) $(addprefix -arch ,$(ARCHS)) -bundle -isystem vendor/clap/include $< -o $@.$$$$ \
	  && mv $@.$$$$ $@
$(OUT)/test-memory: test/memory.cpp src/vst3-memory.h $(VST3) Makefile
	@mkdir -p $(OUT)
	clang++ $(filter-out -fobjc-arc,$(FLAGS)) test/memory.cpp $(VST3) -o $@.$$$$ -framework CoreFoundation && mv $@.$$$$ $@; rm -rf $@.$$$$*
all: $(OUT)/klang-test-host $(OUT)/test-memory $(PROGRAMS)

clean:
	rm -rf $(OUT)
.PHONY: all clean
.DEFAULT_GOAL := all
