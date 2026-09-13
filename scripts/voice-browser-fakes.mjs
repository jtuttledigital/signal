// Installed before application code via CDP. Never calls native media or WebRTC.
// This stays in test infrastructure; the product uses its normal browser platform.
export function installVoiceBrowserFakes() {
  const tracks = [], peers = [], audios = [];
  let microphoneRequests = 0, eventId = 0, pendingPermission;
  const emit = (target, type, fields = {}) => {
    const event = new Event(type);
    for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
    target.dispatchEvent(event);
  };
  class Track extends EventTarget {
    enabled = true;
    readyState = "live";
    constructor() { super(); tracks.push(this); }
    stop() { this.readyState = "ended"; }
  }
  class Stream {
    constructor() { this.tracks = [new Track()]; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks; }
  }
  class Channel extends EventTarget {
    readyState = "connecting";
    sent = [];
    send(value) { this.sent.push(JSON.parse(value)); }
    close() { this.readyState = "closed"; emit(this, "close"); }
  }
  class Peer extends EventTarget {
    connectionState = "new";
    channel = new Channel();
    constructor() { super(); peers.push(this); }
    addTrack() {}
    createDataChannel() { return this.channel; }
    async createOffer() { return { type: "offer", sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription(value) { this.remoteDescription = value; }
    close() { this.connectionState = "closed"; emit(this, "connectionstatechange"); }
  }
  window.RTCPeerConnection = Peer;
  // Also prevent any future accidental alternative from acquiring native media.
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
    async getUserMedia() {
      microphoneRequests++;
      if (api.permission === "denied") throw new DOMException("Simulated denial", "NotAllowedError");
      if (api.permission === "pending") await new Promise((resolve) => { pendingPermission = resolve; });
      return new Stream();
    },
    async getDisplayMedia() { throw new Error("Real media blocked by smoke test"); },
  } });
  const createElement = document.createElement.bind(document);
  document.createElement = function(name, options) {
    const element = createElement(name, options);
    if (name.toLowerCase() === "audio") {
      Object.defineProperty(element, "srcObject", { writable: true, value: null });
      element.play = async () => { emit(element, "playing"); };
      element.pause = () => {};
      audios.push(element);
    }
    return element;
  };
  const server = (event) => emit(peers.at(-1).channel, "message", {
    data: JSON.stringify({ event_id: `smoke_${++eventId}`, ...event }),
  });
  const api = window.__voiceSmoke = {
    permission: "granted",
    releasePermission: () => { pendingPermission?.(); pendingPermission = undefined; },
    snapshot: () => ({
      microphoneRequests,
      activeTracks: tracks.filter((track) => track.readyState === "live").length,
      activePeers: peers.filter((peer) => peer.connectionState !== "closed").length,
      activeChannels: peers.filter((peer) => peer.channel.readyState !== "closed").length,
      attachedAudio: audios.filter((audio) => audio.srcObject !== null).length,
      muted: audios.at(-1)?.muted ?? true,
      answerApplied: Boolean(peers.at(-1)?.remoteDescription),
    }),
    commands: () => peers.at(-1)?.channel.sent ?? [],
    server,
    open: () => {
      const peer = peers.at(-1);
      peer.channel.readyState = "open";
      emit(peer.channel, "open");
      peer.connectionState = "connected";
      emit(peer, "connectionstatechange");
    },
    ready: () => {
      server({ type: "session.created" });
      const stream = new Stream();
      emit(peers.at(-1), "track", { streams: [stream], track: stream.getTracks()[0] });
    },
    speech: (id) => server({ type: "input_audio_buffer.speech_started", item_id: id }),
    commit: (id, transcript) => {
      server({ type: "input_audio_buffer.speech_stopped", item_id: id });
      server({ type: "input_audio_buffer.committed", item_id: id });
      server({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript });
    },
    reply: (id, text) => {
      const request = api.commands().filter((event) => event.type === "response.create").at(-1);
      server({ type: "response.created", response: { id, metadata: request.response.metadata } });
      server({ type: "response.output_audio_transcript.delta", response_id: id, delta: text });
      server({ type: "output_audio_buffer.started", response_id: id });
    },
    done: (id, status = "completed") => server({ type: "response.done", response: { id, status } }),
    clear: (id) => server({ type: "output_audio_buffer.cleared", response_id: id }),
    drain: (id) => server({ type: "output_audio_buffer.stopped", response_id: id }),
    fail: () => { const peer = peers.at(-1); peer.connectionState = "failed"; emit(peer, "connectionstatechange"); },
  };
}
