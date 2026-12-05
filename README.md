# Firebird Show Control — Auto-Flow

Local-first live show control: **Ableton is the clock**, Firebird owns scenes,
master blackout, the Blaize visual engine, a projector output, and a token-gated
phone remote. Everything that runs the show runs on the **local** machine — the
show keeps going if the internet or `lights.auto-flow.co` is down.

> **Read [SAFETY.md](SAFETY.md) before connecting any hardware, and
> [REVIEW.md](REVIEW.md) for the full engineering review + roadmap.** This is a
> hardened prototype: software safety is in place, but a live show still needs a
> hardware grand-master and (for lasers) a physical interlock. See REVIEW.md.

## Run

1. Double-click `Start Firebird.bat` (installs the Electron runtime first time).
2. On launch, the operator window and the console print a **control token** and a
   LAN URL like `http://192.168.1.20:42080/?t=<token>`.
3. Open that URL on a phone/tablet **on the same Wi-Fi**. The token in the URL is
   required — the server rejects requests without it.

Command line (from this folder — not `C:\Windows\System32`):

```bash
npm.cmd install
npm.cmd start
```

Verify the safety logic any time:

```bash
npm test        # unit tests: safety model, oil lights, screens, phone light and more
npm run check   # syntax-check every source file
```

## Pick your path

Every launch starts with **Which path tonight?** Pick a workspace and it fills the
console with big controls for that job. **BLAIZE** is the default, so Enter goes
straight in. Switch any time with **PATH** at the top. Arrow keys move, Enter picks,
1 to 5 pick directly, and Escape keeps the current path.

| Path | What you get |
| --- | --- |
| BLAIZE | 32 big preset pads, the Blaize colour bank, big speed/size/brightness/strobe/shading faders |
| LASER | Arm state, output, a live "can it arm?" checklist and an intensity fader (works only while armed) |
| OIL LIGHTS | A digital liquid light show: 5 looks, flow, blob size, colour shift, glow, music, opacity |
| PROJECTION MAPPING | Projector screen and test patterns, the mapping editor, and the clip deck |
| FULL CONSOLE | Every tool with the usual tabs |

The transport, master **BLACKOUT** (SPACE) and the scene buttons are on every path.
The last path you used gets focus next time.

**Blaize and Oil are separate engines.** Blaize is its own program (the Processing
sketch) that Firebird remote-controls; it draws in the Blaize window, which you put
on the projector. Oil lights draw in Firebird's own projector window. If both are on
the same projector, close one or put it on another screen.

## Digital oil lights

The 1960s liquid light show (dyed oil and water in a glass dish on an overhead
projector), rendered on the GPU: blobs with the dark edge where oil meets water,
dye density inside each blob, and the round dish. Looks: **Classic** (magenta,
amber, blue), **Lava**, **Ocean**, **Psychedelic** (slowly cycling dyes) and
**Colour wheel** (a turning glass wheel in front of the lens).

- The beat gently "presses the dish" and bass makes the blobs breathe. It never
  flashes, so it is safe for photosensitive audiences. Blackout blanks it.
- It plays on a reserved clip deck layer, **Oil lights**, added on top the first
  time you use it (no other layer moves). Each look is a clip in that row, so the
  CLIPS grid, mapped surfaces, MIDI pads and the phone remote can fire it too.
- Changing looks dissolves over 2.5 s, like a real liquid show.

## Safety at a glance

- **Master blackout latches and overrides everything** — scenes, timelines,
  effects, remote commands. Only the local operator can release it. Spacebar =
  engage-only panic. (SAFETY.md §1)
- **Laser is disabled in software and can never be armed by software alone** — it
  also requires a live hardware interlock and the local operator. (SAFETY.md §2)
- **No unauthenticated control**: per-session token + DNS-rebind protection; OSC
  on loopback by default. **Never port-forward** to the internet. (SAFETY.md §4)

## Configuration

Defaults are safe and need no config. To override, drop a `firebird.config.json`
next to `package.json` (see `firebird.config.example.json`) or set
`FIREBIRD_<KEY>` environment variables. Keys: `CONTROL_PORT`, `OSC_BIND`,
`OSC_PORT`, `OSC_FEEDBACK_HOST`, `OSC_FEEDBACK_PORT`, `CLOCK_SOURCE`,
`BLAIZE_HOST`, `BLAIZE_PORT`, `LASER_ENABLED`, `ALLOW_OSC_BLACKOUT_RELEASE`,
`ALLOW_REMOTE_BLACKOUT_RELEASE`. See `src/config.js` for the full list + comments.

## Show files

**SAVE** / **LOAD** in the Song Timeline panel write/read a show as JSON (default
`shows/`): song, tempo, the cue list, and the fixture patch. The timeline is
data-driven, so loading a show redraws it. Loading a show is a setup action — it
**never** changes safety state (blackout, laser, master stay as they are).

## Blaize visual engine

The original `Blaize_V3_PWFB` source is bundled under `vendor/Blaize_V3_PWFB`. Run
`Blaize_V3_PWFB.pde` in Processing (Network + oscP5 libraries). Firebird connects
over TCP to `127.0.0.1:17017` and reconnects automatically, re-asserting the full
safe state (including blackout) after any reconnect. Protocol reference:
`vendor/Blaize_V3_PWFB/tcp_notes.txt`. Scene→preset: Intro 0, Heavy 10,
Breakdown 20, Ambient 26.

The BLAIZE path has a pad for every preset (00 to 31) and the colour bank (`C32`:
red, yellow, green, cyan, blue, magenta, white, random). Firebird sends no colour
until you pick one, so Blaize keeps its own until then. Blackout still forces
Blaize brightness to 0 whatever colour is picked.

## Clip deck (built-in visuals)

The **CLIPS** tab is a Resolume-style grid: layers (rows) x columns of clips,
composited on the GPU (WebGL2) in the projector window. Click a clip to play and
edit it; the column buttons (or keys **Q–I**) fire a whole column; each layer has
opacity, blend mode (normal/add/screen/multiply/overlay/difference/lighten/darken),
bypass and stop. A live preview runs the same compositor as the projector.

- **Sources:** 10 built-in audio-reactive generators (plasma, tunnel, kaleidoscope,
  rings, nebula, starfield, spectrum, neon grid, voronoi, aurora), solid colour,
  image, video (local files), webcam. Per-clip speed, scale, hue, intensity and
  audio-reactivity.
- **Audio + clock:** the Sound tab's analysis (level, bass/mid/high, onsets, 16-band
  spectrum) feeds every generator; beats lock to Ableton / BPM.
- **Crossfades:** every layer has a FADE time. Triggering a clip, or stopping the
  layer, dissolves from the old clip instead of cutting (smoothstep ease).
- **Layer FX:** up to 4 effects per layer, in order: Color, Transform, Mirror /
  kaleidoscope, Mosaic, RGB split, Blur, Trails (feedback) and Invert. Any effect's
  first parameter can be modulated by level / bass / mid / high / beat, or an
  Ableton-locked LFO / ramp / noise.
- **GLSL clips (TouchDesigner-style):** set a clip's source to `glsl` and live-code
  `vec3 fx(vec2 uv, vec2 p, float t)`. You get uTime, uBeat, uBass/uMid/uHigh/uLevel/
  uOnset, uBands[16] and helpers (`pal`, `fbm`, `vnoise`, `band`, `beatPulse`,
  `hueRot`). Compile errors show under the editor. Only the local operator can edit code.
- **Mapping:** set a projection-map surface's source to **Clip deck** to corner-pin
  the composite onto a real surface.
- **Control:** OSC `/firebird/clip`, `/column`, `/layer/N/opacity` (see the Ableton
  doc). OSC and the phone remote can trigger and fade clips but never edit them.
- **Safety:** the deck sits under the blackout latch (blackout renders black and
  pauses all media); nothing plays at launch; media must be local `file:` paths.

The deck is saved per venue in `firebird.deck.json` (git-ignored).

## Audience lights (DMX) + guitar rig

FIXTURES tab -> **DMX OUTPUT**: **ENTTEC USB Pro** (auto-detects the COM port; install the
FTDI VCP driver if Windows doesn't see it) or any **Art-Net** node. The choice is saved in
`firebird.dmx.json`. Then patch each light:

1. **Profile** (dimmer, RGB, RGBW, dimmer+RGB, ... or a custom channel map) and **DMX
   address**. Typing an address patches the fixture. Fixtures start unpatched, so nothing
   is written to DMX until you do this. **IDENTIFY** lights one white for 1.5 s.
2. **Reacts to**: steady, sound level, bass, mids, highs, beat pulse, or **flash on beat**;
   **depth** sets how far it moves from its level (level is the ceiling).
3. Sound comes from the SOUND tab (guitar into your audio interface), the beat from Ableton
   or the BPM.

Safety: master blackout zeroes every channel immediately (including fixed channels and
IDENTIFY); flash-to-beat is hard-limited to 3 flashes per second at any BPM (above 180 BPM
it flashes every 2nd/3rd beat) and has its own off switch; remote/OSC can change a
fixture's look but never its patch; on quit a final all-zero frame is sent. When the DMX
output is on, the laser's DMX channels are merged into the same frame (still gated by arm,
interlock and blackout).

**Push 2:** in the MIDI tab tick *Push 2 pad grid -> clips* (bottom row = bottom layer,
each pad = one clip column), and LEARN knobs/pads for lights reactivity depth, level,
flash on/off, react-to-beat/sound/bass, fire column 1-8 and stop all clips.

## Playing live (Perform view, footswitch, launch timing)

Built for playing in a band: hands busy, screen six feet away, no Ableton required.

**Perform view** (**PERFORM** button, or press `P`) is the stage screen. The live
scene is huge, the scene pads are big, and the beat, BPM, MIDI, clock and projector
status sit on one line. `Esc` or **EXIT** goes back to the console.

| Key | Does |
| --- | --- |
| `1` `2` `3` `4` | Launch scene Intro / Heavy / Breakdown / Ambient |
| `←` `→` | Previous / next scene (same as a footswitch) |
| `T` | Tap tempo |
| `D` | **The one**: make this beat beat 1 |
| `Q` | Cycle launch timing: now / on beat / on bar |
| `Space` or `5` | Blackout (engage only) |

**Launch timing.** Set it to *on beat* or *on bar* and a scene you press is queued
and lands on the next beat or bar line, like launch quantize in Ableton. The queued
scene shows as a dashed pad with a countdown. Pressing the live scene cancels it.
Your choice is remembered between sessions. It never delays blackout, and it never
delays scenes that come from Ableton, which are already timed by the song.

**Keep the grid on the band.** The beat counter runs on its own, with or without a
transport. **TAP** sets the tempo (it uses the middle tap interval, so one late tap
does not drag it) and lines the grid up with your last tap. **THE ONE** says "this
is beat 1", so bar launches land with the band.

**Footswitch.** In the MIDI tab, **LEARN** these targets from any pedal: *Scene next*,
*Scene previous*, *Tap tempo*, *The one*, *Launch timing*, *Perform view*. Notes,
CCs and Program Change all work. A CC pedal that sends 127 on press and 0 on release
counts as one press, not two. Set a latching pedal to momentary. Rapid taps step
relative to the queued scene, so two taps go two scenes ahead.

**Blackout in Perform view.** One press (or `Space`) engages it instantly. Bringing
the show back takes two presses within 2.5 seconds, so a stray foot or hand can't.
`Space` always means blackout here, even when a pad has focus. MIDI can only engage
blackout, never release it.

## Phone light (your phone as a light that hears the music)

The **PHONE** card in the console has a QR code. Scan it with a phone on the same
Wi-Fi and tap **START LIGHT**: the whole screen becomes a light that shows the
scene's colour, dims with the master, goes **black on a blackout**, and pulses on
the beat. Use the card's **REMOTE** button for the scene-control page instead.

Where the beat comes from (the **BEAT FROM** buttons on the phone):

- **THE SHOW** follows the same beat clock as everything else. Wi-Fi jitter is
  smoothed out, and a tap or THE ONE on the console re-aligns the phone too.
- **MY MIC** makes the phone listen. It hears the tempo and each kick drum
  ([realtime-bpm-analyzer](https://github.com/dlepaux/realtime-bpm-analyzer), Apache-2.0),
  then locks a beat grid to those kicks. Before it finds a steady beat it flashes
  on each kick; if the music stops it goes back to a steady light. It works with no
  link to the show's clock at all.

**Pulse** is **STEADY** (no pulsing, and the default if your phone asks for reduced
motion), **SOFT**, or **FULL**. It never flashes more than 3 times a second at any
tempo: above 180 BPM it flashes every 2nd beat.

**The mic needs the secure link.** Phones only allow the microphone on an HTTPS page,
so the card's link is HTTPS (port 42443, self-signed). The first time, the phone says
the connection is not private. That is expected inside your own Wi-Fi: tap
*Advanced*, then continue. The certificate is kept, and reused at other venues unless
a new network address needs adding. HTTPS also keeps the phone screen awake. If
HTTPS is off (`CONTROL_TLS: false`) the light still follows the show, but MY MIC and
screen-awake are unavailable, and the card says so.

Limits: tempo is read in the 90 to 180 BPM range, so a slow song reads at double time
(70 BPM pulses at 140). The kick has to be audible to the phone; a quiet room or a
phone in a pocket will not work. Mic latency differs by phone and is not calibrated.

## Projector output + connection

**The projector fills itself.** When Firebird starts with a second screen, or one
is plugged in, it opens its output fullscreen on that screen and keeps the keyboard
on the console. It stays out of the way when Blaize is running (Blaize owns the
projector then), and after you close it, it stays closed until a screen is plugged
in again. If the projector is plugged in but Windows is mirroring, a banner on every
path says so and has a SWITCH TO EXTEND button.

**OPEN PROJECTOR** (PROJECTOR tab) puts the full-frame look, clip deck and mapped
surfaces on the physical projector. Pick which screen is the projector in the
**PROJECTOR SCREEN** list; the choice is saved in `firebird.projector.json`
(in the repo folder when run from source, in `%APPDATA%\Firebird Show Control` in
the downloaded build).

- **Auto** uses the first screen that is not your main screen, so a plugged-in
  projector is picked up with no setup. Choose a specific screen to pin it.
- **FULLSCREEN** toggles fullscreen vs a windowed output (handy for testing on one
  screen). On a real projector screen it defaults to fullscreen.
- **Hotplug-safe:** if you open the projector before plugging it in, or the HDMI
  drops and reconnects mid-show, Firebird re-fits the output to the right screen
  automatically. If your chosen screen disappears it parks on the nearest screen
  (the status line says so) instead of stranding a mis-sized window.
- **TEST patterns** throw an alignment grid (crosshair, convergence circles, edge
  border and live pixel resolution), a FOCUS grid, or COLOR BARS onto the
  projector so you can focus, align and colour-check it before mapping. Blackout
  blanks the test pattern like any other output.
- **Screens are named** by the monitor's own name (for example
  `Display 2 · EPSON PJ · 1920×1080`), so you can tell the projector from a monitor.

### Projector plugged in but not showing up

Windows only gives a projector its own screen in **Extend** mode. In **Duplicate**
(often the default when a projector is plugged in) it just copies your main screen,
and Firebird sees one screen. When Firebird sees only one screen, it asks Windows
directly (`src/winscreens.js`, the same display API the Win+P panel uses) and the
FIXTURES tab says which case you are in:

| What the console says | What it means | Fix |
| --- | --- | --- |
| PROJECTOR IS MIRRORING | Windows sees the projector but is on Duplicate | Click **SWITCH TO EXTEND**, or press Win + P and pick Extend |
| PROJECTOR IS OFF IN WINDOWS | Windows sees it but uses one screen only | Click **SWITCH TO EXTEND** |
| WINDOWS DOES NOT SEE A PROJECTOR | No signal from the PC reaches it | Use a graphics-card port (not the motherboard HDMI), set the projector input, try another cable, then **DISPLAY SETTINGS** > Detect |

It re-checks every few seconds while only one screen is visible, so plugging the
projector in or switching modes updates the console by itself. **RESCAN** checks now.
SWITCH TO EXTEND only runs when the operator clicks it on the show computer (never
from the phone remote), and your screens blink once while Windows switches.

The projector is **not** safety state: master blackout still blanks it regardless
of which screen it is on (`deriveOutputs` -> `projector.js`). Display ids are not
stable across re-plugs, so the saved screen is a hint, not a guarantee. For a
guaranteed safe frame on an app or GPU crash, use the projector's own hardware
shutter / AV-mute (see REVIEW.md).

## Ableton Live (the clock)

Firebird listens for OSC on UDP **42070** (loopback by default) and sends status
feedback on UDP **42071** to a **fixed** host from config. Ableton drives
position/beat; Firebird does not run a competing clock. Full setup and the OSC
contract: [ableton/FIREBIRD-ABLETON-SETUP.md](ableton/FIREBIRD-ABLETON-SETUP.md).

## Where things run

| Local show computer | Cloud |
| --- | --- |
| Engine, blackout latch, output gate, Ableton OSC, Blaize, operator + projector, LAN remote | `lights.auto-flow.co` landing/download page only — never on the control path |

## Layout

```
src/
  config.js      configuration + safe defaults
  engine.js      pure state machine + safety gate (unit-tested, no Electron)
  main.js        Electron: windows, OSC, Blaize TCP, token-gated control server
  renderer.js    operator console
  remote.js      phone remote (engage-only blackout, token from URL)
  phone.html/js/css  the phone-light page (runs on a phone, not in Electron)
  phonelinks.js  console QR + links for the phone light and remote
  beatphase.js   lock a beat grid to heard kicks (pure, unit-tested)
  lightmath.js   phone colours, safe pulse, show-beat follower (pure, unit-tested)
  tls.js         self-signed HTTPS certificate for the LAN server (unit-tested)
  perform.js     Perform (stage) view + shared tap / the-one / launch-timing actions
  tempo.js       tap tempo (pure, unit-tested)
  midimap.js     MIDI decode, press detection, bindings (pure, unit-tested)
  projector.js   full-screen projector output
  displays.js    projector display selection + hotplug refit (pure, unit-tested)
  winscreens.js  asks Windows which monitors are connected; Duplicate to Extend
  paths.js       launch path chooser (Blaize default) and focused workspaces
  oil.js         OIL LIGHTS workspace; drives the reserved "Oil lights" deck layer
  dmx.js         DMX frame builder, beat/flash limiter, ENTTEC + Art-Net framing (pure)
  dmxout.js      DMX transports (ENTTEC serial / Art-Net)
  fixtures.js    FIXTURES tab UI
  clips.js       clip-deck model + ops (pure, unit-tested)
  shaders.js     generator library + blend/media/output GLSL
  compositor.js  WebGL2 layer compositor (projector + preview)
  deck.js        CLIPS tab UI
test/            engine (safety), warp, soundmap, armap, clips, dmx, displays, tempo, midimap, beatphase, lightmath, tls unit tests
vendor/Blaize_V3_PWFB  bundled Blaize Processing sketch + Max devices
```
