import assert from "node:assert/strict";
import test from "node:test";

import { VoiceController } from "./voice-controller.ts";
import { FakeVoiceTransport } from "./fake-voice-transport.ts";

async function connected(t, options = {}) {
  const { providerHistory = false, ...controllerOptions } = options;
  const transport = new FakeVoiceTransport();
  if (providerHistory) transport.historyReconciliation = "provider";
  const controller = new VoiceController(() => transport, { settleMs: 100, ...controllerOptions });
  t.after(() => controller.dispose());
  const start = controller.start();
  assert.equal(controller.getSnapshot().session, "connecting");
  assert.equal(controller.getSnapshot().microphone, "requesting");
  transport.grantMicrophone();
  transport.completeConnection();
  await start;
  assert.equal(controller.getSnapshot().session, "connected");
  assert.equal(controller.getSnapshot().mode, "test");
  return { controller, transport };
}

function userTurn(transport, utteranceId, text = "Hello") {
  transport.emit({ type: "speech-start", utteranceId });
  transport.emit({ type: "user-transcript", utteranceId, text, final: true });
  transport.emit({ type: "speech-end", utteranceId });
}

function speaking(transport, utteranceId = "u1", responseId = "r1") {
  userTurn(transport, utteranceId);
  transport.emit({ type: "response-start", utteranceId, responseId });
  transport.emit({ type: "response-text", responseId, text: "Hello there. This part has not been heard." });
  transport.emit({ type: "playback-start", responseId });
  transport.emit({ type: "playback-progress", responseId, heardText: "Hello there.", audioEndMs: 640 });
}

test("unconfigured voice requests no resources and leaves typed fallback available", async () => {
  const controller = new VoiceController();
  const snapshot = controller.getSnapshot();
  assert.strictEqual(controller.getSnapshot(), snapshot);
  assert.equal(snapshot.mode, "unavailable");
  assert.equal(snapshot.microphone, "off");
  await controller.start();
  assert.equal(controller.getSnapshot().error, "not-configured");
  assert.equal(controller.getSnapshot().microphone, "off");
  assert.equal(controller.submitText("Hello"), false);
  controller.dispose();
});

test("one utterance yields one response; generation done waits for actual audio drain", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { controller, transport } = await connected(t);
  userTurn(transport, "u1");
  assert.equal(controller.getSnapshot().turn, "awaiting-reply");
  transport.emit({ type: "response-start", utteranceId: "u1", responseId: "r1" });
  transport.emit({ type: "response-complete", responseId: "r1" });
  t.mock.timers.tick(1_000);
  assert.equal(controller.getSnapshot().turn, "awaiting-reply");
  assert.equal(controller.getSnapshot().canInterrupt, true);
  transport.emit({ type: "playback-start", responseId: "r1" });
  assert.equal(controller.getSnapshot().turn, "assistant-speaking");
  transport.emit({ type: "playback-end", audioEndMs: 2000, responseId: "r1", heardText: "Hi." });
  assert.equal(controller.getSnapshot().turn, "settling");
  t.mock.timers.tick(100);
  assert.equal(controller.getSnapshot().turn, "listening");
  assert.equal(controller.getSnapshot().microphone, "on");
  transport.emit({ type: "response-start", utteranceId: "u1", responseId: "duplicate-reply" });
  transport.emit({ type: "playback-start", responseId: "duplicate-reply" });
  assert.equal(controller.getSnapshot().turn, "listening");
  assert.deepEqual(controller.getSnapshot().transcript.map(({ role, text }) => ({ role, text })), [
    { role: "user", text: "Hello" }, { role: "assistant", text: "Hi." },
  ]);
});

test("audio drain before generation completion also waits for both boundaries", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  transport.emit({ type: "playback-end", audioEndMs: 2000, responseId: "r1", heardText: "Hello there." });
  assert.equal(controller.getSnapshot().turn, "awaiting-reply");
  transport.emit({ type: "response-complete", responseId: "r1" });
  assert.equal(controller.getSnapshot().turn, "settling");
});

test("interrupt after audio drain reconciles the final played offset, not an older progress offset", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  transport.emit({ type: "playback-end", audioEndMs: 2000, responseId: "r1", heardText: "Hello there. Finished." });
  controller.interrupt();
  assert.equal(transport.interruptions[0].audioEndMs, 2000);
  assert.equal(transport.interruptions[0].heardText, "Hello there. Finished.");
});

test("speech interruption clears output synchronously and reconciles only heard content", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  assert.equal(transport.outputActive, true);
  transport.emit({ type: "speech-start", utteranceId: "u2" });
  // No promise or final transcript needed to stop the currently audible reply.
  assert.equal(transport.outputActive, false);
  assert.equal(transport.outputClearCount, 1);
  assert.equal(transport.generationCancelCount, 1);
  assert.equal(transport.microphoneActive, true);
  assert.equal(controller.getSnapshot().turn, "user-speaking");
  assert.deepEqual(transport.reconciliations, [{ utteranceId: "u1", responseId: "r1", reason: "speech", heardText: "Hello there.", audioEndMs: 640 }]);
  assert.deepEqual(controller.getSnapshot().transcript.at(-1), { id: "assistant:r1", role: "assistant", text: "Hello there.", interrupted: true });

  transport.emitLate({ type: "response-text", responseId: "r1", text: "Stale content" });
  transport.emitLate({ type: "response-complete", responseId: "r1" });
  transport.emitLate({ type: "playback-start", responseId: "r1" });
  transport.emitLate({ type: "playback-end", audioEndMs: 2000, responseId: "r1", heardText: "Unheard stale content" });
  assert.equal(controller.getSnapshot().turn, "user-speaking");
  assert.equal(transport.outputActive, false);

  transport.emit({ type: "user-transcript", utteranceId: "u2", text: "Wait, explain that.", final: true });
  transport.emit({ type: "speech-end", utteranceId: "u2" });
  transport.emit({ type: "response-start", utteranceId: "u2", responseId: "r2" });
  transport.emit({ type: "playback-start", responseId: "r2" });
  transport.emit({ type: "response-complete", responseId: "r2" });
  transport.emit({ type: "playback-end", audioEndMs: 2000, responseId: "r2", heardText: "Of course." });
  assert.equal(controller.getSnapshot().turn, "settling");
  assert.deepEqual(controller.getSnapshot().transcript.map((message) => message.text), ["Hello", "Hello there.", "Wait, explain that.", "Of course."]);
});

test("repeated manual interrupts are idempotent and queued unheard text is excluded", async (t) => {
  const { controller, transport } = await connected(t);
  userTurn(transport, "u1");
  transport.emit({ type: "response-start", utteranceId: "u1", responseId: "r1" });
  transport.emit({ type: "response-text", responseId: "r1", text: "Never heard" });
  transport.emit({ type: "response-complete", responseId: "r1" });
  controller.interrupt();
  controller.interrupt();
  controller.interrupt();
  assert.equal(controller.getSnapshot().session, "connected");
  assert.equal(transport.outputClearCount, 1);
  assert.equal(transport.reconciliations[0].heardText, "");
  assert.equal(transport.reconciliations[0].reason, "manual");
  assert.equal(controller.getSnapshot().transcript.length, 1);
});

test("manual interruption before response identity exists cancels that utterance's reply", async (t) => {
  const { controller, transport } = await connected(t);
  userTurn(transport, "u1");
  controller.interrupt();
  transport.emitLate({ type: "response-start", utteranceId: "u1", responseId: "r1" });
  transport.emitLate({ type: "playback-start", responseId: "r1" });
  assert.equal(controller.getSnapshot().turn, "interrupted");
  assert.equal(transport.interruptions[0].responseId, null);
  assert.equal(controller.getSnapshot().canInterrupt, false);
});

test("late final user transcripts are retained without erasing newer interim speech", async (t) => {
  const { controller, transport } = await connected(t);
  transport.emit({ type: "speech-start", utteranceId: "u1" });
  transport.emit({ type: "user-transcript", utteranceId: "u1", text: "First inter", final: false });
  assert.equal(controller.getSnapshot().transcript.length, 0);
  transport.emit({ type: "speech-end", utteranceId: "u1" });
  transport.emit({ type: "response-start", utteranceId: "u1", responseId: "r1" });
  transport.emit({ type: "playback-start", responseId: "r1" });
  transport.emit({ type: "speech-start", utteranceId: "u2" });
  transport.emit({ type: "user-transcript", utteranceId: "u2", text: "Second inter", final: false });
  transport.emit({ type: "user-transcript", utteranceId: "u1", text: "First final", final: true });
  assert.equal(controller.getSnapshot().interimUser, "Second inter");
  assert.equal(controller.getSnapshot().turn, "user-speaking");
  transport.emit({ type: "user-transcript", utteranceId: "u1", text: "Duplicate changed final", final: true });
  transport.emit({ type: "user-transcript", utteranceId: "u2", text: "Second final", final: true });
  assert.deepEqual(controller.getSnapshot().transcript.map((message) => message.text), ["First final", "Second final"]);
  assert.equal(controller.getSnapshot().interimUser, "");
});

test("late final input is inserted before its already heard assistant response", async (t) => {
  const { controller, transport } = await connected(t);
  transport.emit({ type: "speech-start", utteranceId: "u1" });
  transport.emit({ type: "speech-end", utteranceId: "u1" });
  transport.emit({ type: "response-start", utteranceId: "u1", responseId: "r1" });
  transport.emit({ type: "playback-start", responseId: "r1" });
  transport.emit({ type: "playback-progress", responseId: "r1", heardText: "First reply", audioEndMs: 300 });
  userTurn(transport, "u2", "Second input");
  transport.emit({ type: "user-transcript", utteranceId: "u1", text: "First input", final: true });
  assert.deepEqual(controller.getSnapshot().transcript.map((message) => message.text), ["First input", "First reply", "Second input"]);
});

test("unannounced transcripts cannot hijack output and replies require an ended utterance", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  const snapshot = controller.getSnapshot();
  transport.emit({ type: "user-transcript", utteranceId: "unknown", text: "Late unknown transcript", final: true });
  assert.strictEqual(controller.getSnapshot(), snapshot);
  assert.equal(transport.outputClearCount, 0);
  transport.emit({ type: "speech-start", utteranceId: "u2" });
  transport.emit({ type: "response-start", utteranceId: "u2", responseId: "too-early" });
  transport.emit({ type: "playback-start", responseId: "too-early" });
  assert.equal(controller.getSnapshot().turn, "user-speaking");
  transport.emit({ type: "speech-end", utteranceId: "u2" });
  transport.emit({ type: "response-start", utteranceId: "u2", responseId: "r2" });
  transport.emit({ type: "playback-start", responseId: "r2" });
  assert.equal(controller.getSnapshot().turn, "assistant-speaking");
});

test("event and semantic identity deduplication cannot repeat turns or interruption", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  transport.emit({ eventId: "speech-2", type: "speech-start", utteranceId: "u2" });
  transport.emit({ eventId: "speech-2", type: "speech-start", utteranceId: "u2" });
  transport.emit({ type: "speech-start", utteranceId: "u2" });
  transport.emit({ type: "user-transcript", utteranceId: "u2", text: "Second", final: true });
  transport.emit({ type: "speech-end", utteranceId: "u2" });
  transport.emit({ type: "response-start", utteranceId: "u2", responseId: "r2" });
  transport.emit({ type: "playback-start", responseId: "r2" });
  transport.emit({ type: "speech-start", utteranceId: "u1" });
  transport.emit({ type: "speech-end", utteranceId: "u1" });
  assert.equal(transport.interruptions.length, 1);
  assert.equal(controller.getSnapshot().turn, "assistant-speaking");
});

test("rapid Start/End/Start rejects old callbacks and releases late microphone acquisition", async (t) => {
  const transports = [];
  const controller = new VoiceController(() => { const transport = new FakeVoiceTransport(); transports.push(transport); return transport; });
  t.after(() => controller.dispose());
  const firstStart = controller.start();
  void controller.start();
  const firstId = controller.getSnapshot().sessionId;
  assert.equal(transports.length, 1);
  controller.end();
  await firstStart;
  assert.equal(transports[0].listenerCount, 0);
  const nextStart = controller.start();
  transports[1].grantMicrophone();
  transports[1].completeConnection();
  await nextStart;
  const currentSnapshot = controller.getSnapshot();
  assert.ok(currentSnapshot.sessionId > firstId);
  transports[0].grantMicrophone();
  transports[0].completeConnection();
  transports[0].emitLate({ type: "connected" });
  transports[0].emitLate({ type: "microphone", state: "on" });
  transports[0].emitLate({ type: "error", code: "connection" });
  transports[0].emitLate({ type: "speech-start", utteranceId: "old-input" });
  assert.strictEqual(controller.getSnapshot(), currentSnapshot);
  assert.equal(transports[0].acquiredTrackCount, 1);
  assert.equal(transports[0].releasedTrackCount, 1);
  assert.equal(transports[0].microphoneActive, false);
  assert.equal(transports[1].microphoneActive, true);
});

test("cancellation failure clears output then fails closed and cannot revive", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  transport.failInterrupt = true;
  controller.interrupt();
  assert.equal(transport.outputActive, false);
  await Promise.resolve();
  assert.equal(controller.getSnapshot().session, "error");
  assert.equal(controller.getSnapshot().microphone, "off");
  assert.equal(transport.microphoneActive, false);
  assert.equal(transport.listenerCount, 0);
  transport.emitLate({ type: "connected" });
  transport.emitLate({ type: "playback-start", responseId: "r1" });
  assert.equal(controller.getSnapshot().session, "error");
});

test("an old cancellation failure cannot close a newly started session", async (t) => {
  const transports = [];
  const controller = new VoiceController(() => { const transport = new FakeVoiceTransport(); transports.push(transport); return transport; });
  t.after(() => controller.dispose());
  const start = controller.start();
  transports[0].completeConnection();
  await start;
  speaking(transports[0]);
  transports[0].failInterrupt = true;
  controller.interrupt();
  controller.end();
  const restart = controller.start();
  transports[1].completeConnection();
  await restart;
  assert.equal(controller.getSnapshot().session, "connected");
});

for (const code of ["not-configured", "permission-denied", "no-device", "unsupported", "connection"]) {
  test(`${code} during startup releases resources and remains restartable`, async () => {
    const transport = new FakeVoiceTransport();
    const controller = new VoiceController(() => transport);
    const start = controller.start();
    transport.failConnection(code);
    await start;
    assert.equal(controller.getSnapshot().error, code);
    assert.equal(controller.getSnapshot().session, "error");
    assert.equal(controller.getSnapshot().microphone, "off");
    assert.equal(controller.submitText("Fallback"), false);
    assert.equal(transport.listenerCount, 0);
    controller.end();
    assert.equal(controller.getSnapshot().session, "disconnected");
  });
}

test("typed submission interrupts output and preserves exactly one final user message", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  assert.equal(controller.submitText("   "), false);
  assert.equal(controller.submitText("  A typed follow-up  "), true);
  assert.equal(transport.outputActive, false);
  assert.equal(controller.getSnapshot().turn, "awaiting-reply");
  assert.equal(transport.interruptions[0].reason, "text");
  assert.equal(transport.submissions.length, 1);
  const { utteranceId, text } = transport.submissions[0];
  assert.equal(text, "A typed follow-up");
  transport.emit({ type: "user-transcript", utteranceId, text, final: true });
  transport.emit({ type: "response-start", utteranceId, responseId: "r2" });
  transport.emit({ type: "playback-start", responseId: "r2" });
  assert.equal(controller.getSnapshot().turn, "assistant-speaking");
  assert.equal(controller.getSnapshot().transcript.filter((message) => message.text === text).length, 1);
});

test("a cancelled typed submission's late rejection cannot disconnect the newer utterance", async (t) => {
  const { controller, transport } = await connected(t);
  let rejectOld;
  transport.submitText = () => new Promise((_resolve, reject) => { rejectOld = reject; });
  assert.equal(controller.submitText("Old typed input"), true);
  userTurn(transport, "u2", "New spoken input");
  rejectOld(new Error("Late failure for cancelled typed input"));
  await Promise.resolve();
  assert.equal(controller.getSnapshot().session, "connected");
  assert.equal(controller.getSnapshot().turn, "awaiting-reply");
});

test("synchronous startup cancellation by an observer cannot acquire a transport afterward", async () => {
  let factoryCalls = 0;
  const controller = new VoiceController(() => { ++factoryCalls; return new FakeVoiceTransport(); });
  controller.subscribe(() => { if (controller.getSnapshot().session === "connecting") controller.end(); });
  await controller.start();
  assert.equal(factoryCalls, 0);
  assert.equal(controller.getSnapshot().session, "disconnected");
  assert.equal(controller.getSnapshot().microphone, "off");
  controller.dispose();
});

test("subscription cleanup and repeated mount-style end/start do not leak capture or timers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const transports = [];
  const controller = new VoiceController(() => { const transport = new FakeVoiceTransport(); transports.push(transport); return transport; });
  let updates = 0;
  const unsubscribe = controller.subscribe(() => { ++updates; });
  const start = controller.start();
  transports[0].grantMicrophone();
  transports[0].completeConnection();
  await start;
  speaking(transports[0]);
  controller.interrupt();
  controller.end();
  unsubscribe();
  const priorUpdates = updates;
  const disconnected = controller.getSnapshot();
  t.mock.timers.tick(10_000);
  assert.strictEqual(controller.getSnapshot(), disconnected);
  assert.equal(transports[0].releasedTrackCount, 1);
  assert.equal(transports[0].listenerCount, 0);
  const restart = controller.start();
  transports[1].completeConnection();
  await restart;
  assert.equal(updates, priorUpdates);
  assert.equal(transports[1].connectCalls, 1);
  controller.dispose();
  assert.equal(transports[1].listenerCount, 0);
});

test("transcripts are bounded while retained identities reject replay of older turns", async (t) => {
  const { controller, transport } = await connected(t);
  for (let index = 0; index < 110; ++index) userTurn(transport, `u${index}`, `Message ${index}`);
  assert.equal(controller.getSnapshot().transcript.length, 100);
  assert.equal(controller.getSnapshot().transcript[0].text, "Message 10");
  transport.emit({ type: "user-transcript", utteranceId: "u0", text: "Replayed", final: true });
  assert.equal(controller.getSnapshot().transcript.length, 100);
  assert.equal(controller.getSnapshot().transcript.some((message) => message.text === "Replayed"), false);
});

test("bounded session guard closes the session instead of forgetting stale event identities", async (t) => {
  const { controller, transport } = await connected(t);
  for (let index = 0; index < 8_200; ++index) transport.emit({ type: "microphone", state: "on" });
  assert.equal(controller.getSnapshot().session, "error");
  assert.equal(controller.getSnapshot().microphone, "off");
  assert.equal(transport.listenerCount, 0);
});

for (const reason of ["speech", "manual", "text"]) {
  test(`provider-managed ${reason} interruption retains generated text without inventing heard alignment`, async (t) => {
    const { controller, transport } = await connected(t, { providerHistory: true });
    userTurn(transport, "u1");
    transport.emit({ type: "response-start", utteranceId: "u1", responseId: "r1" });
    const text = "Some of this generated response may never have been heard.";
    transport.emit({ type: "response-text", responseId: "r1", text });
    transport.emit({ type: "playback-start", responseId: "r1" });
    assert.deepEqual(controller.getSnapshot().transcript.at(-1), {
      id: "assistant:r1", role: "assistant", text, alignment: "generated",
    });

    if (reason === "speech") transport.emit({ type: "speech-start", utteranceId: "u2" });
    else if (reason === "text") assert.equal(controller.submitText("Let me clarify."), true);
    else controller.interrupt();

    assert.equal(transport.outputActive, false);
    assert.deepEqual(transport.interruptions, [{ utteranceId: "u1", responseId: "r1", reason }]);
    assert.deepEqual(controller.getSnapshot().transcript.find((message) => message.id === "assistant:r1"), {
      id: "assistant:r1", role: "assistant", text, alignment: "generated", interrupted: true,
    });
    const snapshot = controller.getSnapshot();
    transport.emitLate({ type: "response-text", responseId: "r1", text: "Stale generated text" });
    transport.emitLate({ type: "playback-start", responseId: "r1" });
    transport.emitLate({ type: "playback-end", responseId: "r1" });
    transport.emitLate({ type: "response-complete", responseId: "r1" });
    assert.strictEqual(controller.getSnapshot(), snapshot);
  });
}

test("provider-managed playback completion needs no heard prefix or guessed audio offset", async (t) => {
  const { controller, transport } = await connected(t, { providerHistory: true });
  userTurn(transport, "u1");
  transport.emit({ type: "response-start", utteranceId: "u1", responseId: "r1" });
  transport.emit({ type: "response-text", responseId: "r1", text: "A complete generated response." });
  transport.emit({ type: "playback-start", responseId: "r1" });
  transport.emit({ type: "response-complete", responseId: "r1" });
  assert.equal(controller.getSnapshot().turn, "assistant-speaking");
  transport.emit({ type: "playback-end", responseId: "r1" });
  assert.equal(controller.getSnapshot().turn, "settling");
  assert.deepEqual(controller.getSnapshot().transcript.at(-1), {
    id: "assistant:r1", role: "assistant", text: "A complete generated response.", alignment: "generated",
  });
});

test("aligned transports still require valid monotonic playback offsets and verified heard text", async (t) => {
  const { controller, transport } = await connected(t);
  speaking(transport);
  transport.emit({ type: "response-complete", responseId: "r1" });
  const snapshot = controller.getSnapshot();
  for (const fields of [{}, { audioEndMs: 900 }, { heardText: "Unknown" }, { audioEndMs: 600, heardText: "Regressed" }, { audioEndMs: Number.NaN, heardText: "Invalid" }]) {
    transport.emit({ type: "playback-end", responseId: "r1", ...fields });
    assert.strictEqual(controller.getSnapshot(), snapshot);
  }
  transport.emit({ type: "playback-end", responseId: "r1", heardText: "Hello there. Finished.", audioEndMs: 1_000 });
  assert.equal(controller.getSnapshot().turn, "settling");
  assert.equal(controller.getSnapshot().transcript.at(-1).text, "Hello there. Finished.");
  assert.equal(controller.getSnapshot().transcript.at(-1).alignment, undefined);
});

test("ending a provider-managed response marks the displayed generated transcript interrupted", async (t) => {
  const { controller, transport } = await connected(t, { providerHistory: true });
  userTurn(transport, "u1");
  transport.emit({ type: "response-start", utteranceId: "u1", responseId: "r1" });
  transport.emit({ type: "response-text", responseId: "r1", text: "Generated before End." });
  controller.end();
  assert.deepEqual(controller.getSnapshot().transcript.at(-1), {
    id: "assistant:r1", role: "assistant", text: "Generated before End.", alignment: "generated", interrupted: true,
  });
});
