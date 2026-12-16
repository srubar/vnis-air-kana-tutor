# Air Kana Tutor

Learn Japanese kana (46 hiragana + 46 katakana) by **drawing them in the air** with a finger in front of a
webcam, or with touch or a mouse. The app tracks the hand (MediaPipe), turns finger movement into strokes,
checks stroke order, direction and shape against KanjiVG reference data, explains what went wrong, and
schedules what to practise next (FSRS). Everything runs in the browser; there is no backend.

Semester project for *Návrh inteligentních systémů*.

## Quick start

```sh
npm install            # also copies the MediaPipe WASM into public/mediapipe (postinstall)
npm run dev            # http://localhost:5173  (camera works on localhost without HTTPS)
npm test               # Vitest: matcher, air pen, tutor, replay, synthetic suite
npm run build          # type-check + production build into dist/ (PWA, offline model)
npm run preview        # serve dist/ on http://localhost:4173
```

Requires Node ≥ 20 (developed on 20.12). The hand model (`public/models/hand_landmarker.task`) is committed;
`npm run fetch-model -- --force` re-downloads it.

### On a phone

Phones only allow the camera over HTTPS on non-localhost origins.

- **Development:** `npm run dev`, then in a second terminal `npm run tunnel`. This runs
  `cloudflared tunnel --url http://localhost:5173`; install it with `winget install Cloudflare.cloudflared`
  or `brew install cloudflared`. Open the printed `https://….trycloudflare.com` URL on the phone. Hot reload
  works, and `*.trycloudflare.com` is already allowed in `vite.config.ts`. A named tunnel gives a stable URL.
- **Stable builds:** Cloudflare Pages.
  1. Connect the GitHub repository in the Cloudflare dashboard.
  2. Set the build command to `npm run build` and the output directory to `dist`.
  3. Set the environment variable `NODE_VERSION=20`.

  Every push to `main` deploys the demo URL, and every branch gets its own preview URL. `public/_headers` sets
  the caching and camera permission headers.
- **iPhone testers:** use *Share → Add to Home Screen*. The app is a PWA, and Safari evicts the storage of sites
  that have not been visited for about 7 days unless they are installed. Export the log (*Data*) before
  uninstalling.

### Debugging on devices

- **Android:** connect USB, then open `chrome://inspect` on the development machine.
- **iPhone:** connect a cable to a Mac, then use Safari → Develop → *device* → Web Inspector.
- **Anywhere:** add `?debug` to the URL. It shows an overlay and **Eruda**, an in-page console (the gear button).

  The overlay shows:
  - fps, tracker delegate (GPU/CPU), frame size
  - active pen detector, raw and debounced pen state
  - pinch ratio / finger extension signals and thresholds
  - item and hint tier
  - storage persistence, config version
  - last errors
  - the newest debug trace events (see [Debug trace](#debug-trace))

  It also draws the hand skeleton. The *Save trace* button (bottom left) saves the in-memory trace as JSON.

## Using the app

| Control | |
|---|---|
| **Mode** | *Learn (guided)*: every stroke is checked as soon as it is drawn, and a wrong stroke is rejected with a reason. *Review (free)*: draw the whole character, then get a full report. *Timed challenge*: draw 10 characters against the clock. |
| **Script** | *Hiragana*, *Katakana* or *Both scripts*. Changing it starts a new session. New kana come in random order from the whole script (config `new_order` = `rows` brings back gojūon-row order). |
| **Input** | *Touch / mouse* (Pointer Events), or *Air (camera)*. |
| **Pen gesture** (air) | *Pinch*: thumb and index finger together = pen down. *Two-finger*: index finger up = draw, index + middle finger up = hover. *Override*: hold **Space** or touch the screen and the index fingertip draws; this is the "perfect pen-down" baseline. |
| **Target** | In *Review* and *Timed challenge* every character is prompted by **romaji + script only** and must be drawn **from memory**, new ones included. In *Learn*, a new character is shown (with its outline and an animation) and copied; once it has been passed, it is prompted by **romaji + script only** ("ka · hiragana", 🔊 for audio) and must be drawn **from memory**; the header shows `?`. The character appears when a hint reaches the outline (tier 2, also after a miss), on *Show me*, or when the attempt ends. Settings → "Draw from memory" switches back to always copying. |
| **Hint / Show me** | Hint escalates through the tiers below. *Show me* animates the character and counts as not passed. |
| **Calibrate** (air) | Put the pen down at the top-left corner of the box, then at the bottom-right corner. This sets the camera region that maps onto the box. |
| Keys | **Space** = override pen, **Enter** = check (free mode) / next, **H** = hint |

The hint tiers, driven by misses on the current stroke:

1. no hint
2. faint outline of the whole character
3. where the next stroke starts and which way it goes, plus a ring on a missed bend
4. the next stroke animated
5. the whole character animated

**Menu:**
- *Progress*: mastery map per gojūon row.
- *Settings*: scripts, and every tunable with per-input-source overrides.
- *Data*: export/import of the attempt log, links to the dev pages.
- *About*: credits.

**Dev pages:**
- `dev/contact-sheet.html`: raw vs cleaned strokes for all kana, plus the matcher's view of the corners. Click a card to animate it.
- `dev/replay.html`: the replay harness.
- `dev/rate.html`: the human rater, for evaluation Q5.

## Architecture

```
 Camera ─frames─▶ HandTracker (MediaPipe, GPU→CPU) ─landmarks─▶ AirPenCore ─┐   PenDetector (pinch | two-finger | override)
                                                                             │   + hysteresis + debounce + One Euro
 Touch / mouse (Pointer Events) ─────────────────────────────────────────────┤   + region→writing-square mapping + trim
                                                                             ▼
                                                                    StrokeStream (common format)
                                                                             ▼
 KanjiVG ─build─▶ kana.json (cleaned) ─reference strokes─▶ Matcher: per-stroke judge, guided mode,
                                                              free mode (alignment, diagnosis, re-fit, confusion)
                                                                             │ AttemptResult
                                                                             ▼
                            Learner model (FSRS, error counts) ◀──▶ Tutor (rating, selection, hints, feedback) ──▶ UI
                            every attempt ──▶ LogSink ──▶ IndexedDB attempt log ──▶ export JSON ──▶ replay / eval-report
```

| Layer | Module | Notes |
|---|---|---|
| Core | `src/core/` | Types; 2D geometry; seeded RNG; **the parameter table** `config.ts`. |
| Domain model | `src/data/` | `kanjivgParse.ts` + `cleanup.ts` (SVG path parser and stroke cleanup); `kana.json` (built by `scripts/build-kana.ts`); romaji, gojūon rows, look-alike groups. |
| Input | `src/input/` | `pointerInput.ts`; `air/`: `tracker.ts`, `camera.ts`, `penDetectors.ts`, `debounce.ts`, `oneEuro.ts`, `mapping.ts`, **`airPenCore.ts`** (pure state machine), `airPen.ts` (DOM wrapper). |
| Matcher | `src/matcher/` | `judge.ts` (per-stroke judge); `guided.ts`; `free.ts` + `align.ts` + `hungarian.ts` + `costs.ts`; `variants.ts`, `synthetic.ts`, `sweepChecks.ts` for testing. |
| Tutor | `src/tutor/` | `rating.ts` (attempt → FSRS rating), `scheduler.ts` (ts-fsrs), `learnerModel.ts`, `curriculum.ts`, `selectNext.ts`, `hints.ts`, `prompt.ts` (copy vs recall), `feedback.ts` (the **only** place that produces user-facing text). |
| Storage | `src/storage/` | `LogSink` interface + IndexedDB sink, `attemptRecorder.ts`, export/import. |
| Replay | `src/replay/replayCore.ts` | Re-runs the air pen + matcher on a logged attempt with any config. |
| UI | `src/ui/` | Vanilla TS; `practiceView.ts` is the session controller. |

Everything except `src/ui`, `src/dev`, `tracker.ts`, `camera.ts`, `airPen.ts`, `pointerInput.ts` and
`storage/db.ts` is pure (no DOM, time passed in), so it runs unchanged in Vitest, Node scripts and the replay page.

### Matcher in one paragraph

Strokes are graded **where they were drawn** in the unit writing square. The per-stroke judge runs these
checks and the first failure is the verdict:

1. start (`reversed` / `wrongStart`)
2. straight-overshoot clipping, then the end point (`shape`)
3. required corners (`missingBend`)
4. bulge of bowed strokes (`missingBend`)
5. segment directions (`direction`)
6. offset-corrected mean distance (`shape`)

Short strokes (dots, flicks, dakuten) are judged on centroid and chord direction only. Loop strokes are judged
on winding, heading and symmetric closest-point distance.

Free mode aligns drawn strokes to reference strokes (Hungarian assignment with unmatched strokes allowed) and
then refines:
- pairing leftovers
- explicit **merged** checks (one drawn stroke against two joined references)
- explicit **split** checks (two joined drawn strokes against one reference)

Out-of-sequence pairs (outside the longest increasing subsequence) become **order** errors. If the in-place
grade fails but the drawing **re-fitted** to the reference's bounding box passes, the verdict is
**placement**. The drawing is also scored against its **look-alikes** (`confusedWith`).

### Free-mode alignment: Hungarian vs order-preserving DP

Both are implemented (`free_alignment` parameter). Synthetic suite, 92 basic kana, realistic sloppiness
(seed 20261030, `npm run sweep -- --all --free --method both`):

| error | Hungarian precision / recall | DP precision / recall |
|---|---|---|
| order | 92.7 % / 98.7 % | 94.9 % / 96.1 % |
| missing | 79.2 % / 98.7 % | 81.7 % / 98.7 % |
| merged | 93.9 % / 100 % | 87.5 % / 100 % |
| reversed | 95.8 % / 98.9 % | 95.8 % / 98.9 % |
| split | 91.9 % / 98.8 % | 87.9 % / 100 % |
| extra | 81.7 % / 96.7 % | 82.4 % / 96.7 % |
| placement | 96.7 % / 95.7 % | 96.7 % / 95.7 % |
| look-alike drawn instead | 100 % / 90.7 % | 100 % / 90.7 % |
| *correct drawings accepted* | 98.2 % | 98.2 % |

**Decision: Hungarian (default).** Recall is the same; Hungarian is more precise on merged and split strokes,
which are the typical air errors. It is also about 35 % faster. DP is slightly more precise on order.

Known weakness: a required bend drawn straight *and carried on* is rejected 98 % of the time, but it is
labelled `shape` rather than `missingBend`. The judge checks the end point before the corners.
When the bend is skipped between the right endpoints, it is labelled `missingBend`, as the
fixtures pin.

## Data build (KanjiVG)

```sh
npm run copy-kanjivg -- <kanjivg svg dir>   # one-off: copies the needed SVGs into data/kanjivg
npm run build-kana                          # → src/data/kana.json (+ test/data/kanjivg-extra.json)
```

1. Paths are parsed in document order (= stroke order); path start → end = direction.
2. Cubic segments are flattened with 10 samples each and normalised by the 109 × 109 box.
3. Each stroke is cleaned:
   - RDP simplification
   - trimming of brush heads and presses, with the start projected back onto the line
   - corner-preserving Chaikin smoothing
4. Vertices are quantized to 8 bits over [-0.125, 1.125]; the matcher thresholds are tuned on this data.

At runtime every stroke is resampled to 48 points. `kana.json` contains the 92 basic kana and 50 dakuten /
handakuten kana for the later extension. The contact sheet (`dev/contact-sheet.html`) shows raw vs cleaned
strokes.

## Testing and evaluation

| Command | What |
|---|---|
| `npm test` | All unit tests (119), including:<br>• the judge tests and recorded fixtures<br>• the sweep attacks over every stroke of all kana (3,116 checks)<br>• the synthetic character-level suite (accept rate ≥ 95 %, per-error precision/recall printed for both alignments)<br>• air-pen tests on synthetic landmark sequences<br>• tutor logic<br>• replay determinism after export/import<br>• the debug trace (pen, judge, free, replay gives the same trace)<br>• the matcher speed check (≈ 0.05 ms per stroke) |
| `npm run sweep -- --all --variants --fixtures` | Verdict table for every stroke, `!!` marks wrong verdicts. Other flags: `--set key=val`, `--corner-depths`, `--min-bulge 0.1`, `--csv`. |
| `npm run sweep -- --all --free --method both` | Character-level synthetic precision/recall. |
| `dev/replay.html` | Load an export (or this device's log). *Reproduce* re-runs every attempt with its logged config (must be 100 % identical). *Replay with overrides* shows what a threshold change does on real attempts, optionally with a different pen detector. |
| `npm run eval-report -- <exports or dir> [--synthetic] [--replay key=v,…]` | Evaluation tables (Markdown + CSV in `eval-out/`). |
| `npm run trace -- <exports or dir> [--char あ] [--failed] [--cat pen,judge] [--set key=v,…] [--detector …] [--logged]` | Debug trace of logged attempts, re-run with the logged config (+ `--set` overrides). See [Debug trace](#debug-trace). |

The report questions:
- Q1: air vs touch vs mouse
- Q2: complexity (stroke count, curvature)
- Q3: laptop vs iOS vs Android (fps, delegate, pen-detection failures)
- Q4: pinch (midpoint vs tip) vs two-finger vs override
- Q5: synthetic precision/recall, and Cohen's κ against the human rater
- Q6: repeated-error rate, adaptive vs random order

For Q6, set the `selection` parameter to `random` for the control-arm testers.

Each attempt log entry contains:
- all 21 raw landmarks per frame (before smoothing), with the detector's raw/debounced state and signal
- the final strokes
- the writing-square mapping
- tracker delegate and fps
- device and user agent
- input source and pen detector
- config version and **all** values
- hint presses / give-up (so guided grading replays exactly)
- the `AttemptResult` and FSRS rating
- `debug`: the debug trace events of the attempt, when tracing was on

Video frames are never stored.

### Debug trace

The trace explains each decision of the pipeline, so thresholds can be tuned from what actually happened.
It shows the signal next to its threshold, and each measured value next to its tolerance with the margin.
A negative margin is the check that failed, and its size shows how close the stroke came.

Turn it on with `?debug` (every category) or `?log=pen,judge` (some categories, no overlay). Events go to
the console (Eruda on phones) and into the attempt's log entry (`debug`), so they travel with the export.

| Category | Logged | Tunes |
|---|---|---|
| `pen` | detector raw flips (signal, `on`/`off` thresholds); accepted pen down/up with latency in frames; flickers the debounce swallowed; hand lost / regained, gaps bridged; per stroke: points, duration, length, what `pen_trim_ms` removed, raw vs smoothed path length (`smoothRatio`); strokes cancelled as too short | `pinch_*`, `finger_extended_*`, `debounce_frames`, `lost_hand_ms`, `pen_trim_ms`, `one_euro_*` |
| `tracker` | delegate and frame size at start; every 2 s fps, share of frames with a hand, longest frame gap; tracker errors | device comparison (Q3) |
| `judge` | per guided stroke: `verdict`, `stage` (the check that decided it), stroke `class` (short / loop / normal), start/end distance vs endpoint tolerance, turn and direction error vs their tolerances, bulge ratio, mean distance vs shape tolerance, each with its margin | strictness and hooks sections |
| `free` | per pass (in place, refit, every look-alike): alignment pairs (`r2←d3` = reference stroke 2 matched to drawn stroke 3) with cost and errors, missing / extra; the judge values of each pair; refit placement; look-alike costs and the confusion verdict | `free_*`, strictness |
| `tutor` | item picked (reason, mode, source, config version), hint tier changes (misses or manual), give-up, skip, attempt result with rating, calibration, session end | hints, grading, tutor sections |

Because replay is deterministic, `npm run trace` rebuilds the full trace for any exported attempt, even
when tracing was off on the device, and can apply a candidate config:

```sh
npm run trace -- logs/ --failed --cat judge                 # why each failed attempt failed, and by how much
npm run trace -- logs/ --char ふ --set endpoint_tolerance_min=0.12,turn_tolerance_deg=55
npm run trace -- logs/ --cat pen --set debounce_frames=3    # what a longer debounce does to flicker / latency
npm run trace -- logs/ --logged                             # the trace recorded on the device
```

Times are ms from the attempt's first frame. Free-mode events carry no time.

## Configuration parameters

Every tunable is one row in `src/core/config.ts` (`PARAMS`). The table drives the defaults, the settings
sliders, persisted overrides and clamping. Overrides can be global or **per input source**. Air values start
equal to the touch-tuned values and are meant to be set from logged air data with the replay harness
(`SOURCE_DEFAULTS` in `config.ts`). Regenerate this table with `npm run config-table`; to add a "tuned"
column, use `npm run config-table -- --set key=value …`.

| key | section | default | range | per-source | meaning |
| --- | --- | --- | --- | --- | --- |
| `pinch_on` | Air pen | 0.25 | 0.05 – 0.6 (step 0.01) | – | Pinch ratio (thumb–index / hand size) below which the pen goes down |
| `pinch_off` | Air pen | 0.4 | 0.1 – 0.8 (step 0.01) | – | Pinch ratio above which the pen goes up again (hysteresis) |
| `pinch_pointer` | Air pen | midpoint | midpoint / tip | – | Pointer while pinching: thumb–index midpoint or index fingertip |
| `finger_extended_on` | Air pen | 0.2 | -0.2 – 0.8 (step 0.01) | – | Two-finger: (tip–wrist − PIP–wrist) / hand size above which a finger counts as extended |
| `finger_extended_off` | Air pen | 0.1 | -0.3 – 0.7 (step 0.01) | – | Two-finger: extension below which a finger counts as folded again |
| `debounce_frames` | Air pen | 2 | 1 – 6 (step 1) | – | Consecutive frames a new pen state must hold before it is accepted |
| `pen_trim_ms` | Air pen | 60 | 0 – 200 (step 10) | – | Dropped from both ends of every air stroke (hand moves while the gesture changes) |
| `lost_hand_ms` | Air pen | 150 | 0 – 600 (step 10) | – | A tracking gap shorter than this is bridged; a longer one ends the stroke |
| `one_euro_min_cutoff` | Air pen | 1 | 0.05 – 10 (step 0.05) | – | One Euro filter min cutoff (Hz): lower = smoother when slow |
| `one_euro_beta` | Air pen | 0.01 | 0 – 0.2 (step 0.001) | – | One Euro filter speed coefficient (frame pixels): higher = less lag when fast |
| `one_euro_d_cutoff` | Air pen | 1 | 0.1 – 10 (step 0.1) | – | One Euro filter derivative cutoff (Hz) |
| `region_size` | Air pen | 0.6 | 0.2 – 1 (step 0.01) | – | Camera region mapped onto the writing square, fraction of the shorter frame side |
| `region_cx` | Air pen | 0.5 | 0 – 1 (step 0.01) | – | Region centre x (mirrored view, fraction of frame width) |
| `region_cy` | Air pen | 0.5 | 0 – 1 (step 0.01) | – | Region centre y (fraction of frame height) |
| `shape_tolerance_scale` | Matcher strictness | 0.25 | 0.1 – 0.5 (step 0.01) | – | Mean point distance allowed = clamp(scale × length, min, max) |
| `shape_tolerance_min` | Matcher strictness | 0.09 | 0.02 – 0.1 (step 0.005) | – | Shape tolerance floor |
| `shape_tolerance_max` | Matcher strictness | 0.14 | 0.05 – 0.25 (step 0.01) | – | Shape tolerance ceiling |
| `endpoint_tolerance_scale` | Matcher strictness | 0.35 | 0.15 – 0.6 (step 0.01) | – | Start/end distance allowed = clamp(scale × length, min, max) |
| `endpoint_tolerance_min` | Matcher strictness | 0.1 | 0.02 – 0.12 (step 0.005) | – | Endpoint tolerance floor (fingertip-sized) |
| `endpoint_tolerance_max` | Matcher strictness | 0.18 | 0.06 – 0.3 (step 0.01) | – | Endpoint tolerance ceiling |
| `direction_tolerance_deg` | Matcher strictness | 55 | 15 – 90 (step 1) | – | Chord direction of every segment between corners must be within this |
| `end_overshoot_scale` | Matcher strictness | 0.35 | 0 – 1 (step 0.05) | – | Straight tail past the reference end clipped up to max(endpoint tol, scale × length); 0 grades the raw stroke |
| `corner_min_turn_deg` | Hooks & bends | 55 | 25 – 80 (step 1) | – | Local turn that makes a reference point a corner candidate |
| `min_segment_len` | Hooks & bends | 0.05 | 0 – 0.12 (step 0.005) | – | A corner is required only when both sides are at least this long |
| `turn_tolerance_deg` | Hooks & bends | 45 | 15 – 90 (step 1) | – | How far the learner's turn at a required corner may differ from the reference |
| `corner_min_depth` | Hooks & bends | 0.08 | 0 – 0.2 (step 0.005) | – | A corner is required only when it sticks out this far from its neighbours' chord |
| `bend_min_depth` | Hooks & bends | 0.19 | 0.05 – 0.4 (step 0.01) | – | A corner-less stroke bowing this far from its chord must be drawn bowed (く, し, つ) |
| `outline_after_misses` | Hints | 1 | 0 – 6 (step 1) | – | Tier 2: faint outline of the whole character |
| `marker_after_misses` | Hints | 2 | 0 – 6 (step 1) | – | Tier 3: start marker + direction arrow (+ ring on a missed bend) |
| `animate_stroke_after_misses` | Hints | 3 | 0 – 8 (step 1) | – | Tier 4: animate the next stroke |
| `animate_char_after_misses` | Hints | 5 | 0 – 10 (step 1) | – | Tier 5: animate the whole character |
| `snap_accepted_stroke` | Hints | true | on / off | – | An accepted stroke is redrawn as the reference stroke |
| `feedback_seconds` | Hints | 2 | 0.5 – 6 (step 0.1) | – | How long a feedback message stays |
| `struggle_failure_ratio` | Grading | 0.5 | 0 – 5 (step 0.1) | – | Misses per expected stroke above which the attempt rates Again |
| `easy_max_seconds_per_stroke` | Grading | 3 | 0.5 – 15 (step 0.1) | – | An attempt faster than this per stroke (no misses, no hints) rates Easy |
| `free_alignment` | Grading | hungarian | hungarian / dp | – | Free-mode stroke alignment |
| `free_unmatched_cost` | Grading | 4 | 1 – 12 (step 0.1) | – | Cost of leaving a stroke unmatched in free-mode alignment |
| `free_not_ok_penalty` | Grading | 1.5 | 0 – 6 (step 0.1) | – | Added to a pair's cost when the judge does not accept it |
| `selection` | Tutor | adaptive | adaptive / random | – | Item order: adaptive (FSRS + look-alikes + weak spots) or random (control arm for evaluation Q6) |
| `new_per_session` | Tutor | 4 | 1 – 15 (step 1) | – | New kana introduced per session |
| `new_order` | Tutor | random | random / rows | – | Order of new kana: random (any character of the chosen script) or rows (gojūon rows, unlocked one at a time) |
| `row_unlock_ratio` | Tutor | 0.8 | 0 – 1 (step 0.05) | – | Fraction of a gojūon row passed at least once before the next row unlocks |
| `session_length` | Tutor | 12 | 3 – 50 (step 1) | – | Items per session |
| `challenge_count` | Tutor | 10 | 3 – 30 (step 1) | – | Characters in the timed challenge |
| `challenge_seconds` | Tutor | 120 | 20 – 600 (step 10) | – | Time limit of the timed challenge |

## Dependencies (pinned exactly)

| Package | Version | Why this version |
|---|---|---|
| `@mediapipe/tasks-vision` | 0.10.35 | Last 0.10.x. The 1.x line appeared only weeks ago, and 1.2.0 the day before this was built. |
| `ts-fsrs` | 5.4.2 | ts-fsrs 6 requires Node ≥ 24. |
| `idb` | 8.0.3 | |
| `eruda` | 3.4.3 | Loaded only with `?debug`, and not precached. |
| `vite` | 6.4.5 | Vite 7 requires Node ≥ 20.19. |
| `vitest` | 3.2.7 | |
| `vite-plugin-pwa` | 1.1.0 | |
| `typescript` | 5.9.3 | |
| `tsx` | 4.23.15 | |

`npm audit` reports advisories in Vitest 3's dev-only dependencies, such as tinypool. They do not reach the
built app. The fix is Vitest 5, which needs a newer Node.

Paths are sampled by a small KanjiVG path flattener with a fixed number of samples per curve, so the cleaned data matches
the data the matcher thresholds were measured on.

## Credits and licences

- Stroke data: [KanjiVG](https://kanjivg.tagaini.net) © Ulrich Apel, licensed under
  [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). `data/kanjivg/` contains the original
  SVGs and `COPYING`. **`src/data/kana.json` and `test/data/kanjivg-extra.json` are derived from KanjiVG and
  are distributed under CC BY-SA 3.0.**
- Hand tracking: MediaPipe Hand Landmarker (Apache 2.0). Scheduling: ts-fsrs (MIT).
