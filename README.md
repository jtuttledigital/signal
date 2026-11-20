# SIGNAL

A continuous visual language for AI interaction. Independent product and visual
exploration by John Tuttle, developed with AI-assisted implementation.

SIGNAL is a portfolio-quality product prototype built around one deterministic
Canvas signal. The public experience is a disclosed **scripted demo** with
streaming replies, interruption, and retry. It needs no API configuration or
microphone permission. Typed input uses this local demo while voice is off.
The conversational voice branch connects OpenAI Realtime over WebRTC through the
existing session controller and a server-only, local-development session endpoint.
Start discloses remote audio processing; generated transcripts may include words
that were never played. `/system` keeps its deterministic, silent fake adapter.

**UI integration is validated with simulated browser media and provider events;
real microphone/audio conversation is not yet validated.** No API key is needed
for the smoke tests. See [voice implementation and setup](docs/SIGNAL_VOICE_IMPLEMENTATION.md)
for checkpoints, architecture, verification and live-test limits.

The implemented v0.1 Product Experience includes the deterministic single-path
baseline, semantic behavior lifecycle, oscillator and attractor motion,
responsive Product Shell, reduced-motion support, and a focused `/system`
review surface.

## Try it

- Type and pause to see Attention and Listening.
- Send a prompt or choose **Meet Signal** to follow waiting, response, and settling.
- Choose **Try interruption**, then type, press Escape, or use Interrupt. Partial
  output remains visible and cancelled work cannot resume.
- Choose **Try recovery**, then Retry to reuse the original request.
- Switch between teal (`#0ee1fb`) and red (`#f20306`) without restarting motion
  or the current voice session.

“Reasoning” names the demo’s visible waiting behavior, not privileged model thought.

[Direction V2](docs/SIGNAL_DIRECTION_V2.md) expands that foundation into an
observable-event-driven expression system. It introduces progressive event
levels, an adaptive expression layer, and a hierarchy of one dominant
primary path, restrained secondary paths, and low-contrast fields. These are
architectural directions, not claims about the current renderer; the single
continuous path remains the baseline identity.

The direction remains practical and deployable because universal interaction
events work without privileged model reasoning, optional tool and semantic
signals enhance rather than gate the experience, and the current Canvas 2D
engine remains the deterministic fallback. See the
[build plan](docs/SIGNAL_BUILD_PLAN.md) for scope and sequencing and
[motion semantics](docs/SIGNAL_MOTION_SEMANTICS.md) for the visual rules.

## Stack

- Next.js
- React
- TypeScript
- Canvas 2D

## Routes

- `/` — responsive Product Shell with typed simulation and optional local-development voice
- `/about` — portfolio case study, design rationale, attribution, scope, and next questions
- `/system` — temporary motion-review surface with manual behavior selection
- `/api/voice/session` — existing server-only, local-development OpenAI Realtime endpoint

The main route intentionally contains no tuning or debug controls. A full
parameter playground for `/system` is deferred to a later phase.

## Architecture

- `SignalEngine` owns deterministic frame rendering and parameter interpolation.
- Typed oscillator presets define X/Y frequency, ratio, phase, amplitude,
  harmonic, symmetry, persistence, and energy targets.
- `signal-attractors` provides pure orbital, figure-eight, and fold samplers;
  `SignalEngine` owns their runtime interpolation and rendering.
- `SignalCanvas` owns Canvas sizing, browser events, reduced motion, cleanup, and
  an accessible text fallback when a drawing context is unavailable.
- `SignalAppearance` remembers the Teal/Red visual preference locally and shares
  centralized palettes with CSS and Canvas. Color changes leave engine motion
  and voice sessions running; blocked storage falls back to memory for the visit.
- `signal-events` defines the renderer-independent runtime event contract,
  optional workflow extensions, semantic envelope, and pure transition rules.
- `signal-expression` maps accepted runtime events into eight deterministic,
  normalized expression targets without changing presets or renderer output.
- `signal-render-intent` converts expression meaning into bounded,
  renderer-neutral visual tendencies.
- `/system` includes the Phase D2 controlled fixture pipeline and passes only
  render intent to `SignalEngine`, where one subordinate path can emerge,
  diverge, synchronize, and dissolve through history-aware interpolation. The
  Product Experience does not enable this path.
- `useSignalController` normalizes observable product events, owns timers and
  run IDs, and preserves stale-response protection before renderer behaviors
  change. Scripted interruption preserves partial output; recovery retries the
  original prompt. Voice retains its provider-neutral session controller and
  OpenAI adapter, with generation and playback tracked separately.
- Typed behavior presets remain the source of semantic motion targets.

React does not rerender on animation frames.

## Development

```bash
npm ci
npm run dev
```

Use the committed npm lockfile and the repository's existing toolchain. The dev
server binds to `127.0.0.1`; no environment variables are needed for the scripted
demo. No dependencies or alternate provider stack were added for the portfolio
integration.

For the first real conversation, after authorizing paid testing:

1. Copy `.env.example` to `.env.local` only if that file does not already exist.
   Set `OPENAI_API_KEY` locally to an OpenAI project key with API billing/credits
   and access to the configured Realtime and transcription models. Keep it
   server-only; never paste it into chat or use a `NEXT_PUBLIC_` prefix.
2. Restart `npm run dev` and open `http://127.0.0.1:3000` in Chrome. Keep the server
   on loopback. The voice endpoint intentionally rejects production use.
3. Start, allow the microphone, and wait for **Ready to listen**. Ask a question;
   interrupt the spoken answer by speaking a correction, then ask a follow-up.
   Separately try Interrupt and Escape during replies. Confirm old audio stops,
   the next reply follows the correction, and End turns the microphone off.

Real audio, echo handling, conversational continuity and latency still need this
hands-on validation; passing mocked checks does not establish them.

## Verification

```bash
npm run lint
npm test
npx tsc --noEmit
npm run build
# With npm run dev running and Chrome installed:
npm run test:browser
```

The browser smoke runner injects media and peer fakes, fulfills all session
requests before they reach the server, and blocks other API/external requests.
It cannot create a paid session even if the local server has a key configured.

## Portfolio and deployment

See [Portfolio release](docs/SIGNAL_PORTFOLIO_RELEASE.md) for the case-study
positioning, reviewer walkthrough, integration provenance, and verification scope.
Metadata includes the supplied icon and 1200 × 630 sharing image. Optional
`NEXT_PUBLIC_SITE_URL` supplies the verified host for metadata; Vercel
previews otherwise use their provided host, with localhost as the local fallback.

This integration starts from the local `feat/conversational-voice` milestone
`fb630f1`, plus reviewed appearance work preserved in checkpoint `52fa0a1`.
The review branch is `integration/signal-portfolio-voice`. Portfolio improvements
from the older handoff were adapted to this code; the voice controller, transport,
session endpoint, tests, and implementation record remain in place.

Use the existing repository deployment integration for a preview. Production
promotion and portfolio links wait for a verified deployment URL. Production
keeps the voice session endpoint disabled; the scripted demo remains available.

## Current phases

- Phase 1: Signal Engine — complete
- Motion Direction pass — complete
- Phase 1.5: Behavior Events — complete
- Phase 2: Product Shell — complete
- Attractor Events v0.1 — complete
- Oscilloscope Tuning v0.1 — complete
- Phase 3: Full System Page — pending
- Direction V2 documentation alignment — complete
- Direction V2 runtime event model — complete
- Direction V2 adaptive expression — complete
- Direction V2 rendering intent adapter — complete
- Direction V2 controlled secondary-path prototype (`/system` only) — complete
- Direction V2 divergence and rejoining grammar — complete
- Conversational voice provider-neutral controller, UI and fixtures — implemented
- OpenAI session endpoint, WebRTC adapter and product UI — implemented, simulated checks pass
- Real microphone/speaker and provider validation — pending local setup and authorized paid testing
- Portfolio case study, sharing assets, compact color control, and scripted interruption/recovery — integrated for review
