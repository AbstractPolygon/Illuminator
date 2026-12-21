# Local Adjustments

Masks that change part of the picture. A photo can have up to 16.

## Masks

<img src="images/mask-radial.png" width="20" height="20" alt="Radial mask"> **Radial:** an ellipse (*Center X/Y*, *Width*, *Height*), full effect inside, fading out over *Feather*.

<img src="images/mask-gradient.png" width="20" height="20" alt="Gradient mask"> **Gradient:** a graduated filter: full effect on one side of a line through *Center X/Y* at an *Angle*, fading to none over *Width*.

<img src="images/mask-depth.png" width="20" height="20" alt="Depth mask"> **Depth:** uses the light field's depth: full effect between a *Near* and a *Far* depth (negative is nearer than the camera's focus), fading over *Feather*. *Follow focus* moves the range with the focus, so it keeps the same distance from it, also when the focus is animated. Three ways to set the range besides the sliders: *Pick range from picture* (then click the picture: the range is centered on the depth you click, keeping its width; Esc cancels), *From focus* (the sharp range around the focus, see *Focus Spread*), and Shift-drag on the depth ruler under *Camera > Depth*, which sets *Near* and *Far* to the depths you drag across.

**Brush:** paint where the effect goes. Add one with the brush button (or pick a ready-made one from *Brushes…*), then press *Paint* and drag over the picture; *Erase* takes away what you painted, *Undo stroke* removes the last stroke and *Clear* all of them. *Size* and *Feather* are the brush's for the strokes you paint next. Esc stops painting. The paint sticks to the scene, like a retouch spot: it moves with what you painted on when the viewpoint or the focus changes (paint it at one viewpoint for the best result). *Stay within depth* keeps the effect to what is near the depth you started painting on (*Depth range* is how far), so it does not spill onto the background. A photo can have up to four brush masks.

The ready-made brushes are Soften skin, Reduce noise, Whiten teeth, Iris pop, Dodge, Burn, *Depth: move nearer* and *Depth: move farther*: each is a brush mask with its effect already set, which you can change like any other mask. (Soften skin and Reduce noise use the *Noise reduction* effect, which smooths noise but keeps edges; the two Depth brushes use the *Depth* effect, below.)

Click a mask in the list to edit it.

<img src="images/edit.png" width="20" height="20" alt="Rename"> **Rename** the mask (or double-click its name).

<img src="images/delete.png" width="20" height="20" alt="Delete"> **Delete** the mask (you are asked first).

 A mask's name is also the name of its group in the keyframe editor.

- *Enabled* turns a mask off without losing it. A disabled mask shows only *Enabled* and *Delete mask*, and its keyframes are hidden in the keyframe editor.
- *Invert* swaps inside and outside.
- *Show mask* tints what the mask covers red while you adjust it.
- *Strength* scales the whole effect, from 0 to 100%.

## Effect

*Exposure*, *Contrast*, *Saturation*, *Temperature* and *Tint*, *Haze*, plus three effects that work on the area around each pixel:

- *Haze* fades what the mask covers toward a soft blue-gray, like fog or the air between you and a distant hill. Below zero it takes haze out and stretches the contrast. Put it on a *Depth* mask with a wide *Feather* and the far parts of the photo fall into fog while the subject stays clear; add *Temperature* for warm or cold haze, or *Saturation* and *Contrast* below zero for a gradual fade in color.

- *Blur* softens what the mask covers.
- *Pixelate* breaks it into square tiles.
- *Sketch* turns it into a colored-pencil drawing.
- *Noise reduction* smooths noise but keeps edges (a bilateral filter, up to 4 pixels wide).

*Depth* changes the blur instead of the colors: it moves the depth under the mask nearer (left) or farther (right), so the depth of field treats it as closer or farther away, as a lens blur tool's refine brush does. Use it where the measured depth is wrong (glass, thin wires, hair against the background): paint a part that should be sharp toward the focus, or push a part that stays sharp into the blur. It works with every kind of mask: a *Gradient* with *Depth* makes the ground fall off into the distance, a *Depth* mask moves a whole range of depths. At 100 the depth moves by about a third of the depth ruler. The focus click, the depth ruler, *Show depth map* and the *Depth* masks see the changed depth; the viewpoint still moves by the depth as measured, and the measurement kept with the photo is not changed.

## Filters

The *Filters* menu adds ready-made looks built from masks around the current focus. Once added, they are ordinary masks to adjust, named after the filter. The depth-based ones follow the focus.

| Filter | Look |
| --- | --- |
| Color pop | Only what is in focus keeps its color |
| Spotlight | Darker away from the focus point |
| Depth haze | Farther away is paler and softer, like air |
| Dreamy | What is not in focus glows a little |
| Film noir | Hard black and white, the subject lit a little brighter |
| Melancholy | Everything but the subject turns muted and blue |
| Carnival | The background turns bright and festive |
| Pinhole | A deep vignette that shifts with the viewpoint |
| Golden hour | Warm, glowing light on the far background |
| Blur+ | What is out of focus turns softer still |
| Mosaic | What is out of focus breaks into tiles |
| Crayon | What is out of focus turns into a colored-pencil drawing |

Every setting of a mask, filters included, can be animated: the <img src="images/key-prev.png" width="8" height="14" alt="previous keyframe"> ◆ <img src="images/key-next.png" width="8" height="14" alt="next keyframe"> at the right of each of the selected mask's settings adds or removes its keyframes and moves between them. See [[Animation]].
