# Conversational voice implementation

## Status and checkpoint

**Current status — September 13, 2026:** OpenAI Realtime over WebRTC is wired
into the product UI. The local-only session endpoint, provider-managed transcript
contract and adapter are checkpointed. Product controls and disclosure are
validated with simulated browser media, peer connections and provider events.
**Real microphone/audio conversation is not yet validated.** No paid API calls
have been made; no key is needed for the completed UI milestone.

### Latest milestone: product UI integration

Created local checkpoint **`29bd8d2`** before UI edits, containing the completed
endpoint, transcript contract, adapter, their tests, package scripts, secret-free
`.env.example` and this report. Explicit paths were staged; no secrets or
unrelated files were included. Existing checkpoint `35b64d3` and tag
`v0.2.0-pre-conversation` remain unchanged. UI milestone changes are included in
the local `feat: checkpoint OpenAI voice UI integration` commit.

Manual-test preparation: `.env.local` was absent and has been created from
`.env.example` without displaying its contents. It is ignored and untracked.
John will enter the key locally in VS Code. No server is listening on port 3000
at this preparation step; after configuration, start with plain `npm run dev`
(without the mocked-test empty-key override) at `http://127.0.0.1:3000`.
Completed validation below was reused; only diff/ignore/checkpoint checks were
performed during preparation. No live session or automated live test was run.

- `app/page.tsx` passes `createOpenAIRealtimeTransport` to the existing
  `useSignalController`. No adapter, endpoint, hook or renderer rewrite was needed.
  Typed simulation remains available when voice is inactive or unavailable;
  typed input during a connected conversation belongs to the live adapter.
- `VoiceControls.tsx` discloses microphone audio/text processing by OpenAI and
  AI-generated voice before Start, linked to the button for assistive technology.
  Connecting, unavailable, denied permission and error states are distinct.
  Both the status and response heading wait for readiness before claiming live.
- Generated transcript rows explicitly say they may run ahead of audio; interrupted
  rows say they may include unplayed words. No exact heard prefix is invented.
  The fake fixture's known heard-text contract remains unchanged.
- `app/globals.css` adds only spacing below the disclosure; layout, renderer,
  motion, controller ownership and `/system` remain intact.
- `scripts/voice-browser-smoke.mjs` reuses native CDP/Chrome infrastructure.
  `scripts/voice-browser-fakes.mjs` installs media/peer/audio fakes before app code;
  these test hooks are never imported by the product. Session GET/POST responses
  are fulfilled in Chrome before reaching the server. Other API and external
  HTTP requests are blocked, so a configured server key cannot create a paid call.
- README and build plan now describe current capabilities and the first live test.

Browser validation exercises the actual Start/End and Interrupt buttons, actual
Escape keyboard events, simulated provider speech interruption and reconciliation,
late stale transcripts/clear acknowledgements, generated labels, permission denial,
permission arriving after End, failed SDP, lost connection, live typing, typed
fallback, simulation cancellation on Start, hidden-tab shutdown, active route
teardown, repeated remounts, the unchanged system fixture, narrow layout and reduced
motion. No adapter/controller integration defects were exposed. Existing missing
factory wiring and outdated UI copy were completed without expanding architecture.

### Previous milestone: adapter validation with injected browser fakes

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
were preserved. At that milestone the adapter files remained untracked and no
new commit was created. They are now included in checkpoint `29bd8d2`.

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
- **Complete, checkpointed at `29bd8d2`:** provider-managed transcript contract in
  `voice-types.ts` / `voice-controller.ts` and its tests. Generated text retains
  an explicit alignment marker, interruption marks it without inventing a heard
  prefix, and automatic speech/manual/text interruption reasons stay distinct.
- **Complete, checkpointed at `29bd8d2`:** `.env.example`, `app/api/voice/session/route.ts`,
  `lib/voice/openai-session.ts` and its tests. The route keeps the key on the
  server, denies production/nonlocal/cross-origin requests, caps request/response
  SDP, propagates aborts, times out, and returns sanitized errors without logging
  credentials or upstream bodies. Successful provider exchange is mocked only.
- **Implemented and validated with fakes, checkpointed at `29bd8d2`:**
  `components/voice/openai-realtime-transport.ts` and its `.test.mjs` file. The
  adapter passes 45 focused tests. Real browser media, live transport behavior
  and audible output remain unverified.
- **Complete, locally checkpointed UI milestone:** product factory wiring, disclosure,
  generated-transcript labels, browser fakes/checks and current documentation.
- **Not yet done:** authorized real microphone/speaker/provider testing.

No incomplete edits or known test failures remain in this bounded UI milestone.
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

At `/`, Start checks local configuration before requesting microphone permission,
then connects the OpenAI adapter. Missing configuration keeps the microphone off
and explains that typed input is still available. Connecting does not claim a
ready session. Typed input outside a voice session retains the local simulation.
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

**Next action: the first explicitly authorized real conversation on local hardware.**
No additional setup is needed to run mocked UI checks. For real testing:

1. Copy `.env.example` to `.env.local` only if `.env.local` does not already exist.
   Set the single server-only entry locally (never paste the key into chat):

   ```dotenv
   OPENAI_API_KEY=your_project_api_key_here
   ```

2. Use an OpenAI API project with API billing/credits enabled and access to the
   configured Realtime and input-transcription models listed below. Account access
   has not been checked. Never use `NEXT_PUBLIC_` credentials or commit `.env.local`.
3. After explicit authorization for paid testing, restart `npm run dev`, open
   `http://127.0.0.1:3000` in Chrome, and use a microphone and speakers/headphones.
   Keep the development server bound to loopback; no public exposure is authorized.

Shortest hands-on checklist (not yet executed):

- Read the disclosure, Start, allow the microphone and wait for **Ready to listen**.
  Ask “What is Signal?” and confirm an audible reply and generated transcript.
- Speak “Keep it brief” over the reply. Confirm old audio stops, the new utterance
  survives, and a follow-up “What did I ask you to change?” continues coherently.
- On separate replies, use **Interrupt**, then **Escape**. Confirm each stops audio;
  speak again and check that no stale response resumes. Interrupted generated text
  may contain unplayed words; it is not a heard-word record.
- End and confirm the browser microphone indicator turns off. Type once to confirm
  local fallback. Restart, hide the tab or navigate to `/system`, and confirm capture
  stops and requires another explicit Start.

Record browser/device, actual audible output, echo/cut-in behavior, continuity,
cleanup and observed delays in this report. Only investigate concrete live-test
failures. Do not infer live success from simulated validation. No paid testing
has been authorized in this milestone.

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

### September 13 UI milestone — checks actually run

- Focused `node --check` for both smoke scripts and ESLint on the edited TSX/MJS
  files: passed. No new dependencies were installed.
- `OPENAI_API_KEY= npm run dev -- --port 3101`: served `/` and `/system` on
  loopback. Initial sandbox attempts could not bind/connect (`EPERM`); the same
  local commands succeeded with the required execution permission. No server
  session requests occurred. The development server was stopped afterward.
- `SIGNAL_SMOKE_URL=http://127.0.0.1:3101 npm run test:browser -- --screenshots /tmp/signal-voice-ui`:
  passed on Chrome 152.0.7977.83, exit 0, no browser errors. All 13 session requests
  (8 GET, 5 POST) were fulfilled by CDP, never sent to the endpoint. All capture,
  media playback, peer and provider events were simulated. The actual product
  buttons, keyboard handlers, React/controller integration and client routes ran.
  Covered the scenarios listed in the latest milestone above and all existing
  fixture checks. Fake tracks/peers/channels/audio were released after teardown;
  repeated route remounts did not accumulate tracked document/canvas listeners.
- Desktop (1280×900) and narrow (375×812) screenshots inspected; narrow content
  had no horizontal overflow, Canvas DPR stayed at 2 and reduced-motion styles
  responded. The active generated/interrupted transcript also passed the narrow
  layout assertions. Screenshot artifacts are in `/tmp/signal-voice-ui`.
- Final regression `npm test`: **134 passed, 0 failed**, run once after UI edits.
- Final `npm run lint`: passed.
- Final `npm run build`: passed with `/`, `/system` and the existing session route.
- `npx tsc --noEmit --ignoreDeprecations 6.0`: passed. The existing TypeScript 6
  deprecation workaround is unchanged. Build-generated `next-env.d.ts` route-path
  churn was restored to its original value and is excluded from the UI diff.
- `git diff --check`: passed.

No incomplete UI edits or known validation failures remain. Browser fakes cannot
validate actual permission prompts, autoplay policy, RTP audio, acoustic echo,
provider-history semantics, conversational quality or latency. Those are the
remaining live-test limits. No paid calls, credential inspection/exposure, pushes,
merges or deployments occurred. Only the requested pre-UI checkpoint was committed.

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
At that point README/build-plan still described the neutral slice. Their status
has now been updated by the UI milestone above.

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

Next task: configure the server-only key locally and explicitly authorize the
short hardware conversation checklist above. No implementation restart is needed.
