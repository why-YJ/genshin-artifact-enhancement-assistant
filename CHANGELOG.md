# Changelog

All notable changes to this project are documented in this file.

## 1.0.1

- Added prominent documentation and generated-report warnings that support/utility roles may be optimized against the wrong damage-oriented objective.
- Documented known limitations for shields, healers, batteries, functional sets, and manual review requirements.

## 1.0.0

- Initial public release of the GOOD v3 → Mona optimization → loadout pipeline.
- Added GOOD v3 validation, sanitization, Chinese name localization, and Mona format conversion.
- Added local headless-browser integration with a separately installed Mona web/WASM build.
- Added per-character forced four-piece set constraints and optional scan supplement data.
- Added disjoint artifact allocation with adaptive re-optimization and pairwise local improvement.
- Added Markdown/JSON reports, exact `loadouts.json` export, and GGScanner equip request generation.
- Added `equip --apply` support for submitting exact equip instructions to a locally running GGScanner manager service.
- Added unit tests for conversion, allocation, supplements, loadouts, equip requests, and privacy guards.
