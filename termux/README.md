# StemLab for Termux

Convert matching MP3 + SRT files into individual WAV clips directly on Android with FFmpeg. No browser decoding, server, Python package, or npm dependency is used.

## 1. Install

In Termux, run:

    pkg update && pkg upgrade
    pkg install nodejs ffmpeg termux-api
    termux-setup-storage

For playback/review, install the Termux:API Android app from the same source as your Termux app. You can also open WAV files manually and skip the review command.

## 2. Prepare folders

    mkdir -p ~/storage/shared/StemLab/input

Copy each MP3 and its matching SRT into that folder. Names must match exactly apart from the extension:

    input/
      recording-01.mp3
      recording-01.srt
      recording-02.mp3
      recording-02.srt

## 3. Get the script

If you already cloned the StemLab repository:

    cd ~/audio-source-separation
    git pull

Otherwise:

    git clone https://github.com/1alind/audio-source-separation.git
    cd audio-source-separation

## 4. Create WAV clips

    node termux/stemlab.js

Default folders:

- Input: ~/storage/shared/StemLab/input
- Output: ~/storage/shared/StemLab/output

Each subtitle cue becomes its own WAV:

    output/
      recording-01/
        00001.wav
        00002.wav
        segments.json
      recording-02/
        00001.wav
        00002.wav
        segments.json
      metadata.csv

Audio format: 24,000 Hz, mono, signed 16-bit PCM WAV.

## 5. Listen and verify clips

    node termux/stemlab.js --review

The player starts each pending clip. Listen, then enter:

- y to verify the clip
- n to leave it pending
- r to replay it
- q to stop reviewing

Only verified clips are included in metadata.csv. Review state is saved in segments.json, so you can stop and continue later.

## Options

Different input/output folders:

    node termux/stemlab.js --input ~/storage/shared/MyAudio --output ~/storage/shared/MyDataset

Speaker ID:

    node termux/stemlab.js --speaker speaker_02

Regenerate all WAV files and reset verification:

    node termux/stemlab.js --force

Help:

    node termux/stemlab.js --help

Existing WAV files are reused by default. If SRT text or timestamps change, the affected clip returns to pending. The script scans the input folder's top level, not nested folders.

## Notes

- Keep MP3 and SRT base filenames identical.
- Keep the output folder because it contains WAV clips and review state.
- This Termux version currently handles local processing and verification. Hugging Face upload will be added separately.
