# Third-party notices

## WFHelper

Parts of Tenno Deck are adapted from WFHelper (https://github.com/WFHelper/wfhelper):

- AlecaFrame cache decryption (`server/inventory.mjs`)
- Debug output (DBWIN) listener (`server/dbwinWorker.mjs`)
- Reward-screen and whisper log patterns (`server/game.mjs`)
- Relic reward card layout ratios (`electron/relicScanner.mjs`)

MIT License

Copyright (c) 2026 WFHelper

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## warframe-public-export-plus

Riven stat base values and name syllables (`public/data/rivenStats.json`) are generated from
[warframe-public-export-plus](https://github.com/calamity-inc/warframe-public-export-plus) by calamity-inc, used under the MIT License.

## electron-updater

In-app updates use [electron-updater](https://github.com/electron-userland/electron-builder) by Vladimir Krivosheev and contributors, used under the MIT License.

## Game data and libraries

Item, relic and node data in `public/data/` is generated from [@wfcd/items](https://github.com/WFCD/warframe-items) and
[warframe-worldstate-data](https://github.com/WFCD/warframe-worldstate-data) by the Warframe Community Developers, used under the MIT License.
The app also includes warframe-worldstate-parser (WFCD), React, Electron, Koffi and @napi-rs/system-ocr, all under the MIT License,
and reflect-metadata, under the Apache License 2.0. React and the data packages are built into the app; their license is the MIT text above, with these copyright lines:

- @wfcd/items: Copyright (c) 2017 Kaptard
- warframe-worldstate-data: Copyright (c) 2016 Matej Voboril
- React: Copyright (c) Meta Platforms, Inc. and affiliates.
- warframe-public-export-plus: Copyright (c) 2024-2026 Calamity, Inc.

The other packages ship with their own license files inside the app.

Warframe and its item names and images belong to Digital Extremes. Tenno Deck is not made or endorsed by them.
