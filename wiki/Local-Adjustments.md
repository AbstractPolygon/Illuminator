# Local Adjustments

Masks that change part of the picture, in **Retouch → Local Adjustments**. A photo can have up to 16.

## Masks

<img src="images/mask-radial.png" width="20" height="20" alt="Radial mask"> **Radial:** an ellipse (*Center X/Y*, *Width*, *Height*), full effect inside, fading out over *Feather*.

<img src="images/mask-gradient.png" width="20" height="20" alt="Gradient mask"> **Gradient:** a graduated filter: full effect on one side of a line through *Center X/Y* at an *Angle*, fading to none over *Width*.

<img src="images/mask-depth.png" width="20" height="20" alt="Depth mask"> **Depth:** uses the light field's depth: full effect between a *Near* and a *Far* depth (negative is nearer than the camera's focus), fading over *Feather*. *Follow focus* moves the range with the focus, so it keeps the same distance from it, also when the focus is animated. Three ways to set the range besides the sliders: *Pick range from picture* (then click the picture: the range is centered on the depth you click, keeping its width; Esc cancels), *From focus* (the sharp range around the focus, see *Focus Spread*), and Shift-drag on the depth ruler under *Camera > Depth*, which sets *Near* and *Far* to the depths you drag across.

**Brush:** paint where the effect goes. Add one with the brush button (or pick a ready-made one from *Brushes…*), then press *Paint* and drag over the picture; *Erase* takes away what you painted, *Undo stroke* removes the last stroke and *Clear* all of them. *Size* and *Feather* are the brush's for the strokes you paint next. Esc stops painting. The paint sticks to the scene, like a retouch spot: it moves with what you painted on when the viewpoint or the focus changes (paint it at one viewpoint for the best result). *Stay within depth* keeps the effect to what is near the depth you started painting on (*Depth range* is how far), so it does not spill onto the background. A photo can have up to four brush masks.

The ready-made brushes are Soften skin, Reduce noise, Whiten teeth, Iris pop, Dodge, Burn, *Depth: move nearer*, *Depth: move farther*, *Depth: fix* and *Depth: smooth*: each is a brush mask with its effect already set, which you can change like any other mask. (Soften skin and Reduce noise use the *Noise reduction* effect, which smooths noise but keeps edges; the Depth brushes use the *Depth map* effects, below.)

**Subject:** the photo's subject (people, animals, things in front), found for you. Adding one runs *Select subject*: a model on this computer finds the subject, with its fine edges (hair, fur, thin things). The first time it downloads the model (ISNet, 176 MB; also under *Settings > Models*). *BiRefNet lite* (224 MB, under *Settings > Models > Subject model*) is an optional second model with cleaner edges and fewer gaps where the subject and its background look alike; it is slower and needs about 2 GB of memory. With both downloaded, *Use* there says which one finds the subject; if BiRefNet lite cannot run on a computer, ISNet does it instead. To pick something else, press *Click to add* and click it: the whole object you click is selected (the object model, as for *Find objects*); *Click to remove* leaves out what you click next (Alt-click does the opposite of the mode). *Undo click* and *Clear* take clicks back; *Select subject* goes back to the subject found for you. Esc stops clicking.
- *Shift edge* moves the edge out (right) or in (left); *Soften edge* blurs it.
- *Stay within depth* keeps the effect to what is near the subject's depth (*Depth range* is how far).
- *Replace background* covers everything but the subject and puts a color or a picture behind it (see *Replace*, below).

The subject sticks to the scene: it moves with the viewpoint by its depth, as painted masks do. A subject found once is kept for the photo, so opening it again does not search again. A photo can have up to four brush and subject masks together.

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

### Replace background

*Replace* puts a color, or a picture, where the mask covers: a new background behind the subject. Pick the *Color*, or choose a picture with *Choose picture…* and tick *Picture*; *Picture blur* softens it as if it were out of focus. The picture fills the frame (its middle, cut to the photo's shape) and is saved with the photo's edits (one picture a photo; *Remove picture* takes it away). It takes on the photo's colors and tone, so it fits in.

At a soft edge (hair, fur, a blurred outline) a pixel is part subject, part old background: *Replace* takes the old background's share out and puts the new one's in, so no halo of the old background is left around the subject. The quickest way: add a *Subject* mask and press *Replace background*. The other effects of the mask (*Exposure*, *Blur*...) change the new background too.

### Depth map

These change the depth instead of the colors, where the measured depth is wrong (glass, thin wires, hair against the background, a sky with no detail). They work with every kind of mask, and everything that reads the depth uses the changed one: the depth of field, the focus click, the depth ruler, *Show depth map*, the *Depth* masks, and the viewpoint (a processed photo's parallax). The depth is changed in this order:

- *Fill from around* rebuilds the depth under the mask from the depth around it (good for a hole or a wrong patch).
- *Smooth* evens out the depth under the mask.
- *Set to depth* takes the depth under the mask to the *Target depth* (negative is nearer than the camera's focus); *Pick depth from picture* sets the target from the depth you click.
- *Move nearer/farther* moves the depth under the mask nearer (left) or farther (right), as a lens blur tool's refine brush does: paint a part that should be sharp toward the focus, or push a part that stays sharp into the blur. A *Gradient* with it makes the ground fall off into the distance. At 100 the depth moves by about a third of the depth ruler.

The changes are saved with the photo's edits; the measurement kept with the photo is not changed. A light field's views still move by their real parallax.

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
