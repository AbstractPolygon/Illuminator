# Upscaling models

Copies of the optional super resolution models the app can download (Settings > Upscaling models). They are **not** part of the app's own download or installer: the app fetches a model when its checkbox is ticked, checks it against the SHA-256 below and keeps it on the computer.

| File | Size | SHA-256 |
| --- | --- | --- |
| `realesr-general-x4v3.onnx` | 4.9 MB | `f788518cc66e302bc9b6946016e989dd9374f1012d5b6c0c7e753904ef3f99e4` |
| `4xNomosUni_span_multijpg.onnx` | 1.7 MB | `49479befe6370d232fb47c8f03def666b692121862b8afcf93dddb64b125a747` |
| `2xNomosUni_span_multijpg.onnx` | 1.7 MB | `8fcfaa1c0a2ccb8d73b7b76bf9b0305dfb7db3cca9ebac56f514e72e3977595f` |
| `RealESRGAN_x4plus.onnx` | 67 MB | `c6a0cc3b0535ea566f30f20b8dd42f0462502b9e22cf45ea6e0b3ccf55d03d98` |
| `4xBHI_dat2_real.onnx` | 30 MB | `3f9dae5381eddc160cb39eb45ce853a1be86a036356b6fdbe2d427a2df9d41f0` |
| `RealESRGAN_x2plus.onnx` | 67 MB | `401eabff08c010c105f42535c40c360e58dbdbaa1aef4a5601c872ded61ef7bb` |
| `NAFNet-GoPro-width32.onnx` | 35 MB | `cb0e869b69237b55fb88157b52ff88af02923115e008b0f65c493e319332815c` |

The general and x4plus Real-ESRGAN files are ONNX exports (opset 17, input `input` float32 `[1, 3, H, W]` 0..1, output `output` `[1, 3, 4H, 4W]`) of the official [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) weights by Xintao Wang et al., released under the BSD 3-Clause License (`LICENSE-Real-ESRGAN.txt`). The exports are by [relax123666/clearpic-models](https://huggingface.co/relax123666/clearpic-models), pinned in `manifest.json`.

**SPAN x4** (`4xNomosUni_span_multijpg.onnx`) is converted here: there is no ONNX of it at its source, [Phips/4xNomosUni_span_multijpg](https://huggingface.co/Phips/4xNomosUni_span_multijpg) (safetensors weights by Philip Hofmann, CC BY 4.0, of a SPAN network by Wan et al., Apache-2.0; `LICENSE-4xNomosUni_span_multijpg.txt`). `scripts/convert-model.py` makes the ONNX file from the weights with PyTorch and spandrel (the versions are in `manifest.json`); the converted file matches the PyTorch model to about 5e-6. If the weights change at the source the workflow opens an issue, because converting again is done by hand.

**SPAN x2** (`2xNomosUni_span_multijpg.onnx`) is its 2× twin by the same author, converted the same way from [Phips/2xNomosUni_span_multijpg](https://huggingface.co/Phips/2xNomosUni_span_multijpg) (CC BY 4.0; `LICENSE-2xNomosUni_span_multijpg.txt`); it matches the PyTorch model to about 6e-6.

**Real-ESRGAN x2plus** (`RealESRGAN_x2plus.onnx`) enlarges 2× instead of 4×, so the 1.5× and 2× Photo sizes are not made at 4× and reduced. It is converted here the same way (`scripts/convert-model.py`) from the official weights, `RealESRGAN_x2plus.pth` in Real-ESRGAN's [v0.2.1 release](https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.1) (BSD 3-Clause, `LICENSE-Real-ESRGAN.txt`); the release's file is pinned by its SHA-256 in `manifest.json`.

**DAT2 x4** (`4xBHI_dat2_real.onnx`) brings back the most detail of the upscaling models, and is the slowest (on the processor it takes about four times as long as Real-ESRGAN x4plus). It is converted here with `scripts/convert-model.py` from [Phips/4xBHI_dat2_real](https://huggingface.co/Phips/4xBHI_dat2_real) (safetensors weights by Philip Hofmann, CC BY 4.0, of a DAT network by Zheng Chen et al., Apache-2.0; `LICENSE-4xBHI_dat2_real.txt`), trained on photos with realistic noise, blur and compression; it matches the PyTorch model to about 2e-5 at the app's tile sizes (128 and 256 pixels). Its weights are then stored at half precision like NAFNet's (`scripts/halve-weights.py`); the result differs from the full precision file by at most one 8-bit level (0.02 on average). On pictures made a quarter the size and enlarged again it came closest to the original of the upscaling models, with skin pores and single hairs where Real-ESRGAN x4plus smooths them.

**NAFNet deblur** (`NAFNet-GoPro-width32.onnx`) is a sharpening model, not an upscaler: the picture comes out at the size it went in (Settings > Sharpening models; Render Settings > Upscaling > Sharpening model). NAFNet is by Liangyu Chen et al. (MIT, `LICENSE-NAFNet.txt`); it is converted here with `scripts/convert-model.py` from the official GoPro width 32 weights, `NAFNet-GoPro-width32.pth` from the Google Drive link in [NAFNet's README](https://github.com/megvii-research/NAFNet#results-and-pre-trained-models) (pinned by its SHA-256 in `manifest.json`; the update check downloads it again and compares), and matches the PyTorch model to about 5e-5. Its weights are then stored at half precision (`scripts/halve-weights.py`: each weight is a 16-bit number turned back into a 32-bit one when the model loads, so it runs the same on every backend and the file is half the size); on a test picture the result differs from the full precision file by at most 0.03 of an 8-bit level. It accepts any picture size.

## Keeping them up to date

`manifest.json` is the source of truth. `node scripts/update-models.mjs --check` compares it with the source repository and the official Real-ESRGAN releases; `--update` downloads what changed, checks it and rewrites the files, `manifest.json` and `app/js/core/upscalemodels-data.js` together. The *Upscaling models* workflow (`.github/workflows/models.yml`) runs it when started by hand and opens a pull request when something changed, so new weights are reviewed before they ship. The app tries this repository first and the pinned source second, and accepts only a file with the expected SHA-256, so an older app keeps working after a model is replaced.
