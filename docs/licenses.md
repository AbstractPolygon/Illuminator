# Licenses of what the app ships and downloads

A survey for selling the app (checked 2026-11-28; every model checked again 2026-12-16). It is not legal advice. The About box credits each part (name, source, license); the license texts ship next to
each part, as listed here.

## Models

The code and weights of every model are under a permissive license. Several were trained on datasets whose terms say research only or non-commercial (SA-1B,
DIV2K, Virtual KITTI 2, Places, DIS5K). Those terms bind whoever uses the dataset, and the model authors chose permissive licenses for the weights, so the models can be
used commercially; the leftover risk is low and the same for every app that ships them.

| Model | License | With the app (the models are downloaded from their source when first used) |
|---|---|---|
| Depth Anything V2 Small (onnx-community) | Apache 2.0 (only Small; Base, Large and Giant are CC BY-NC 4.0: never use those) | credit |
| MiDaS v2.1 Small (Intel ISL's ONNX file, Heliosoph mirror) | MIT | credit |
| BootsTAPIR (Google DeepMind's online checkpoint; an ONNX export pinned by revision and SHA-256) | Apache 2.0 | credit |
| MobileSAM (Acly's ONNX) | Apache 2.0 (the GitHub repository) and MIT (the weights' card); its decoder is Segment Anything's, Apache 2.0 | credit |
| ISNet general-use (DIS, Xuebin Qin et al.; img.ly's ONNX file, pinned by revision and SHA-256) | Apache 2.0 (the DIS repository, weights included); img.ly's card says MIT. Trained on DIS5K, whose terms are research only (see above). Avoid onnx-community/ISNet-ONNX: its card says AGPL. | credit |
| BiRefNet lite (Peng Zheng et al.; onnx-community's ONNX file, pinned by revision and SHA-256; optional download) | MIT (the BiRefNet repository, the weights' card and the ONNX file's card). The app rewrites some of its steps on the user's computer (`app/js/core/onnxrewrite.js`). Trained on DIS5K, whose terms are research only (see above). | credit |
| MI-GAN, Places2 pipeline (only that file: the FFHQ models carry FFHQ's non-commercial terms) | MIT, © 2024 Picsart AI Research | credit |
| LaMa (big-lama, ONNX port; optional download) | Apache 2.0, © 2021 Samsung AI Center | credit |
| Real-ESRGAN general, x4plus, x2plus | BSD 3-Clause, © 2021 Xintao Wang (do not use the authors' names to endorse the app) | `models/LICENSE-Real-ESRGAN.txt` |
| SPAN x4 and x2 (NomosUni, Philip Hofmann) | CC BY 4.0 (the weights), Apache 2.0 (the SPAN network). The About credit (name, license, links) is the attribution CC BY asks; a format conversion is not a change under CC BY 4.0 (§2(a)(4)). The NomosUni training set's sources are not documented. | `models/LICENSE-*NomosUni*.txt` |
| NAFNet GoPro width32 | MIT, © 2022 megvii-model, with BasicSR's Apache 2.0 | `models/LICENSE-NAFNet.txt` |

Checked again 2026-12-16: each model's Hugging Face page still gives the license above, and the app downloads every model at a fixed revision (the one checked),
so a later change to a page cannot change the terms of the files the app uses. The Real-ESRGAN files come from relax123666/clearpic-models, a conversion of the
official weights (BSD 3-Clause, the same license). The MI-GAN file is the one MI-GAN's README links as its "MI-GAN-512-Places2 Pipeline", and MI-GAN's
LICENSE-WEIGHTS is MIT. Depth Anything V2's README still says only Small is Apache 2.0.

The NAFNet file is converted from the authors' official weights (the Google Drive link in NAFNet's README; checked Nov 29 to be byte for byte the file a Hugging Face
mirror had, so the hosted ONNX file did not change).

## Libraries and other content

| Part | License | Ships with the app |
|---|---|---|
| ONNX Runtime Web 1.31.1 | MIT, © Microsoft, with third-party code (protobuf, abseil, XNNPACK, RE2, Eigen under MPL 2.0: its source is at gitlab.com/libeigen/eigen, unmodified) | `app/vendor/ort/LICENSE`, `ThirdPartyNotices.txt` (from the 1.31.1 release) |
| mp4-muxer and webm-muxer (Vanilagy) | MIT | `app/vendor/mp4-muxer/LICENSE`, `app/vendor/webm-muxer/LICENSE` |
| AMD FSR 1 (the app's version of it) | MIT, © 2021 AMD | notice in `core/fsr.js`, `gpu/upscale.js` |
| Film looks (296 LUTs from G'MIC) | 269 by Pat David et al.: CC BY-SA 4.0 (the resampled LUTs are shared under it too; no added terms or locks on that data). 15 Fujifilm X-Trans III by Stuart Sowerby and 12 print films by Juan Melara: no license given | `app/luts/LICENSE-film-luts.txt` |
| Light L16 looks (two of Light's Lightroom presets as slider values) | slider values are hardly copyrightable; named "L16 Essential (after Light's preset)" and "L16 Pop (after Light's preset)", so they do not suggest Light made or endorses them | — |

**Open:** the 27 Sowerby and Melara LUTs have no license: ask their authors, or take them out.

The repository's `LICENSE.md` (PolyForm Shield) has a Third-party parts section: it says that `app/vendor/`, `app/luts/`, `models/`, the downloaded models and code under another copyright notice keep
their licenses (LGPL, CDDL and CC BY-SA do not allow adding restrictions to those parts).
