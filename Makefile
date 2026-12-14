# Use a clang distribution with the WebAssembly target and wasm-ld.
CC = clang

docs/engine.wasm: src/sha256.c
	$(CC) --target=wasm32 -std=c11 -O3 -Wall -Wextra -Werror -ffreestanding -nostdlib \
	    -Wl,--no-entry,--strip-all,--export=header,--export=best,--export=prepare,--export=scan \
	    -o $@ $<

.PHONY: test
test:
	node --test tests/*.test.mjs
