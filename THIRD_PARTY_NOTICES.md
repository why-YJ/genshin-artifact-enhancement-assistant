# Third-Party Notices and Licenses

This project is released under the MIT License. See [LICENSE](LICENSE).

The project interoperates with the following external tools and includes limited data tables or mappings derived from an MIT-licensed upstream project. No third-party binaries or full source trees are bundled in this repository.

## GGScanner

- Repository: <https://github.com/Anyrainel/GGScanner>
- Role: optional external OCR scanner that exports Genshin Impact account data in GOOD v3 JSON.
- Redistribution: **not bundled or redistributed** by this repository. The optimizer consumes GOOD v3 JSON files that users obtain separately.
- License status: as of 2026-12-20, GitHub's repository metadata reports **no declared license** (`license: null`) for `Anyrainel/GGScanner`. This project does not claim that GGScanner is open-source licensed and does not copy its source code or binaries. Users must obtain and use GGScanner under the terms provided by its upstream repository.
- Alternative input: any GOOD v3 exporter can provide the JSON input; GGScanner is not required by the core GOOD-to-Mona conversion and optimization code.

## Mona / genshin_artifact

- Repository: <https://github.com/1803233552/genshin_artifact>
- License: MIT License, Copyright (c) 2021 wormtql.
- Role:
  - External artifact optimization engine loaded from a separately installed Mona web frontend/WASM build. The repository does not bundle Mona's binaries or source tree.
  - Artifact main-stat value tables and parts of the GOOD/Mona set, stat, slot and character mapping in `src/constants.mjs` are derived from Mona's `src/utils/goodConverter.ts` and related public data definitions.
- Full upstream license text: [third_party/licenses/genshin_artifact-MIT.txt](third_party/licenses/genshin_artifact-MIT.txt).

## mona-web

- Repository: <https://github.com/xenon2333/mona>
- License: MIT License, Copyright (c) 2025 Xenon.
- Role: community-hosted static frontend for Mona, loaded locally by the user. The repository does not bundle the frontend or its WASM binary.
- Full upstream license text: [third_party/licenses/mona-web-MIT.txt](third_party/licenses/mona-web-MIT.txt).

## Trademarks

Genshin Impact and related names, characters, images and game data are trademarks or copyrighted materials of HoYoverse/miHoYo. This project is an unofficial community tool and is not affiliated with or endorsed by HoYoverse/miHoYo.
