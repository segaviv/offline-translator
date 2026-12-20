# Offline Translator

Translation between English, Spanish and nine more languages that runs entirely on your phone. Type, speak or take a photo, with no connection and nothing sent anywhere. Built for a Pixel 5, works in any recent Chromium browser.

## Install

1. Open the site in Chrome on Wi-Fi.
2. Tap **Download everything** (about 140 MB, once).
3. Tap **Add to Home screen** in Settings, then **Install**.

To read translations aloud offline, Android needs the voice for that language: Settings > search "text-to-speech" > Google engine > Install voice data.

## What runs where

Everything uses WebAssembly on the CPU. These models are 8-bit or small, which suits a phone CPU; WebGPU would need larger weights and gain little on the Pixel 5's GPU. The service worker adds the headers GitHub Pages cannot send, which unlocks multi-threading. Settings can measure the best thread count for the phone.

| Job | Model | Licence |
| --- | --- | --- |
| Translation | Mozilla Firefox Translations (base-memory), Bergamot engine | MPL 2.0 |
| Voice | Cactus Whistle (English, Spanish, French, German, Italian) | Apache 2.0 |
| Voice, other languages | OpenAI Whisper base, 8-bit ONNX | MIT (model), Apache 2.0 (conversion) |
| Photos | PaddleOCR PP-OCRv6 small or tiny | Apache 2.0 |
| Runtime | ONNX Runtime Web | MIT |
| Typeface | Atkinson Hyperlegible Next | OFL 1.1 |

The only change to any model: Whisper's encoder accepts clips shorter than 30 seconds (`tools/shorten_whisper_encoder.py`).

## Languages

Spanish is in the repo. French, German, Italian, Portuguese, Russian, Arabic, Chinese, Japanese and Korean can be added inside the app (language menu > **Add a language…**), 73 to 106 MB each. The phone downloads those from the `@langle/mt-*` npm packages on jsDelivr, or unpkg if that fails. They are Mozilla's unmodified models: versions and SHA-256 checksums are pinned in `models/catalog.json`, and anything that does not match is rejected.

Pairs without English go through English. Photos can be read in all of these except Russian, Arabic and Korean; Japanese needs the Accurate photo model.

To offer another language, it needs models in both directions. Describe it in `tools/languages.json`, then run:

```sh
node tools/add-language.mjs fr
```

## Develop

No build step or dependencies. After changing a file, run `node tools/build.mjs` to refresh the offline file list, then serve the folder over `localhost`. Tests: `node --test tests/*.mjs`.
