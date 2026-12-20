# Offline Translator

English and Spanish translation that runs entirely on your phone. Type, speak or take a photo, with no connection and nothing sent anywhere. Built for a Pixel 5, works in any recent Chromium browser.

## Install

1. Open the site in Chrome on Wi-Fi.
2. Tap **Download everything** (about 200 MB, once).
3. Tap **Add to Home screen** in Settings, or use Chrome's menu.

To read translations aloud offline, Android needs the voice for that language: Settings > search "text-to-speech" > Google engine > Install voice data.

## What runs where

Everything uses WebAssembly on the CPU. These models are 8-bit or small, which suits a phone CPU; WebGPU would need larger weights and gain little on the Pixel 5's GPU. The service worker adds the headers GitHub Pages cannot send, which unlocks multi-threading. Settings can measure the best thread count for the phone.

| Job | Model | Licence |
| --- | --- | --- |
| Translation | Mozilla Firefox Translations (base-memory), Bergamot engine | MPL 2.0 |
| Voice | OpenAI Whisper base or tiny, 8-bit ONNX | MIT (model), Apache 2.0 (conversion) |
| Photos | PaddleOCR PP-OCRv6 small or tiny | Apache 2.0 |
| Runtime | ONNX Runtime Web | MIT |
| Typeface | Atkinson Hyperlegible Next | OFL 1.1 |

The only change to any model: Whisper's encoder accepts clips shorter than 30 seconds (`tools/shorten_whisper_encoder.py`).

## Add a language

```sh
node tools/add-language.mjs fr French Français Parlez "J'écoute" fr-FR
```

This fetches Mozilla's models to and from English, checks them, and updates the app. Pairs without a direct model go through English. Whisper already covers the language. The photo models read Latin-script languages and Chinese (the Accurate one also Japanese), but not Cyrillic, Arabic, Korean and others.

## Develop

No build step or dependencies. After changing a file, run `node tools/build.mjs` to refresh the offline file list, then serve the folder over `localhost`. Tests: `node --test tests/*.mjs`.
