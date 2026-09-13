# Conversational voice implementation

## Status and checkpoint

**Current status — September 13, 2026:** The provider-neutral slice is complete
and checkpointed. OpenAI Realtime over WebRTC has been selected. The local-only
server session endpoint and provider-managed transcript contract are implemented
and pass non-paid checks. The browser adapter now passes injected-browser tests
and remains unwired from the product. **Live conversation is not complete or
validated.**
No paid API calls have been made.

### Latest milestone: adapter validation with injected browser fakes

Added `components/voice/openai-realtime-transport.test.mjs` using the existing
Node test runner and the adapter's existing `RealtimePlatform` injection point.
Its fetch, microphone, peer, data channel, media element and tracks are fakes;
no browser device or network provider is used. Tests exercise the real adapter
and controller together, plus direct adapter teardown.

The 45 focused tests cover SDP connection and readiness, unsupported APIs,
permission denial, late permission grants/denials, startup timeout, handshake
failures, playback readiness, generation versus drain, automatic speech versus
manual/text interruption, pending-response cancellation, history acknowledgement
ordering, stale/duplicate events, rapid session replacement, playback errors,
and listener/track/timer cleanup.

Tests exposed and fixed these defects in the drafted adapter:

- End during a synchronous microphone-status callback could still acquire a
  device or construct audio/peer resources. Startup now checks for closure after
  those callbacks. Already-closed adapters cannot restart acquisition.
- Unsupported direct connection left an abort listener installed. The capability
  check now shares the startup error-cleanup path.
- A late clear acknowledgement from a cancelled response could mute the next
  reply. Acknowledgements only mute their own current turn.
- Unexpected playback after a completed drain or reconciled cancellation could
  reuse the shared media track. The adapter now ends the session on that invalid
  sequence rather than risking stale audio or clearing a newer reply.
- Late audio metadata for a previously silent, reconciled response could issue
  a new session-wide clear. A completed reconciliation is now terminal for
  cancellation commands.

Automatic speech interruption is tested with **no duplicate client cancel/clear**;
it waits for the provider's cancellation/drain acknowledgement before creating
the next reply. Manual interruption tests invoke the shared controller method
used by the button and Escape, and require explicit cancel followed by output
clear when generation/audio are active. They also cover already-finished
generation with queued audio and responses created after cancellation. No DOM
button or keyboard event was exercised in this milestone.

Generated transcript text is preserved and marked interrupted; tests assert that
no exact heard prefix/audio offset or client transcript truncation is invented.
These assertions validate the adapter's use of provider-managed history events,
not the behavior of a real OpenAI session.

Only the adapter, its new test file, and this report were edited during this
milestone. Endpoint code, UI, controller contracts, renderer and dependencies
were preserved. The adapter files remain untracked; earlier uncommitted work and
checkpoint `35b64d3` are intact. No new commit was created.

### Previous milestone: local session endpoint

Finished the server endpoint integration and validation only. Added its tests to
`npm test` and bound `npm run dev` to `127.0.0.1`. Real HTTP checks exposed a
Next.js normalization mismatch: the internal Request URL uses `localhost` even
when the browser Host is `127.0.0.1`. The guard now accepts loopback aliases on
the same port while requiring Origin to match the actual Host exactly. A
regression test covers this case, wrong ports/origins, and nonlocal URLs.

Files edited in this resumed milestone: `package.json`,
`lib/voice/openai-session.ts`, `lib/voice/openai-session.test.mjs`, and this report.
Earlier changes were preserved. Temporary request-metadata diagnostics were
removed. No adapter/UI work, renderer edits, dependency changes or new commits
were added during this milestone.

### Complete versus partial

- **Complete:** provider-neutral controller, UI, typed fallback, deterministic
  `/system` fixture, and prior browser checks, checkpointed at
  `35b64d36fad3735ed525ada42ebcfa1f5cbdfff1`.
- **Complete, uncommitted:** provider-managed transcript contract in
  `voice-types.ts` / `voice-controller.ts` and its tests. Generated text retains
  an explicit alignment marker, interruption marks it without inventing a heard
  prefix, and automatic speech/manual/text interruption reasons stay distinct.
- **Complete, uncommitted:** `.env.example`, `app/api/voice/session/route.ts`,
  `lib/voice/openai-session.ts` and its tests. The route keeps the key on the
  server, denies production/nonlocal/cross-origin requests, caps request/response
  SDP, propagates aborts, times out, and returns sanitized errors without logging
  credentials or upstream bodies. Successful provider exchange is mocked only.
- **Implemented and validated with fakes, untracked:**
  `components/voice/openai-realtime-transport.ts` and its `.test.mjs` file. The
  adapter passes 45 focused tests. Real browser media, live transport behavior
  and audible output remain unverified.
- **Not yet done:** product factory wiring, live/remote-processing disclosure,
  generated-transcript UI labeling, OpenAI adapter browser mocks, and real
  microphone/speaker tests. `/` still uses the unavailable-provider path.

The source tree is intentionally unfinished beyond this bounded milestone.
There are no known failures in the covered server/controller/adapter tests.
Adapter event ordering, interruption and cleanup are verified only against
injected fakes. Browser autoplay, acoustic echo, provider timing and real audio
remain unverified. Do not describe them as working live behavior.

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
The local server session endpoint now exists, but the product does not call it.
There is no browser-recognition or speech-synthesis fallback presented as a model.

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
independent. Cancelled response events are rejected. Provider-managed generated transcripts
may include unplayed words and are explicitly distinguished from verified heard
text; they are never sent back as reconstructed provider history. Cancellation and history reconciliation failures end the session.

Normalized adapters announce speech-start before transcripts and speech-end
before response-start. Each utterance gets at most one response. Progress carries
cumulative heard text and monotonic played-audio milliseconds only for adapters
with verified alignment (the fake fixture). Provider-managed history omits those
fields and displays generated text marked interrupted when cut off. Unknown transcript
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

## Exact next action and setup

**Next bounded milestone: UI integration with non-paid browser checks.**

1. Pass `createOpenAIRealtimeTransport` to the existing `useSignalController` in
   `app/page.tsx`; keep the `/system` fixture on its fake factory and preserve the
   existing typed simulation when voice is inactive/unavailable.
2. Update `VoiceControls` with a clear OpenAI live-mode and remote-audio-processing
   disclosure visible before Start, plus usable unavailable/denied/error states.
   Update `VoiceTranscript` to label `alignment: "generated"`, particularly when
   interrupted; never imply the displayed text is an exact heard-word prefix.
3. Extend the existing browser smoke checks with injected media/peer and session
   responses. Block external/paid requests even if a key happens to exist locally.
   Exercise Start/End, actual button and Escape handlers, speech interruption,
   typed fallback, hidden-tab/route cleanup, reduced motion and narrow layout.
4. Update README/build-plan status and record these browser results separately
   from live audio validation. Do not change the endpoint or redesign the shell.

**Nothing is needed from John for mocked UI integration.** Before
later live testing, copy `.env.example` to `.env.local` only if `.env.local` does
not already exist, and set its single server-only entry locally:

```dotenv
OPENAI_API_KEY=your_project_api_key_here
```

Use an OpenAI API project with Realtime and input-transcription model access and
API billing/credits enabled. Never paste the key into chat, commit `.env.local`,
or use a `NEXT_PUBLIC_` credential. Do not create a paid session merely to check
configuration. Explicit authorization is still required for paid live testing.
The test servers in this milestone were launched with `OPENAI_API_KEY=` so no
configured key could be used.

The previous run verified these official references; this resume did not repeat
provider research:

- [WebRTC unified session flow](https://developers.openai.com/api/docs/guides/voice-webrtc):
  server exchanges SDP via `POST /v1/realtime/calls`; browser never receives the
  long-lived key. Saved config: `gpt-realtime-2.1`, voice `marin`, English,
  audio output, 512 output tokens and `gpt-4o-mini-transcribe` input transcription.
- [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations):
  provider-managed WebRTC history truncation for speech interruption; manual
  cancellation also clears output audio. Exact played-word alignment is not assumed.
- [Client events](https://developers.openai.com/api/reference/resources/realtime/client-events):
  `server_vad` uses `create_response: false`, `interrupt_response: true`. The saved
  adapter requests one reply per provider commit with utterance metadata, without
  a competing client silence timer.
- [Model access](https://developers.openai.com/api/docs/models/gpt-realtime-2.1),
  [API billing](https://platform.openai.com/account/billing/overview), and
  [project limits](https://platform.openai.com/settings/organization/limits).
  Account-specific access/billing has not been checked.

The session endpoint remains development-only. `npm run dev` binds loopback;
do not override it to expose the development server or put it behind a public
tunnel. A suitable authenticated access boundary is required before a future
public deployment; no deployment is authorized here.

## Verification

### September 13 adapter milestone — checks actually run

- Focused development command:
  `node --experimental-default-type=module --test --experimental-strip-types components/voice/openai-realtime-transport.test.mjs`.
  Initial tests reproduced the defects listed above; after fixes, **45 passed,
  0 failed**. Fetch and all media resources are injected fakes, including startup,
  cancellation, late permission and provider acknowledgement scenarios.
- Final regression `npm test`: **134 passed, 0 failed** (45 adapter + 89 existing
  signal/controller/expression/endpoint tests), run once after adapter fixes.
- `npm run lint`: passed.
- `npx tsc --noEmit --ignoreDeprecations 6.0`: passed.
- `npm run build`: passed, with existing routes and the unchanged session endpoint.
- `git diff --check`: passed.
- `OPENAI_API_KEY= npm run dev -- --port 3101`: started on loopback; HTTP GET
  `/` and `/system` both returned 200. No session endpoint request was made.
  The test server was stopped after verification.

No known failures remain in these simulated adapter cases. This milestone did
not run browser automation, operate the actual button/Escape UI, acquire real
microphone audio, receive real WebRTC audio, validate acoustic echo suppression,
or measure cancellation/reply latency. Those limits remain even though all tests
pass. UI integration is still incomplete by design; there are no half-applied
UI edits. Existing work and checkpoint `35b64d3` were preserved, without commits,
credentials, paid calls, pushes, merges or deployments.

### September 13 resumed milestone — checks actually run

- `npm test`: **89 passed, 0 failed** (36 signal, 31 controller, 2 voice
  expression, 20 server endpoint tests). Provider fetches are injected mocks.
- `npm run lint`: passed.
- `npx tsc --noEmit --ignoreDeprecations 6.0`: passed; the existing TypeScript 6
  `baseUrl` deprecation workaround remains necessary and tsconfig is unchanged.
- `npm run build`: passed with `/api/voice/session` registered as a dynamic route.
- `git diff --check`: passed.
- `OPENAI_API_KEY= npm run dev -- --port 3101`: ran on `127.0.0.1`.
  The first launch conflicted with the prior task's dev server; its PID and
  project directory were verified before replacing it. The first endpoint HTTP
  check failed 403 because of Next's loopback URL normalization; fixed and covered
  by the new regression test. Subsequent checks passed.
- `OPENAI_API_KEY= node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3102`:
  ran the final production build locally.
- `node /tmp/signal-session-http-check.mjs`: passed seven local HTTP assertions:
  dev availability GET 200/not-configured, dev POST 503/not-configured,
  cross-origin POST 403, production GET/POST 403, and `/` plus `/system` 200.
  Both servers used an explicitly empty key. The temporary script is not a
  repository test dependency. Test servers were stopped after verification.

No browser automation or microphone test was run in this resumed milestone.
Prior Chrome results below apply to the neutral UI/fixture only. No key was
printed, no API session was created, and no paid validation was attempted.
The README/build-plan voice status still describes the earlier neutral slice;
this report is the current handoff until the later product-wiring milestone.

### Earlier provider-neutral milestone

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

Next task: wire the validated adapter into the existing product controller and
add honest live/transcript disclosures, using blocked-network browser mocks.
Authorized hardware testing follows in a separate step.
