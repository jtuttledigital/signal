# Signal: conversational voice integration

Prepared for Codex in VS Code · 12 September 2026

## Your task

Extend the existing Signal application with the smallest convincing real voice conversation: start a session, speak naturally, see Signal respond to input, hear a relevant spoken reply, interrupt by speaking, and continue without stale playback or lost context. Implement the feature in the existing repository, validate it, and report the result. Do not stop at a plan when local implementation is possible.

This document is a handoff, not evidence that the current local repository has been inspected. Treat the checkout and its AGENTS.md as authoritative. The project has progressed independently in VS Code; inspect before editing and preserve its current work.

## Product judgment

We should add a bounded voice slice now if the existing controller, lifecycle and visual baseline are stable. We do not need to finish every motion refinement, secondary-path experiment or color decision first. Real conversation will expose timing requirements that simulated states cannot.

Fix only concrete blockers first: broken baseline build, conflicting state ownership, stale async updates, lifecycle leaks, or controller logic that cannot cancel a turn. Identify pre-existing failures separately. Avoid a renderer rewrite, visual redesign, broad dependency update or unrelated cleanup.

The goal is interruptible conversation. Do not promise Sesame/Maya-level voice quality, cadence matching, emotional awareness or reliable full duplex on every device.

## 1. Inspect and checkpoint

Read AGENTS.md, package scripts, current Git status/diff, the relevant controller, event reducer, expression adapter, render intent, canvas lifecycle, and project direction documents. Run the existing relevant baseline checks before changing behavior.

Historically relevant locations, to verify rather than assume:

- `hooks/useSignalController.ts`
- `components/signal/SignalCanvas.tsx`
- `components/signal/signal-engine.ts`
- `components/signal/signal-events.ts`
- `components/signal/signal-expression.ts`
- `components/signal/signal-render-intent.ts`
- `components/signal/signal-secondary-path.ts`
- `app/page.tsx` and `app/system/page.tsx`
- README, build plan and motion-semantics documents

Git checkpoint procedure:

1. Inspect the actual repository root, branch, remotes, status, staged diff and unstaged diff. Do not print secrets or authenticated remote URLs.
2. Preserve existing changes and identify unrelated or sensitive files. Do not blindly stage everything. Make a local pre-voice checkpoint commit of understood project work when its scope is clear; do not fold in unrelated edits without clarification. If already clean, record the current full commit SHA.
3. Create a uniquely named local annotated `pre-voice-...` tag pointing to that checkpoint and a feature branch such as `feat/conversational-voice`, choosing a safe unique name if it already exists. Do not replace existing refs.
4. A local commit/tag is a recovery checkpoint, not an off-device backup. Recommend pushing the checkpoint branch/tag to the verified existing remote. Only push if John explicitly authorizes it in the session; this handoff does not authorize external writes. Do not block otherwise safe local implementation solely on the optional remote push.
5. Never force-push, discard a dirty worktree, auto-merge divergent history, or push main as a shortcut. If current edits cannot safely be separated, explain the exact overlap before proceeding.

No public deployment, merge, external account changes or modifications to the separate hosted Sites prototype are authorized by this handoff.

## 2. Preserve Signal's boundaries

Keep the established pipeline:

`observable runtime events → expression → render intent → renderer`

Voice transport and provider payloads belong outside SignalEngine. The renderer must remain a deterministic geometry/interpolation system. Normalize provider events before they enter Signal's semantic layer.

Preserve:

- One dominant primary path and restrained subordinate paths.
- Geometry before color; one coherent visual family.
- Earned and resolving complexity, with a recognizable quiet baseline.
- Existing pointer behavior, responsive sizing, DPR cap and reduced-motion support.
- Animation-rate values outside React render loops.
- No privileged reasoning, inferred emotion or invented cognitive-state semantics. Waiting for a response is an observable wait, not proof that a model is “thinking.”

Existing semantic names may differ from those below. Extend the current mapping rather than renaming all existing states to match this document.

## 3. Choose the smallest real conversation path

Inspect existing model/API integration and configured environment variable names without revealing secret values. Reuse a suitable configured provider if present. Prefer one provider adapter and the simplest browser streaming transport it officially supports, using WebRTC when appropriate.

Before provider-specific implementation, verify current official documentation for session creation, browser credentials, transport, audio formats, voice activity detection, interruption, cancellation and conversation-history reconciliation. Do not guess model IDs, SDK versions or event names from memory. Record the selected provider, model and documentation links in the repository.

If no provider has been selected or configured, complete the provider-neutral controller, deterministic fake transport, UI and tests. Then ask one focused question about the missing provider/setup. Do not silently substitute canned replies and call the live voice feature complete. Never ask John to paste a secret into chat; explain the local environment variable setup instead. A configured API can be wired without exercising paid calls automatically; obtain authorization if paid live testing has not already been granted.

Keep long-lived provider credentials on the server. Use short-lived browser credentials or the provider's documented secure session-establishment pattern. Do not put secrets in client bundles, NEXT_PUBLIC variables, logs or committed files. Reuse existing session-endpoint access controls; do not expose an unguarded cost-bearing endpoint in a public deployment. Supply a secret-free `.env.example` if needed.

### Separate prototype reference

A standalone private Sites prototype was created in ChatGPT. It uses browser recognition, browser speech synthesis and built-in replies. Its automated checks exercised a mocked browser, not real microphone behavior. It did not modify this repository.

Use that prototype only as an interaction reference if its source is actually available. Do not assume it can be imported or that it proves live duplex reliability. Browser recognition plus synthesis is an optional, explicitly labeled demo fallback; it is not equivalent to a streaming conversational model.

## 4. Implement a narrow voice layer

Use a small provider adapter with connect/start input, submit text if supported, interrupt/cancel and disconnect operations; expose normalized events. Adapt the exact API to the current codebase rather than creating an elaborate provider framework.

Separate session lifecycle from conversational turn state:

- Session: disconnected, connecting, connected, stopping, error.
- Turn: ready/listening, user speaking, awaiting reply, assistant speaking, interrupted, settling.

Maintain one authoritative controller. Track independent session and response identities so a late microphone grant, connection callback, transcript fragment or audio packet cannot revive an ended session or cancelled response. Deduplicate repeated provider events.

Essential behavior:

- Start only on an explicit user gesture; show connecting and microphone status.
- Handle denied permission, absent devices, unavailable APIs and connection errors without breaking typed input or Signal's baseline.
- Capture microphone audio with supported echo cancellation/noise suppression; do not assume those constraints are guarantees.
- Use the provider's supported end-of-turn detection first. Do not simultaneously submit a turn from competing client and server silence timers.
- Keep listening available during assistant playback where supported. Do not intentionally stop capture for the whole response and label that duplex.
- Render interim transcripts without committing them as final messages. Preserve final user utterances and avoid duplicate turns.
- Keep responses conversational and concise. Start with one language and one voice; do not add voice selectors or persona settings.
- Treat audible playback start/end separately from response generation start/end. Account for queued audio that continues after generation finishes.
- End-session, route unmount and cancelled startup must release tracks, peers, listeners, timers and audio resources. Follow the existing app's background policy; absent one, stop the prototype when hidden and require explicit restart.

### Interruption is the critical path

When genuine new user speech is detected during assistant output:

1. Stop/clear audible output promptly; do not wait for the final transcript.
2. Cancel the old response generation using the provider's supported mechanism. Confirm which actions the provider already performs automatically and avoid conflicting duplicate actions.
3. Invalidate that response's remaining async work and queued audio while keeping the live session valid.
4. Reconcile provider conversation history with what was actually heard. Truncate unplayed assistant audio/text using the documented provider mechanism, or verify that the transport does this automatically. Do not let unheard output become assumed shared context.
5. Preserve the new user utterance, return control to listening, and produce exactly one next reply.

Offer an always-available Stop speaking/Interrupt button and Escape while output is active or queued. Both must use the same cancellation path. A brief stop action must not necessarily disconnect the session.

Do not rely on a single microphone volume threshold as robust speech detection. Address playback echo and false triggers; test with headphones first, then laptop speakers. If hardware/browser limitations require push-to-talk or manual interruption, label the degraded mode clearly.

## 5. Connect events to motion

| Observable event | Expression intent |
| --- | --- |
| Connected, no active speech | Quiet available baseline |
| User speech / measured input energy | Listening geometry opens responsively |
| User turn ended, reply not yet audible | Restrained waiting transition; no reasoning claim |
| Assistant playback actually audible | Responding rhythm within the primary-path family |
| New speech interrupts output | Brief contraction or release toward listening, without a flash |
| Playback drained normally | Coherent settling back to the available baseline |
| Disconnect or error | Calm baseline plus a plain UI status |

Keep input and output energy distinct. Prefer actual audio measurements when available. If output motion is procedural because playback samples cannot be inspected, document it as event-driven motion rather than a measured waveform. Clamp/smooth input and preserve deterministic fixtures and reduced-motion behavior.

## 6. Keep the product surface small

Integrate with the current Signal shell rather than adding a second application. Include Start/End conversation, Interrupt, a compact status, typed fallback and a minimal session transcript if needed for testing. Make mic activity and live/demo mode explicit. Keep setup and diagnostics out of the main conversation surface.

No audio recording or persistent transcripts by default. Disclose the actual provider's remote processing without claiming the conversation stays entirely on-device. Do not add memory, tools, web search, wake words, background listening, avatars, multiple voices, cadence imitation or visual redesign in this pass.

## 7. Validate the handoff, not just the happy path

Use existing repository checks plus focused controller/adapter tests with a deterministic fake transport. Test:

- A normal utterance produces one response and returns to listening after audio drains.
- Interruption clears output and prevents stale response completion/audio from reappearing.
- The interrupting utterance is retained, and unheard assistant content is reconciled.
- Repeated interrupts and rapid Start/End/Start do not cross session identities.
- Late microphone permission, connection or provider events cannot reopen a stopped session.
- Permission denial, connection failure and unsupported APIs have usable fallbacks.
- React Strict Mode/remount and unmount do not duplicate listeners or leak capture.
- Voice disabled preserves the existing typed flow and visual baseline.

Then perform and document a real browser test when hardware, provider credentials and live-call authorization permit: speak, pause, hear a relevant reply, cut in mid-sentence, continue coherently, interrupt again, and end. Check headphones and speakers separately. Confirm the microphone indicator turns off. Check reduced motion, keyboard controls and a narrow viewport.

Measure rather than invent results: time from detected user speech to playback stop, and user turn end to first audible response. Separate speech-detection delay from cancellation delay. A useful initial local cancellation target is under 200 ms from the detection event, not a promise of total acoustic latency. Report observed values and environment if measured.

Passing mocks does not prove live voice works. If live testing is blocked, state exactly what passed and what remains unverified. Do not claim the feature is complete if only the fake/demo adapter is working.

## 8. Deliver a reviewable result

Report the baseline checkpoint SHA/tag and feature branch, whether any remote backup was actually performed, files changed, selected provider/transport, current live/demo capability, validation results and remaining limitations. Include concise local run/setup instructions with no secret values.

Update the relevant build-plan/README documentation. Leave a clear rollback route to the checkpoint without recommending destructive commands against a dirty tree. Do not merge, push or deploy unless separately authorized.

## Reference material

- [MDN: SpeechRecognition support and remote processing](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition)
- [MDN: Using the Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API)
- [WebRTC overview](https://webrtc.org/)

These explain browser capabilities, not a specific live model integration. Add the chosen provider's current official references during the repository audit.
