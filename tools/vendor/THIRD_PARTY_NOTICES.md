# GetFluxLabs Tools — third-party notices

All third-party code in this folder is bundled locally so that every tool page runs
with `script-src 'self'` (no CDN requests). Both libraries are MIT licensed.

## pdf-lib 1.17.1 (`pdf-lib.min.js`)

- Used by: `/tools/pdf-merge/`
- Source: https://github.com/Hopding/pdf-lib (npm `pdf-lib@1.17.1`, `dist/pdf-lib.min.js`)
- SHA-256: `0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f`
- License: MIT — Copyright (c) 2019 Andrew Dillon (full text in `pdf-lib.LICENSE.md`).
  The bundle also embeds Microsoft's `tslib` helpers, Apache License 2.0,
  Copyright (c) Microsoft Corporation.

## qrcode-generator 1.4.4 (`qrcode.js`)

- Used by: `/tools/qr/`
- Source: https://github.com/kazuhikoarase/qrcode-generator (npm `qrcode-generator@1.4.4`, `qrcode.js`)
- SHA-256: `18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780`
- License: MIT — Copyright (c) 2009 Kazuhiko Arase
- "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

### MIT License (qrcode-generator)

Permission is hereby granted, free of charge, to any person obtaining a copy of this
software and associated documentation files (the "Software"), to deal in the Software
without restriction, including without limitation the rights to use, copy, modify,
merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be included in all copies
or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
THE USE OR OTHER DEALINGS IN THE SOFTWARE.
