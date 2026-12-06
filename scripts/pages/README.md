# Hosted pages

The app test page and the plan are Artifact pages kept current by hand with every change. These scripts do the error-prone parts.

- `sync-test-page.mjs MIRROR_DIR`: copies what changed in `app/` into the test page's folder, rebuilds its `page.html`, and prints the changed paths as JSON. Publish `page.html`
  with `root` set to the folder and those paths as `files` and `overwrite_unread`. Files over 15 MB (the AI runtime's wasm) go as parts the app joins. `--all` prints every file of the folder, to check against the page's published files for one the page never got.
  `--model da2-small=FILE` puts Depth Anything V2 Small (the .onnx file, not kept in the repository) in the folder as parts: the page cannot download it from Hugging Face,
  so the app reads that copy when the model is not downloaded, and pictures get their depth. A publish takes at most 64 MB: send the parts over two publishes.
- `site-sync.mjs BEFORE.html AFTER.html [site/index.html]`: carries the edits between two versions of the website artifact into the repo's site
  (the page embeds images and shows the version number; the site keeps `gallery/` files and `{{version}}`). Changed blocks it cannot place
  are printed and nothing is written.
- `check-site-edit.mjs PAGE.html`: checks that the website page's edit copy (what its "Edit text" button works from) is valid. Run it before publishing the website artifact: a raw line break in that copy hides the button.
- `plan-sync.mjs PLAN.html`: after editing the plan's visible text, rebuilds the JSON copy of it (`edit-src`) the page edits itself from. Then publish the file.

Both are safe to run again: they change nothing when nothing differs.
