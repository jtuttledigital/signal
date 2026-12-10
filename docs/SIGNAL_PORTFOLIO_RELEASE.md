# Portfolio release

## Positioning

SIGNAL is an independent interaction study in a continuous motion language for
AI. John Tuttle owns concept, visual direction, interaction/motion vocabulary,
and acceptance decisions; implementation and iteration use AI assistance.

The public scripted demo demonstrates functioning interaction and a reusable
rendering system. The existing local-development voice integration is implemented
and has been checked with simulated media and provider events. Neither establishes
real microphone/audio behavior, measured usability, or production performance.

`/about` explains the design question, state vocabulary, architecture,
contribution, current implementation, and research still needed. Use it alongside
`/`, with `/system` available for deeper review.

## Integration provenance

- Starting branch: `feat/conversational-voice` at milestone `fb630f1`.
- Reviewed local appearance work preserved in checkpoint `52fa0a1` before integration.
- Review branch: `integration/signal-portfolio-voice`.
- Supplied patch: `b6143f35a6adf6912ee4fdf97b25aa8b7c6520e4`, based on older
  `49eb148e1595be8edf809f001af3b5dfde08bb00`; inspected separately and adapted.

The integration keeps the current voice controller, provider-managed transcript
contract, OpenAI Realtime WebRTC adapter, local-only session endpoint, and voice
tests. It refines the existing appearance preference, ports the case study and
sharing assets, and adds reliable scripted interruption and recovery to the
current product lifecycle. The patch's separate live text transport and older
controller are not imported. No packages or infrastructure changes are required.

## Suggested portfolio tile

**SIGNAL**
A continuous motion language for AI interaction.

Independent product prototype exploring attention, response, interruption, and
recovery through one event-driven visual system.

**Role:** Concept, visual direction, interaction and motion systems; AI-assisted implementation.
**Status:** Working scripted prototype; local-only voice integration implemented,
real audio validation pending.
**Stack:** React, TypeScript, Next.js, Canvas 2D.

## Reviewer walkthrough

1. Start on `/`. The response area identifies the scripted demo. Voice remains a
   separate explicit action; no microphone permission is needed for this walkthrough.
2. Focus the input, type, and pause to distinguish attention from settled listening.
3. Send a prompt or choose Meet Signal; observe waiting, streaming, and completion.
4. Choose Try interruption. During output, type a new request, press Escape, or
   use Interrupt. Prior partial output should remain visible and stop updating.
5. Choose Try recovery. Retry should keep the original prompt and complete the
   scripted recovery. The failure remains explicitly identified as scripted.
6. Switch teal/red while the trace moves. The geometry should continue smoothly;
   the selected swatch exposes its pressed state and works with the keyboard.
7. Explore `/system` to connect behaviors to shared parameters, controlled
   adaptive-path experiments, and the existing silent conversation fixture.
   Review `/about` for the design rationale and limits.

For a short recording, show the input sequence, a response interrupted midstream,
and the quiet return to presence. Retain the demo disclosure in the recording.

## Voice scope

The existing `/api/voice/session` endpoint is restricted to local development and
keeps the API key on the server. Start discloses remote audio/text processing and
generated voice. Generated transcript text may include words that were never
played; it is not represented as an exact heard prefix. Missing configuration or
production deployment leaves typed scripted interaction available.

The voice controls are shown only in development, matching the server restriction;
the public experience is the scripted demo. A future experiment could explore the
BRIDGE research direction of separating awareness from turn-taking execution,
using observable inputs to distinguish a possible interruption, confirmed turn
transfer, and recovery. This is research, not a claim about the current prototype.

See [voice implementation](SIGNAL_VOICE_IMPLEMENTATION.md) for architecture,
existing checks, and setup. Real microphone/speaker behavior, audible interruption,
echo handling, conversational continuity, and live latency require separately
authorized local testing. Portfolio integration does not make any paid API calls.

## Vercel deployment

This remains the existing Next.js project. Use the repository root, the Next.js
framework preset, committed npm lockfile, and `npm run build`. No environment
variables are required for the public demo. The local voice endpoint remains
disabled in production.

Metadata uses optional `NEXT_PUBLIC_SITE_URL`, then Vercel's supplied preview
host, then localhost for local development. Set a production site URL only after
that deployment has been verified. The supplied `public/og-signal.png` is
1200 × 630; `app/icon.svg` supplies the favicon.

Push the review branch normally, then inspect the existing repository deployment
integration for a preview URL. Production promotion and the main portfolio site
are outside this integration. Link final `/about` and `/` URLs only after their
deployment is verified; do not publish a guessed address or create replacement
hosting.

## Verification record

On December 10, 2026, the current local release passed 143 Node tests, lint,
TypeScript, production build, development-server start, and the existing Chrome
browser smoke runner. The runner uses simulated media and provider events, not
real audio. A separate production-mode browser check completed a scripted reply
with external requests blocked, found no voice controls, and received 403 from
the development voice endpoint. Real microphone and speaker validation remains
open.

Required commands use the existing npm scripts and toolchain:

```sh
npm run dev
npm run lint
npx tsc --noEmit
npm test
npm run build
npm run test:browser
```

The browser runner injects media/peer/provider fakes and blocks actual session
and external API requests. Release review also checks desktop/mobile layout,
keyboard operation, color changes during animation, interruption, retry,
reduced motion, Canvas fallback, and the `/about` and `/system` routes.

Real funded API behavior, live voice, wider browser/device coverage, formal
accessibility testing, performance profiling, and user studies remain follow-up
work. The next portfolio task is to review the verified preview, record a short
disclosed demo, and test whether people can identify the interaction states.
