# Firebird — AR (mapping a human)

AR here isn't a separate system — it's **projection mapping where the surface is a
live person.** Body tracking drives a mapped surface's four corners, so whatever
you project (webcam, scene, Kinect) follows the performer as they move: a
projected costume, tracers pinned to the body, energy from the torso, etc.

Tracking uses **MediaPipe Pose** (Google Tasks Vision — current, maintained).

## Use it
1. Open the **projection map** editor, add a surface, set its **source** (e.g.
   Webcam or Scene), and tick **TRACK (AR)**. Save.
2. On the operator console, click **AR TRACK ME**. It opens the webcam, runs pose
   tracking, and drives every Track(AR) surface to your body live.
3. Move — the mapped content follows you. `armap.js` turns the pose (shoulders +
   hips, or a full-body bbox) into the quad; it's smoothed to kill jitter.

`src/armap.js` (the landmarks→quad math) is unit-tested (6 tests). The live
tracking + projection needs the real webcam/projector to verify.

## MediaPipe assets (important for shows)
AR works offline. `npm install` copies MediaPipe (`@mediapipe/tasks-vision`) and the
`pose_landmarker_lite` model into `src/vendor/mediapipe/`
(`scripts/vendor-mediapipe.js`), and both AR pages load only from there. Nothing is
fetched from the internet, so a dropped connection cannot stop AR mid-show.

- `window.FIREBIRD_MP_BASE`: override the bundle + wasm folder.
- `window.FIREBIRD_MP_MODEL`: override the pose `.task` model.

Firebird runs fine without AR. If the files are missing (run `npm install` again),
it shows "AR unavailable".

## Tuning (`window.FirebirdAR.config`)
- `mode`: `"torso"` (shoulders+hips) or `"bbox"` (whole body).
- `margin`: how far the quad expands past the body (default 0.15).
- `smooth`: 0..1 easing (higher = snappier, lower = smoother; default 0.35).

## Next tier
Body **segmentation mask** (project only *on* the person — true digital costume),
hands/face tracking as effect emitters, multi-person surfaces.
