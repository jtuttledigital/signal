import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { OpenAIRealtimeTransport } from "./openai-realtime-transport.ts";
import { VoiceController } from "./voice-controller.ts";

const flush = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
class Target extends EventTarget {
  event(type, fields = {}) {
    const event = new Event(type);
    for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
    this.dispatchEvent(event);
  }
}
class Track extends Target {
  stops = 0;
  enabled = true;
  readyState = "live";
  stop() { this.stops++; this.readyState = "ended"; }
}
class Stream {
  constructor(tracks = [new Track()]) { this.tracks = tracks; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks; }
}
class Channel extends Target {
  readyState = "connecting";
  sent = [];
  closes = 0;
  send(value) { assert.equal(this.readyState, "open"); this.sent.push(JSON.parse(value)); }
  close() { this.closes++; this.readyState = "closed"; this.event("close"); }
}
class Peer extends Target {
  connectionState = "new";
  channel = new Channel();
  closes = 0;
  tracks = [];
  offers = 0;
  async createOffer() { this.offers++; return { type: "offer", sdp: "fake-offer" }; }
  async setLocalDescription(value) { this.localDescription = value; }
  async setRemoteDescription(value) { this.remoteDescription = value; }
  addTrack(track, stream) { this.tracks.push({ track, stream }); }
  createDataChannel(label) { this.label = label; return this.channel; }
  close() { this.closes++; this.connectionState = "closed"; this.event("connectionstatechange"); }
}
class Audio extends Target {
  muted = false;
  paused = true;
  srcObject = null;
  plays = 0;
  pauses = 0;
  removes = 0;
  attributes = {};
  setAttribute(key, value) { this.attributes[key] = value; }
  async play() { this.plays++; this.paused = false; }
  pause() { this.pauses++; this.paused = true; }
  remove() { this.removes++; }
}

function harness(t, overrides = {}) {
  const peer = new Peer(), audio = new Audio(), input = new Stream(), output = new Stream();
  const calls = [], events = [];
  let permissions = 0, peers = 0, audios = 0, serverEvent = 0;
  const platform = {
    supported: () => true,
    fetch: async (url, options) => {
      assert.equal(url, "/api/voice/session", "Only the injected local handshake is reachable");
      calls.push({ url, options });
      return options.method === "POST"
        ? new Response("fake-answer", { headers: { "content-type": "application/sdp" } })
        : Response.json({ available: true });
    },
    createPeer: () => { peers++; return peer; },
    createAudio: () => { audios++; return audio; },
    getUserMedia: async (constraints) => { permissions++; h.constraints = constraints; return input; },
    ...overrides,
  };
  const transport = new OpenAIRealtimeTransport(platform);
  const originalConnect = transport.connect.bind(transport);
  transport.connect = ({ signal, onEvent }) => {
    h.signal = signal;
    return originalConnect({ signal, onEvent: (event) => { events.push(event); onEvent(event); h.observe?.(event); } });
  };
  const controller = new VoiceController(() => transport);
  const h = {
    peer, audio, input, output, transport, controller, calls, events, platform,
    get permissions() { return permissions; }, get peers() { return peers; }, get audios() { return audios; },
    commands: (type) => peer.channel.sent.filter((event) => event.type === type),
    server: (event) => peer.channel.event("message", { data: JSON.stringify({ event_id: `server_${++serverEvent}`, ...event }) }),
    async ready() {
      const start = controller.start();
      await flush();
      assert.ok(peer.remoteDescription, "SDP answer applied before ready");
      h.open();
      await start;
      assert.equal(controller.getSnapshot().session, "connected");
    },
    open() {
      peer.channel.readyState = "open";
      peer.channel.event("open");
      peer.connectionState = "connected";
      peer.event("connectionstatechange");
      h.server({ type: "session.created" });
    },
    media() {
      peer.event("track", { track: output.getTracks()[0], streams: [output] });
      audio.event("playing");
    },
    async utterance(id) {
      h.server({ type: "input_audio_buffer.speech_started", item_id: id });
      h.server({ type: "input_audio_buffer.speech_stopped", item_id: id });
      h.server({ type: "input_audio_buffer.committed", item_id: id });
      await flush();
    },
    response(id, responseId) {
      h.server({ type: "response.created", response: { id: responseId, metadata: { signal_utterance_id: id } } });
    },
    playback(responseId) {
      h.server({ type: "response.content_part.added", response_id: responseId, part: { type: "audio" } });
      h.server({ type: "response.output_audio_transcript.delta", response_id: responseId, delta: "A generated reply with possibly unplayed words." });
      h.server({ type: "output_audio_buffer.started", response_id: responseId });
    },
    done(responseId, status = "completed") {
      h.server({ type: "response.done", response: { id: responseId, status } });
    },
    async speaking(id = "u1", responseId = "r1") {
      await h.utterance(id); h.response(id, responseId); h.media(); h.playback(responseId);
      assert.equal(controller.getSnapshot().turn, "assistant-speaking");
      assert.equal(audio.muted, false);
    },
    assertReleased() {
      assert.equal(input.getTracks()[0]?.stops ?? 1, 1);
      assert.equal(peer.closes, peers ? 1 : 0);
      assert.equal(peer.channel.closes, peer.label ? 1 : 0);
      if (audios) { assert.equal(audio.srcObject, null); assert.equal(audio.paused, true); assert.equal(audio.removes, 1); }
      for (const [target, types] of [[peer, ["track", "connectionstatechange"]], [peer.channel, ["open", "message", "close", "error"]], [audio, ["playing", "error"]], [input.getTracks()[0], ["ended"]], [h.signal, ["abort"]]]) {
        if (target) for (const type of types) assert.equal(getEventListeners(target, type).length, 0, `Removed ${type} listener`);
      }
    },
  };
  t.after(() => controller.dispose());
  return h;
}

test("connect negotiates SDP using only injected APIs and waits for peer, channel and session readiness", async (t) => {
  const h = harness(t);
  const start = h.controller.start(); await flush();
  assert.equal(h.controller.getSnapshot().session, "connecting");
  assert.deepEqual(h.constraints, { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  assert.equal(h.peer.label, "oai-events");
  assert.deepEqual(h.peer.remoteDescription, { type: "answer", sdp: "fake-answer" });
  assert.equal(h.calls[1].options.body, "fake-offer");
  assert.equal(h.calls[1].options.headers.Authorization, undefined);
  h.peer.channel.readyState = "open"; h.peer.channel.event("open");
  h.server({ type: "session.created" });
  assert.equal(h.controller.getSnapshot().session, "connecting");
  h.peer.connectionState = "connected"; h.peer.event("connectionstatechange"); await start;
  assert.equal(h.events.filter((event) => event.type === "connected").length, 1);
  h.controller.end(); h.controller.end(); h.assertReleased();
  assert.ok(h.calls.every(({ options }) => options.signal.aborted));
});

test("normal turn requests one reply per commit and waits for media plus playback drain", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(t); await h.ready(); await h.utterance("u1");
  h.server({ type: "input_audio_buffer.committed", item_id: "u1" }); await flush();
  assert.equal(h.commands("response.create").length, 1);
  assert.equal(h.commands("input_audio_buffer.commit").length, 0);
  h.response("u1", "r1"); h.playback("r1");
  assert.equal(h.controller.getSnapshot().turn, "awaiting-reply");
  h.media(); assert.equal(h.controller.getSnapshot().turn, "assistant-speaking");
  h.done("r1"); t.mock.timers.tick(1000);
  assert.equal(h.controller.getSnapshot().turn, "assistant-speaking");
  h.server({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "My actual utterance" });
  h.server({ type: "output_audio_buffer.stopped", response_id: "r1" });
  assert.equal(h.controller.getSnapshot().turn, "settling");
  t.mock.timers.tick(900); assert.equal(h.controller.getSnapshot().turn, "listening");
  const messages = h.controller.getSnapshot().transcript;
  assert.equal(messages[0].role, "user"); assert.equal(messages[1].alignment, "generated");
  const ended = h.events.find((event) => event.type === "playback-end");
  assert.equal("heardText" in ended, false); assert.equal("audioEndMs" in ended, false);
});

test("automatic speech interruption mutes immediately, keeps capture and waits for provider reconciliation", async (t) => {
  const h = harness(t); await h.ready(); await h.speaking();
  h.server({ type: "input_audio_buffer.speech_started", item_id: "u2" });
  assert.equal(h.audio.muted, true); assert.equal(h.input.tracks[0].enabled, true); assert.equal(h.input.tracks[0].stops, 0);
  assert.equal(h.controller.getSnapshot().turn, "user-speaking");
  assert.equal(h.commands("response.cancel").length, 0); assert.equal(h.commands("output_audio_buffer.clear").length, 0);
  h.server({ type: "input_audio_buffer.speech_stopped", item_id: "u2" });
  h.server({ type: "input_audio_buffer.committed", item_id: "u2" });
  h.server({ type: "conversation.item.input_audio_transcription.completed", item_id: "u2", transcript: "Please continue briefly" });
  h.done("r1", "cancelled"); await flush(); assert.equal(h.commands("response.create").length, 1);
  h.server({ type: "output_audio_buffer.cleared", response_id: "r1" }); await flush();
  assert.equal(h.commands("response.create").length, 2);
  h.response("u2", "r2"); h.playback("r2");
  assert.equal(h.audio.muted, false);
  const old = h.controller.getSnapshot().transcript.find((message) => message.role === "assistant");
  assert.equal(old.interrupted, true); assert.equal(old.alignment, "generated");
  assert.equal(old.text, "A generated reply with possibly unplayed words.");
  assert.ok(h.controller.getSnapshot().transcript.some((message) => message.text === "Please continue briefly"));
  assert.equal(h.commands("conversation.item.truncate").length, 0);
  assert.equal(h.commands("input_audio_buffer.clear").length, 0);
});

for (const reason of ["manual", "text"]) test(`${reason} interruption sends cancel then clear, independently of automatic VAD`, async (t) => {
  const h = harness(t); await h.ready(); await h.speaking();
  if (reason === "manual") { h.controller.interrupt(); h.controller.interrupt(); }
  else h.controller.submitText("Change direction");
  assert.equal(h.audio.muted, true);
  assert.deepEqual(h.peer.channel.sent.slice(-2).map(({ type }) => type), ["response.cancel", "output_audio_buffer.clear"]);
  assert.equal(h.commands("response.cancel").length, 1); assert.equal(h.commands("output_audio_buffer.clear").length, 1);
  h.server({ type: "output_audio_buffer.cleared", response_id: "r1" }); await flush();
  assert.equal(h.commands("response.create").length, 1);
  h.done("r1", "cancelled"); await flush();
  if (reason === "text") {
    assert.equal(h.commands("response.create").length, 2);
    assert.equal(h.commands("conversation.item.create")[0].item.content[0].text, "Change direction");
  }
  assert.equal(h.input.tracks[0].stops, 0);
});

test("manual interruption after generation finished clears buffered audio without another cancel acknowledgement", async (t) => {
  const h = harness(t); await h.ready(); await h.speaking(); h.done("r1");
  h.controller.interrupt(); h.controller.submitText("Next");
  assert.equal(h.commands("response.cancel").length, 0); assert.equal(h.commands("output_audio_buffer.clear").length, 1);
  h.server({ type: "output_audio_buffer.cleared", response_id: "r1" }); await flush();
  assert.equal(h.commands("response.create").length, 2);
});

for (const reason of ["manual", "speech"]) test(`${reason} interrupt before response.created fences and explicitly cancels the late response`, async (t) => {
  const h = harness(t); await h.ready(); await h.utterance("u1");
  if (reason === "manual") h.controller.interrupt();
  await h.utterance("u2");
  assert.equal(h.commands("response.create").length, 1);
  h.response("u1", "r1");
  assert.equal(h.commands("response.cancel")[0].response_id, "r1");
  assert.equal(h.events.some((event) => event.type === "response-start" && event.responseId === "r1"), false);
  h.done("r1", "cancelled"); await flush();
  assert.equal(h.commands("response.create").length, 2);
  h.response("u2", "r2"); h.media(); h.playback("r2");
  assert.equal(h.controller.getSnapshot().turn, "assistant-speaking");
});

test("late old transcripts and repeated clearing cannot alter or mute the next response", async (t) => {
  const h = harness(t); await h.ready(); await h.speaking(); h.controller.interrupt();
  h.done("r1", "cancelled"); h.server({ type: "output_audio_buffer.cleared", response_id: "r1" });
  await h.utterance("u2"); h.response("u2", "r2"); h.playback("r2");
  const snapshot = h.controller.getSnapshot();
  h.server({ type: "response.output_audio_transcript.done", response_id: "r1", transcript: "Stale unheard text" });
  h.server({ type: "output_audio_buffer.cleared", response_id: "r1" });
  h.done("r1", "cancelled");
  assert.strictEqual(h.controller.getSnapshot(), snapshot);
  assert.equal(h.audio.muted, false);
});

test("a stale playback restart fails closed rather than reopening cancelled audio", async (t) => {
  const h = harness(t); await h.ready(); await h.speaking(); h.controller.interrupt();
  h.done("r1", "cancelled"); h.server({ type: "output_audio_buffer.cleared", response_id: "r1" });
  h.server({ type: "output_audio_buffer.started", response_id: "r1" });
  assert.equal(h.controller.getSnapshot().session, "error"); h.assertReleased();
});

test("late permission after End is released and cannot construct peers or request a session", async (t) => {
  const permission = deferred();
  const h = harness(t, { getUserMedia: () => permission.promise });
  const start = h.controller.start(); await flush(); h.controller.end();
  permission.resolve(h.input); await start;
  assert.equal(h.controller.getSnapshot().session, "disconnected");
  assert.equal(h.peers, 0); assert.equal(h.calls.length, 1); h.assertReleased();
});

for (const state of ["requesting", "on"]) test(`synchronous End at microphone ${state} cannot acquire later resources`, async (t) => {
  const h = harness(t);
  h.observe = (event) => { if (event.type === "microphone" && event.state === state) h.controller.end(); };
  await h.controller.start();
  assert.equal(h.permissions, state === "requesting" ? 0 : 1);
  assert.equal(h.peers, 0); assert.equal(h.audios, 0);
  if (state === "on") h.assertReleased();
});

for (const phase of ["availability", "SDP"]) test(`End during ${phase} ignores the late fetch result`, async (t) => {
  const pending = deferred(); const h = harness(t);
  const fetch = h.platform.fetch;
  h.platform.fetch = (url, options) => ((options.method === "POST") === (phase === "SDP")) ? pending.promise : fetch(url, options);
  const start = h.controller.start(); await flush(); h.controller.end();
  pending.resolve(phase === "SDP" ? new Response("late-answer") : Response.json({ available: true }));
  await start;
  assert.equal(h.controller.getSnapshot().session, "disconnected");
  assert.equal(h.peer.remoteDescription, undefined);
  if (phase === "availability") assert.equal(h.permissions, 0);
  else h.assertReleased();
});

for (const [name, error] of [["denied permission", "NotAllowedError"], ["absent device", "NotFoundError"]]) test(`${name} keeps typed fallback available without a peer`, async (t) => {
  const h = harness(t, { getUserMedia: async () => { throw new DOMException("Injected", error); } });
  await h.controller.start();
  assert.equal(h.controller.getSnapshot().error, error === "NotAllowedError" ? "permission-denied" : "no-device");
  assert.equal(h.controller.getSnapshot().microphone, "off"); assert.equal(h.peers, 0);
  assert.equal(getEventListeners(h.signal, "abort").length, 0);
});

test("unavailable configuration and unsupported browsers never capture or POST", async (t) => {
  for (const overrides of [{ supported: () => false }, { fetch: async () => Response.json({ available: false, reason: "not-configured" }) }]) {
    const h = harness(t, overrides); await h.controller.start();
    assert.equal(h.permissions, 0); assert.equal(h.peers, 0);
    assert.equal(h.controller.getSnapshot().session, "error");
    assert.equal(getEventListeners(h.signal, "abort").length, 0);
  }
});

test("unsupported direct adapter connection also releases its abort listener", async (t) => {
  const h = harness(t, { supported: () => false }); const abort = new AbortController();
  await assert.rejects(h.transport.connect({ signal: abort.signal, onEvent: () => {} }), { code: "unsupported" });
  assert.equal(getEventListeners(abort.signal, "abort").length, 0);
});

for (const phase of ["offer", "local-description", "remote-description", "session-POST"]) test(`failure in ${phase} releases acquired media and listeners`, async (t) => {
  const h = harness(t);
  const failure = async () => { throw new Error("Injected failure"); };
  if (phase === "offer") h.peer.createOffer = failure;
  if (phase === "local-description") h.peer.setLocalDescription = failure;
  if (phase === "remote-description") h.peer.setRemoteDescription = failure;
  if (phase === "session-POST") { const fetch = h.platform.fetch; h.platform.fetch = (url, options) => options.method === "POST" ? Response.json({ error: "provider-rejected" }, { status: 502 }) : fetch(url, options); }
  await h.controller.start(); assert.equal(h.controller.getSnapshot().session, "error"); h.assertReleased();
});

for (const failure of ["peer", "channel", "microphone", "audio"]) test(`${failure} failure ends the session and cleans up`, async (t) => {
  const h = harness(t); await h.ready(); h.media();
  if (failure === "peer") { h.peer.connectionState = "failed"; h.peer.event("connectionstatechange"); }
  if (failure === "channel") h.peer.channel.event("error");
  if (failure === "microphone") h.input.tracks[0].event("ended");
  if (failure === "audio") h.audio.event("error");
  assert.equal(h.controller.getSnapshot().session, "error"); h.assertReleased();
});

test("autoplay rejection is an error and never claims audible output", async (t) => {
  const h = harness(t); await h.ready();
  h.audio.play = async () => { throw new DOMException("Injected autoplay denial", "NotAllowedError"); };
  h.peer.event("track", { track: h.output.tracks[0], streams: [h.output] }); await flush();
  assert.equal(h.controller.getSnapshot().error, "playback");
  assert.equal(h.events.some((event) => event.type === "playback-start"), false); h.assertReleased();
});

test("startup and cancellation timeouts fail closed without timers reviving a session", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(t); const start = h.controller.start(); await flush();
  t.mock.timers.tick(30_000); await start;
  assert.equal(h.controller.getSnapshot().error, "connection"); h.assertReleased();
  const next = harness(t); await next.ready(); await next.speaking(); next.controller.interrupt();
  t.mock.timers.tick(10_000); await flush();
  assert.equal(next.controller.getSnapshot().session, "error"); next.assertReleased();
  const snapshot = next.controller.getSnapshot(); t.mock.timers.tick(60_000); await flush();
  assert.strictEqual(next.controller.getSnapshot(), snapshot);
});

test("End releases output tracks and stale media/provider callbacks cannot revive the session", async (t) => {
  const h = harness(t); await h.ready(); await h.speaking();
  const oldMessage = getEventListeners(h.peer.channel, "message")[0];
  const oldPlaying = getEventListeners(h.audio, "playing")[0];
  h.controller.end(); const snapshot = h.controller.getSnapshot(); h.assertReleased();
  assert.equal(h.output.tracks[0].stops, 1);
  oldMessage({ data: JSON.stringify({ type: "session.created", event_id: "late" }) }); oldPlaying();
  assert.strictEqual(h.controller.getSnapshot(), snapshot); assert.equal(h.audio.muted, true);
});

test("aborted or already-ended adapters cannot begin another acquisition", async (t) => {
  const first = harness(t); const abort = new AbortController(); abort.abort();
  await first.transport.connect({ signal: abort.signal, onEvent: () => {} });
  assert.equal(first.calls.length, 0); assert.equal(first.permissions, 0);
  const ended = harness(t); ended.transport.disconnect();
  const signal = new AbortController().signal;
  await ended.transport.connect({ signal, onEvent: () => {} });
  assert.equal(ended.calls.length, 0); assert.equal(ended.permissions, 0);
  assert.equal(getEventListeners(signal, "abort").length, 0);
});

test("Start/End/Start isolates a late permission grant from the connected replacement session", async (t) => {
  const permission = deferred();
  const first = harness(t, { getUserMedia: () => permission.promise });
  const second = harness(t); let index = 0;
  const controller = new VoiceController(() => [first.transport, second.transport][index++]);
  t.after(() => controller.dispose());
  const start1 = controller.start(); await flush(); controller.end();
  const start2 = controller.start(); await flush(); second.open(); await start2;
  const snapshot = controller.getSnapshot();
  permission.resolve(first.input); await start1;
  assert.strictEqual(controller.getSnapshot(), snapshot);
  assert.equal(snapshot.session, "connected");
  assert.equal(first.input.tracks[0].stops, 1); assert.equal(second.input.tracks[0].stops, 0);
  controller.end(); second.assertReleased();
});

test("permission denied after End does not turn the ended session into an error", async (t) => {
  const permission = deferred(); const h = harness(t, { getUserMedia: () => permission.promise });
  const start = h.controller.start(); await flush(); h.controller.end();
  const snapshot = h.controller.getSnapshot(); permission.reject(new DOMException("Injected denial", "NotAllowedError")); await start;
  assert.strictEqual(h.controller.getSnapshot(), snapshot); assert.equal(h.peers, 0);
});

test("permission granted after startup timeout is released without a session POST", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const permission = deferred(); const h = harness(t, { getUserMedia: () => permission.promise });
  const start = h.controller.start(); await flush(); t.mock.timers.tick(30_000);
  assert.equal(h.controller.getSnapshot().session, "error");
  permission.resolve(h.input); await start;
  assert.equal(h.calls.length, 1); assert.equal(h.peers, 0); h.assertReleased();
});

test("a non-audio response cancellation requires done but no nonexistent audio clear", async (t) => {
  const h = harness(t); await h.ready(); await h.utterance("u1"); h.response("u1", "r1");
  h.controller.interrupt(); h.controller.submitText("Next turn"); await flush();
  assert.equal(h.commands("response.cancel").length, 1); assert.equal(h.commands("output_audio_buffer.clear").length, 0);
  assert.equal(h.commands("response.create").length, 1);
  h.done("r1", "cancelled"); await flush(); assert.equal(h.commands("response.create").length, 2);
});

test("a wrong clear acknowledgement cannot release a cancelled response's history fence", async (t) => {
  const h = harness(t); await h.ready(); await h.speaking(); h.controller.interrupt(); h.controller.submitText("Next");
  h.done("r1", "cancelled"); h.server({ type: "output_audio_buffer.cleared", response_id: "unrelated" }); await flush();
  assert.equal(h.commands("response.create").length, 1); assert.equal(h.audio.muted, true);
  h.server({ type: "output_audio_buffer.cleared", response_id: "r1" }); await flush();
  assert.equal(h.commands("response.create").length, 2);
});

for (const correlated of [true, false]) test(`cancellation race errors are tolerated only with the matching command identity (${correlated})`, async (t) => {
  const h = harness(t); await h.ready(); await h.speaking(); h.controller.interrupt();
  h.server({ type: "error", error: { code: "response_cancel_not_active", event_id: correlated ? h.commands("response.cancel")[0].event_id : "unrelated" } });
  if (!correlated) { assert.equal(h.controller.getSnapshot().session, "error"); h.assertReleased(); return; }
  h.controller.submitText("Next"); await flush(); assert.equal(h.commands("response.create").length, 1);
  h.server({ type: "output_audio_buffer.cleared", response_id: "r1" }); await flush();
  assert.equal(h.commands("response.create").length, 2); assert.equal(h.controller.getSnapshot().session, "connected");
});

test("duplicate provider events do not duplicate generated words or committed user turns", async (t) => {
  const h = harness(t); await h.ready(); await h.utterance("u1"); h.response("u1", "r1");
  const delta = { type: "response.output_audio_transcript.delta", event_id: "same-delta", response_id: "r1", delta: "Hello" };
  h.server(delta); h.server(delta);
  h.server({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "User said this" });
  h.server({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "User said this" });
  assert.deepEqual(h.controller.getSnapshot().transcript.map(({ text }) => text), ["User said this", "Hello"]);
});

for (const prior of ["drained", "cancelled-before-audio"]) test(`unexpected playback after ${prior} fails closed before it can contaminate a later reply`, async (t) => {
  const h = harness(t); await h.ready(); await h.utterance("u1"); h.response("u1", "r1"); h.media();
  if (prior === "drained") { h.playback("r1"); h.done("r1"); h.server({ type: "output_audio_buffer.stopped", response_id: "r1" }); }
  else { h.controller.interrupt(); h.done("r1", "cancelled"); }
  await h.utterance("u2"); h.response("u2", "r2"); h.playback("r2");
  h.server({ type: "output_audio_buffer.started", response_id: "r1" });
  assert.equal(h.controller.getSnapshot().session, "error"); assert.equal(h.audio.muted, true); h.assertReleased();
});

test("failed cancellation send closes the session instead of leaving playback or capture running", async (t) => {
  const h = harness(t); await h.ready(); await h.speaking();
  h.peer.channel.send = () => { throw new Error("Injected send failure"); };
  h.controller.interrupt(); assert.equal(h.controller.getSnapshot().session, "error"); h.assertReleased();
});

test("provider errors and malformed messages fail closed without exposing provider details", async (t) => {
  for (const data of ["not-json", JSON.stringify({ type: "error", error: { code: "invalid_request", message: "private-provider-detail" } })]) {
    const h = harness(t); await h.ready();
    h.peer.channel.event("message", { data });
    assert.equal(h.controller.getSnapshot().error, "connection");
    assert.equal(JSON.stringify(h.controller.getSnapshot()).includes("private-provider-detail"), false); h.assertReleased();
  }
});

test("late audio metadata for a reconciled silent response cannot clear the newer output buffer", async (t) => {
  const h = harness(t); await h.ready(); await h.utterance("u1"); h.response("u1", "r1");
  h.controller.interrupt(); h.done("r1", "cancelled");
  await h.utterance("u2"); h.response("u2", "r2"); h.media(); h.playback("r2");
  h.server({ type: "response.content_part.added", response_id: "r1", part: { type: "audio" } });
  h.server({ type: "response.output_audio_transcript.done", response_id: "r1", transcript: "Stale generated words" });
  assert.equal(h.commands("output_audio_buffer.clear").length, 0);
  assert.equal(h.audio.muted, false);
  assert.equal(h.controller.getSnapshot().turn, "assistant-speaking");
});

test("a remote track delivered by a queued callback after End is stopped immediately", async (t) => {
  const h = harness(t); await h.ready();
  const oldTrackHandler = getEventListeners(h.peer, "track")[0];
  h.controller.end(); const lateTrack = new Track();
  oldTrackHandler({ track: lateTrack, streams: [new Stream([lateTrack])] });
  assert.equal(lateTrack.stops, 1); assert.equal(h.audio.srcObject, null); h.assertReleased();
});
