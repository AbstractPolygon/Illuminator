# Retouch

The **Retouch** section (below Crop) removes blemishes and red-eye: dust on the sensor, a spot on a face, a scratch or a wire, red pupils. It has five tools, as icons: select and move, spot removal, the healing brush, content-aware fill and red-eye. It can also visualize spots (to find dust) and copy the settings of one spot to another. The select tool picks a spot or stroke and drags it or its dashed source. The brush mask and the adjustment brushes (soften skin, whiten teeth and others) are in Local Adjustments: see [Local Adjustments](Local-Adjustments). Its last part is [[Local Adjustments]].

## Spot removal

1. Open the **Retouch** section and press the **Spot removal** icon (two circles).
2. Click the blemish. A solid circle marks it and a dashed circle marks the **source**, the place the patch is copied from. They start side by side.
3. Drag the dashed circle to a clean area that looks like what should be under the blemish. Drag the solid circle to move the blemish (its source moves with it).

Press **Escape** or the icon again to leave the tool. *Show spots* hides the circles; the spots keep working.

## Healing brush

Press the **Healing brush** icon (a brush) and paint over a blemish or a line, such as a scratch, a hair or a wire. When you let go, a dashed copy of the stroke appears beside it: that is where the patch is taken from. Drag the dashed copy to a clean area (or drag the stroke to move both). The stroke heals along its whole length, matching the color as it goes. Its **Size**, **Feather** and **Opacity** are in the spot's controls. A stroke is anchored to the scene like a spot.

## Red-eye

Press the **Red-eye** icon (an eye) and click a red pupil. Red pixels inside the circle become neutral and darker; the rest of the circle is left alone. **Size** sets the circle (make it just bigger than the pupil), **Feather** softens its edge and **Opacity** sets how strong the correction is.

## Each spot, stroke or eye has


- **Mode:** *Heal* matches the color around the blemish, so a patch from a lighter or darker place blends in. *Clone* copies the source as it is. *Red-eye* corrects red pupils.
- **Size:** the radius of the spot.
- **Feather:** how much of the edge fades out.
- **Opacity:** how much of the copy shows.
- **Depth** and **Source depth:** how far the blemish and the source are, read from the depth map when the spot is placed.

Spots belong to the scene, not only to the picture. When the viewpoint moves, or the focus changes, a spot follows the scene at its depth, so it stays on the blemish. Where the depth map is wrong (thin wires, glass), a spot can slip: drag **Depth** or **Source depth** until it stays put. Double-click a slider to reset it.

**Tracking model.** On a Lytro photo, the depth map can be a little off from how the views really move, so a spot can slip a pixel or two at far viewpoints. With the tracking model downloaded (Settings > Models > *Tracking model*: BootsTAPIR, about 220 MB, Apache-2.0), each spot is measured where you put it or drop it: the photo is rendered from two far viewpoints, the model follows points around the blemish and around the source between them, and the spot's **Depth** and **Source depth** become the depths that explain that movement. A stroke is measured at each of its points. It takes a moment ("Measuring the spot with the tracking model…" shows in the panel), and runs on the graphics card where there is one. Light L16 photos and pictures with a depth are moved by their depth map, so the map's depth is already exact there and the model is not used.

A photo can have up to 32 spots, strokes and eyes in all. They are saved with the photo's edits (not in looks, since a spot belongs to one photo).

## Content-aware fill

Press the **Content-aware fill** icon and paint over an object or a blemish too big for a spot (a sign, a wire, a person far off). The app looks for the part of the picture whose surroundings look most like the surroundings of what you painted, and copies from there, blending the color as the healing brush does. It is a healing stroke with its source chosen for you: drag the dashed copy if it picked a poor place, or press **Find best source** on any spot or stroke to choose again. It works best on repeating or plain backgrounds (grass, sky, walls, water); it does not invent what is not in the picture.

## Visualize spots

**Visualize spots** shows the picture as fine detail only, black where it is smooth, so dust, hairs and blemishes show up as bright dots and are easy to find. **Sensitivity** sets how bright. Untick it to see the picture again.

## Copy and paste a spot's settings

Select a spot and press the **Copy** icon, then select another spot (a new one is selected as soon as you make it) and press the **Paste** icon. The second spot gets the first one's type (heal or clone), size, feather and opacity; its position, source and depth stay as they are. Paste on as many spots as you like. It works for strokes too. Red-eye spots stay red-eye: they take only the size, feather and opacity.

## The picture while you retouch

While a retouch tool is on, the picture is shown all in focus (no depth of field), so every blemish can be seen and fixed. Leave the tool (press its icon again, or Esc) and the depth of field comes back. What you save or export always keeps the depth of field you set.
