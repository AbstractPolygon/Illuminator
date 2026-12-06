# Retouch

The **Retouch** section (above Crop) removes blemishes and red-eye: dust on the sensor, a spot on a face, a scratch or a wire, red pupils. It has five tools, as icons, and a **Blemish removal** button that heals every small spot at once: select and move, spot removal, the healing brush, content-aware fill and red-eye. It can also visualize spots (to find dust) and copy and paste spots between photos. The select tool picks a spot or stroke and drags it or its dashed source. The brush mask and the adjustment brushes (soften skin, whiten teeth and others) are in Local Adjustments: see [Local Adjustments](Local-Adjustments).

## Spot removal

1. Open the **Retouch** section and press the **Spot removal** icon (two circles).
2. Click the blemish. A solid circle marks it and a dashed circle marks the **source**, the place the patch is copied from. They start side by side.
3. Drag the dashed circle to a clean area that looks like what should be under the blemish. Drag the solid circle to move the blemish (its source moves with it).

Press **Escape** or the icon again to leave the tool. *Show spots* hides the circles; the spots keep working.

## Blemish removal

**Blemish removal** (under Retouch) finds the small spots on skin at once: pimples, whiteheads, moles you want gone, red marks, dust. Press **Remove blemishes** and each small spot that is darker, redder or lighter than the skin around it gets a heal spot, its source taken from clean skin close by.

It looks only at skin, and only at spots on even skin. With **Use face model** ticked (the default), a face model (MediaPipe Face Mesh, which comes with the app) finds each face and its features, and then:
- only the faces' skin is searched: hair, clothes, hands and the background around a portrait are left out. A close-up with no whole face in it (a cheek, a forehead, a back) is searched everywhere;
- with **Neck and shoulders** ticked, the skin of the neck and shoulders below each face is searched too. A hand held up to the face or neck counts as skin there, so check the spots on it;
- the eyes, eyebrows, lips and nostrils, and the skin right next to them, are left alone;
- what counts as skin is learned from the face, so skin under colored light (a face lit blue or purple) is searched too.

While Blemish removal is open, the faces it found are outlined on the picture: each face, its eyes, brows, lips and nostrils, and (with Neck and shoulders) the area searched below it, dashed. After **Remove blemishes**, the message says how many faces were found, or that none was and the whole picture was searched. Untick Use face model to search the whole picture of a portrait too.

Faces smaller than about a tenth of the picture are not found by the face model; for those, and in pictures without a face, colors and shapes alone decide. Either way it leaves alone:
- eyes, lips, eyebrows, hair, stubble and beards, clothes and the background;
- the corners of the eyes and mouth, creases and wrinkles, single hairs on the skin;
- shine on oily skin, highlights (the tip of the nose, a cheekbone) and the catchlights in eyes;
- the two nostrils, when it sees both side by side.

A spot right next to an eye, the lips or a hairline is also left alone, since the skin around it is not even. Remove it with the Spot removal tool.

- **Sensitivity:** how faint a spot can be and still be removed. Raise it to find more, lower it if things you want to keep are removed. Above the middle it finds fainter spots only gradually, so the eyes and mouth stay out.
- **Largest blemish:** the largest spot counted as a blemish, as a share of the picture. Raise it for a close-up face, lower it for a picture with small faces.

Each blemish it finds is an ordinary spot in the list: select one to move it or its source, or delete it (×) to keep that blemish. Press the button again after changing the sliders to find more; the spots already there are kept and not found twice. It looks at the part of the picture that is shown, so zoom out to clean the whole picture. A photo can have up to 32 spots in all, so when there are more blemishes the clearest are removed first. On a picture of a few million pixels it takes about a second (the first time a little longer, while the face model loads).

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

A photo can have up to 32 spots, strokes and eyes in all. They are saved with the photo's edits (not in looks, since a spot belongs to one photo).

## Content-aware fill

Press the **Content-aware fill** icon and paint over an object or a blemish too big for a spot (a sign, a wire, a person far off). The app looks for the part of the picture whose surroundings look most like the surroundings of what you painted, and copies from there, blending the color as the healing brush does. It is a healing stroke with its source chosen for you: drag the dashed copy if it picked a poor place, or press **Find best source** on any spot or stroke to choose again. It works best on repeating or plain backgrounds (grass, sky, walls, water); it does not invent what is not in the picture.

## Visualize spots

**Visualize spots** shows the picture as fine detail only, black where it is smooth, so dust, hairs and blemishes show up as bright dots and are easy to find. **Sensitivity** sets how bright. Untick it to see the picture again.

## Copy and paste spots

The **Copy** icon keeps the spots of the photo; the **Paste** icon adds them to the photo that is open. Dust on the sensor is in the same place in every photo from one camera, so one set of spots can clean a whole series. The spots keep their positions and depths; check them (the select tool helps) and move any that land on something else. The copy is kept for the next start too.

## The picture while you retouch

While a retouch tool is on, the picture is shown all in focus (no depth of field), so every blemish can be seen and fixed. Leave the tool (press its icon again, or Esc) and the depth of field comes back. What you save or export always keeps the depth of field you set.
