# The barcode reader

Labels are read back with [zxing-wasm](https://github.com/Sec-ant/zxing-wasm), which is distributed under the MIT licence in `../THIRD_PARTY.txt`. Its WebAssembly is built from:

- [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp) and the bindings of zxing-wasm, under the Apache License 2.0 in `LICENSE`.
- libzueci, an open source UTF-8 ECI library adapted from libzint, which is a part of ZXing-C++. It is distributed under the BSD-3-Clause licence in `LIBZUECI.txt`.
