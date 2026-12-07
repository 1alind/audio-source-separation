# StemLab · Audio Source Separation

A static, browser-only UVR-MDX-Net vocal and instrumental separator. It separates music into two WAV stems:

- Vocals
- Instrumental

## Run

No build step and no backend are required. Serve this folder over HTTPS or localhost:

\`\`\`bash
python -m http.server 8080
\`\`\`

Open http://localhost:8080.

You can also deploy the repository as a static site on Vercel or another HTTPS static host. The included \`vercel.json\` enables cross-origin isolation headers so browsers that support it can use multi-threaded WebAssembly.

## How it works

- Model: \`UVR-MDX-NET-Voc_FT.onnx\` from the open-source UVR public MDX-Net model export.
- Runtime: ONNX Runtime Web (WASM).
- Inference: entirely in the browser. The audio file is never uploaded.
- The ONNX model is downloaded from Hugging Face on first use (about 66.8 MB) and can then be cached by the browser.
- Audio is decoded/resampled by the browser AudioContext to 44.1 kHz, then processed in 5.93-second chunks with overlap-safe padding.

## Notes

- The browser needs enough memory for the model, decoded audio, and two output tracks. Shorter tracks are easier on phones.
- Audio format support depends on the browser's built-in decoder. WAV and MP3 are the safest choices.
- Output tracks are 16-bit stereo WAV.
- The first model download requires an internet connection. After that, the browser may reuse its cached copy.
- The project does not include a backend, API key, analytics, or audio upload endpoint.

## Credits

- UVR-MDX-Net Voc FT model: Ultimate Vocal Remover (UVR); credit to developers Anjok07 and aufr33.
- MDX-Net architecture: [KUIELab MDX-Net](https://github.com/kuielab/mdx-net).
- FFT implementation: [fft.js](https://github.com/indutny/fft.js), MIT.

## Termux audio dataset preparation

An Android/Termux workflow is available for converting matching MP3 + SRT recordings into separate 24 kHz mono PCM16 WAV clips. It uses FFmpeg directly instead of decoding the entire recording into a browser AudioBuffer, and supports local clip review plus a verified-only metadata.csv export.

See [termux/README.md](./termux/README.md) for installation and usage. The browser Files workspace remains available separately.
