# MediaPipe face models

MediaPipe Face Detection and Face Mesh by Google (Apache License 2.0, `LICENSE`), as ONNX files with their weights beside them (`.data`), from
[Heliosoph/mediapipe-face-onnx](https://huggingface.co/Heliosoph/mediapipe-face-onnx) at revision `40558a441d87663a533137cefb838e853ef491da`, folder `float/`.
Used by `app/js/core/facemesh.js` (blemish removal leaves the eyes, brows, lips and nostrils alone).

| File | Size | SHA-256 |
| --- | --- | --- |
| `face_detector.onnx` | 78195 | `7455604fc33f56a5f90b9489ef0fc30d8d8921c23b03ac1c74b95c9a2eb47108` |
| `face_detector.data` | 517152 | `990a8bec20de1515437cafdae3f5debbc6961ae3e2e6e9f78522853c036d618c` |
| `face_landmark_detector.onnx` | 58241 | `69b833665081c5b9f4aa55f25f7efb71e53f1b61cf184e728aad633ae17140df` |
| `face_landmark_detector.data` | 2396848 | `436cf54f67b5cb70bb60c413fae38ad3d58c8c325a23e20fe5ea3fda8b1d2425` |

The detector takes a 256 x 256 picture (RGB, 0..1) and gives 896 boxes, each with six points (eyes, nose, mouth, ears); the landmark model takes a 192 x 192 square
around a face and gives its 468 points (in 0..1 of the square).
