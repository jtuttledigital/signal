# Conversational voice implementation

## Status and checkpoint

The provider-neutral slice is implemented. **Live voice is not implemented or
validated.** No provider, model, transport credentials, or local environment
files were present during the repository audit. The handoff explicitly requires
provider-neutral work first in this situation. No paid API calls were made.

- Baseline: `49eb148e1595be8edf809f001af3b5dfde08bb00`.
- Existing annotated checkpoint: `v0.2.0-pre-conversation` (reused).
- Feature branch: `feat/conversational-voice`.
- `origin` is the existing `jtuttledigital/signal` GitHub repository. A read-only
  `git ls-remote` confirmed that remote `main` and the peeled checkpoint tag
  point to this baseline. No remote writes, merges or deployments were performed.
- The handoff was the only untracked input at the start; existing tracked code
  had no staged or unstaged diff. The handoff is retained unchanged.

To inspect the old baseline without disturbing current work, create a separate
checkout with `git worktree add --detach /tmp/signal-pre-voice-review
v0.2.0-pre-conversation` (on one line, choosing an unused path). Do not reset a
dirty working tree to roll back.

## Run and review

```sh
npm install
npm run dev
```

At `/`, Start conversation currently reports that voice is unavailable and keeps
the microphone off. Typed input retains the disclosed local simulation.
There is no hidden browser recognition, speech-synthesis fallback, live endpoint
or canned voice response presented as a model.

At `/system`, the **Conversation timing** fixture injects deterministic events:

1. Start fixture → User speaks → User pauses → Queue reply.
2. Begin playback → Finish generation. The state remains Speaking.
3. Drain playback. It settles, then returns to Ready to listen.
4. Repeat and interrupt through User speaks, Interrupt, or Escape. Only the
   fixture's explicitly heard prefix remains; the next user utterance is retained.
5. End fixture, navigate away, or hide the tab. The session ends and requires an
   explicit restart.

Every microphone/playback state in this fixture is **simulated**. It never
requests a device or produces sound. Diagnostics stay on `/system`.

## Boundaries and lifecycle

`useSignalController` is the product entry point. It cancels simulation work
when voice starts and routes focus, typing and submission according to session
ownership. A `VoiceController` owns transport lifecycle and conversational turns
outside React; `useSyncExternalStore` publishes semantic changes only.

The narrow transport contract supports connect, typed submission, interrupt and
disconnect. Every session gets a fresh adapter and AbortSignal. Session,
utterance and response identities reject stale work; event IDs and semantic
identities reject duplicates. There is one provider-authoritative speech-end
event and no client silence timer. Generation completion and playback drain are
independent. Interrupted response events cannot restart output or commit unheard
text. Cancellation and history reconciliation failures end the session.

Normalized adapters announce speech-start before transcripts and speech-end
before response-start. Each utterance gets at most one response. Progress carries
cumulative heard text and monotonic played-audio milliseconds. Unknown transcript
identities cannot seize a later turn; delayed final user text retains turn order.

Adapters must mute/clear audible and queued output synchronously inside
`interrupt`, then cancel and reconcile provider history before permitting a new
reply. Heard text must come from supported playback alignment, never an estimate
from generated text. The fake records cancellation/reconciliation to test the
contract; it does not prove a future provider implements it correctly.

End, pagehide, hidden-tab handling, and React effect cleanup abort startup and
release local transport resources. Late permission grants must release acquired
tracks even after abort. Adapters must implement idempotent synchronous cleanup
for tracks, peer connections, output, listeners and timers. Controller teardown
and fake acquisition tests exercise this requirement without real hardware.

Transcripts are in memory only, bounded to 100 displayed messages with text
bounded to 8,000 characters per message. Identity tombstones last for the session;
the prototype ends after 256 utterances or 8,192 unique events rather than evict
identities and accidentally accept stale work. No audio is recorded or stored.

## Motion

The voice path is:

`normalized accepted voice events → turn expression → shared render-intent adapter → preset + bounded oscillator modulation → SignalEngine`

Available maps to Presence, actual speech to Listening, waiting to Attention,
audible playback to Responding, interruption to an attentive release, and drained
completion to Completion then Presence. Waiting makes no reasoning claim.

The primary path remains alone. Voice sets secondary-path weight and field
influence to zero; it does not accidentally activate the lab's branching
prototype. Restrained modulation changes openness, symmetry and harmonics within
eight percent of the preset. Existing geometry, phase, pointer interaction,
Canvas interpolation, DPR cap and reduced-motion handling stay in the renderer.
The renderer and existing presets are unchanged.

Motion is **event-driven**, not measured input/output audio. No audio energy is
fabricated. A live adapter may later provide separately measured, clamped and
smoothed input/output values outside React's render loop. This slice does not
implement a volume threshold as speech detection.

## Provider setup still needed

John must select the realtime conversational provider. Then verify that
provider's current official documentation and record the exact model, session
establishment, short-lived browser credentials, supported streaming transport,
audio format, VAD, interruption/cancellation and history reconciliation here
before implementing the adapter. Prefer the documented browser WebRTC path when
appropriate. No model ID or event names have been guessed.

After selection, create the provider's documented **server-only** key in local
`.env.local` and supply a secret-free `.env.example` with that exact variable
name. `.env.local` is already ignored by Git. Do not paste a key into chat or
use a `NEXT_PUBLIC_` credential. No credential variable is invented in this
provider-neutral branch. The server session route still needs an access boundary
before any public deployment, and the UI needs the actual provider's remote
audio-processing disclosure before live mode is enabled.

Live-call testing requires explicit paid-call authorization. Hardware validation
must check supported echo cancellation/noise suppression, native provider VAD,
headphones and speakers separately, permission denial, late permission grants,
barge-in, unheard-history reconciliation, and the browser microphone indicator
turning off. Label any degraded manual-interruption mode honestly.

## Verification

```sh
npm run lint
npm test
npx tsc --noEmit --ignoreDeprecations 6.0
npm run build
# With the development server running; uses installed Chrome, no new dependency:
npm run test:browser
```

Baseline lint, all 36 existing tests, explicit TypeScript checking and production
build passed. Final verification on September 12, 2026 passed:

- `npm run lint` and `git diff --check`.
- `npm test`: 62 tests, including stale sessions/responses, late permission,
  cancelled submission failures, final playback offsets, reconciliation,
  transcript ordering, deduplication, teardown and bounded motion.
- `npx tsc --noEmit --ignoreDeprecations 6.0`.
- `npm run build`: all routes generated successfully.
- Development server at localhost:3000 and the browser smoke script on Chrome
  152.0.7977.83. Checks covered unavailable-provider disclosure, typed Enter and
  Shift+Enter, 375px layout without overflow, DPR capped at 2, reduced-motion
  styles, generation versus drain, speech/button/Escape interruption, retained
  cut-in text, restart, simulated visibility shutdown, and repeated client-route
  remount listener cleanup. No browser errors were reported. One initial Chrome
  launch timed out; retry completed successfully with exit code 0.

Desktop and narrow product screenshots were also inspected. No dependencies,
renderer changes, provider calls, merges or deployments were introduced.

Browser smoke checks use an isolated temporary Chrome profile and native Node
CDP. They validate UI and fake events, not microphone capture or real duplex.
No end-of-user-turn to audible reply latency, acoustic speech-detection delay,
or live cancellation latency has been measured. An eventual local cancellation
target is under 200 ms from a detected speech event, independently of detection
delay; this is not a measured result or device guarantee.

## Changed areas

- `components/voice/`: transport contract, controller, fake, expression mapping,
  focused tests, compact controls/transcript and lab fixture.
- `hooks/useSignalController.ts`: mode arbitration, semantic motion and cleanup.
- `app/page.tsx`, `app/system/page.tsx`, `app/globals.css`: integrated voice
  controls, lab-only fixture and restrained responsive styling.
- `scripts/voice-browser-smoke.mjs`, `package.json`: dependency-free browser
  verification and expanded existing test command.
- README and build plan: current capability, setup and provider boundary.

Next task: select and implement one documented provider adapter, then validate
real interruptible conversation with authorized calls and actual hardware.
