// Start the local app first, then run: node scripts/voice-browser-smoke.mjs
// Uses an installed Chrome and Node's native CDP/WebSocket support. No live calls.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installVoiceBrowserFakes } from "./voice-browser-fakes.mjs";

const baseUrl = new URL(process.env.SIGNAL_SMOKE_URL ?? "http://localhost:3000");
assert.ok(
  ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname),
  "Browser smoke tests require a local app; public deployments are unsupported.",
);
const executable = process.env.SIGNAL_CHROME_PATH ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "google-chrome");
const profile = await mkdtemp(join(tmpdir(), "signal-voice-chrome-"));
const screenshotFlag = process.argv.indexOf("--screenshots");
const screenshotDirectory = screenshotFlag === -1 ? null : process.argv[screenshotFlag + 1];
assert.ok(screenshotFlag === -1 || screenshotDirectory, "--screenshots requires an output directory");
const errors = [];
const checks = [];
const screenshots = [];
let browser;
let connection;
let chromeOutput = "";
let sessionMode = "unavailable";
const sessionRequests = [];

async function eventually(callback, description, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await callback();
    if (result) return result;
    await delay(80);
  }
  throw new Error(`Timed out: ${description}`);
}

class CDP {
  #socket;
  #nextId = 0;
  #pending = new Map();
  #events = new Map();

  async connect(url) {
    this.#socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      this.#socket.addEventListener("open", resolve, { once: true });
      this.#socket.addEventListener("error", reject, { once: true });
    });
    this.#socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) {
        const pending = this.#pending.get(message.id);
        if (!pending) return;
        this.#pending.delete(message.id);
        clearTimeout(pending.timeout);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result);
      } else {
        for (const callback of this.#events.get(message.method) ?? []) {
          Promise.resolve(callback(message.params)).catch((error) => {
            errors.push(`${message.method}: ${error.message}`);
          });
        }
      }
    });
  }

  on(method, callback) {
    const callbacks = this.#events.get(method) ?? [];
    callbacks.push(callback);
    this.#events.set(method, callbacks);
  }

  send(method, params = {}) {
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP timed out: ${method}`));
      }, 15_000);
      this.#pending.set(id, { resolve, reject, timeout });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Browser connection closed"));
    }
    this.#pending.clear();
    this.#socket?.close();
  }
}

async function evaluate(expression) {
  const result = await connection.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ??
      result.exceptionDetails.text);
  }
  return result.result.value;
}

async function waitFor(expression, description, timeout) {
  return eventually(() => evaluate(`Boolean(${expression})`), description, timeout);
}

async function clickButton(label, scope = "document") {
  await waitFor(`Array.from(${scope}.querySelectorAll('button')).some(button =>
    button.textContent.trim() === ${JSON.stringify(label)} && !button.disabled)`,
  `enabled ${label} button`);
  await evaluate(`Array.from(${scope}.querySelectorAll('button')).find(button =>
    button.textContent.trim() === ${JSON.stringify(label)}).click()`);
}

async function pressEnter(shift = false) {
  await connection.send("Input.dispatchKeyEvent", {
    type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13, text: "\r", modifiers: shift ? 8 : 0,
  });
  await connection.send("Input.dispatchKeyEvent", {
    type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13,
    modifiers: shift ? 8 : 0,
  });
}

async function layoutCheck() {
  const layout = await evaluate(`(() => {
    const canvas = document.querySelector('canvas');
    const bounds = canvas.getBoundingClientRect();
    return {
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      canvasWidth: bounds.width,
      canvasHeight: bounds.height,
      dpr: canvas.width / Math.round(bounds.width),
      offenders: Array.from(document.querySelectorAll('main *')).filter(element => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (rect.right > innerWidth + 1 || rect.left < -1);
      }).map(element => element.className || element.tagName),
    };
  })()`);
  assert.ok(layout.canvasWidth > 0 && layout.canvasHeight > 0, "Canvas has visible dimensions");
  assert.ok(layout.dpr <= 2.01, `DPR cap exceeded: ${layout.dpr}`);
  assert.ok(layout.scrollWidth <= layout.width + 1, JSON.stringify(layout));
  assert.deepEqual(layout.offenders, [], "Content must fit the narrow viewport");
  return layout;
}

async function fixtureCheck() {
  const fixture = "document.querySelector('#voice-fixture')";
  const click = (label) => clickButton(label, fixture);
  const state = (name, value) => waitFor(
    `${fixture}.dataset[${JSON.stringify(name)}] === ${JSON.stringify(value)}`,
    `fixture ${name} becomes ${value}`,
  );
  const transcript = () => evaluate(`Array.from(${fixture}.querySelectorAll('li p'), node => node.textContent)`);
  const prepareReply = async () => {
    await click("User speaks");
    await state("voiceTurn", "user-speaking");
    await click("User pauses");
    await state("voiceTurn", "awaiting-reply");
    await click("Queue reply");
  };
  await waitFor(fixture, "voice fixture");
  await click("Start fixture");
  await state("voiceSession", "connected");
  await state("voiceTurn", "listening");
  await click("User speaks");
  await state("voiceTurn", "user-speaking");
  assert.deepEqual(await transcript(), [], "Interim speech must not commit a final message");
  await click("User pauses");
  await state("voiceTurn", "awaiting-reply");
  await click("User pauses");
  assert.equal((await transcript()).length, 1, "Duplicate final input creates one user turn");
  await click("Queue reply");
  assert.equal((await transcript()).length, 1, "Generated but unheard text stays out of shared transcript");
  await click("Begin playback");
  await state("voiceTurn", "assistant-speaking");
  await click("Finish generation");
  await state("voiceTurn", "assistant-speaking");
  await click("Interrupt");
  await state("voiceTurn", "interrupted");
  const interrupted = await transcript();
  assert.match(interrupted.at(-1), /^SIGNAL is a continuous · interrupted$/);
  await click("Begin playback");
  await click("Finish generation");
  await click("Drain playback");
  assert.deepEqual(await transcript(), interrupted, "Cancelled audio and completion cannot restore unheard output");
  await state("voiceTurn", "listening");

  await prepareReply();
  await click("Begin playback");
  await state("voiceTurn", "assistant-speaking");
  await click("Finish generation");
  await state("voiceTurn", "assistant-speaking");
  await click("Drain playback");
  await state("voiceTurn", "settling");
  await state("voiceTurn", "listening");
  assert.equal((await transcript()).length, 4, "One later utterance produces exactly one final reply");
  checks.push("Fixture distinguishes generation from playback, deduplicates input, and rejects cancelled output");

  await prepareReply();
  await click("Begin playback");
  await click("User speaks");
  await state("voiceTurn", "user-speaking");
  assert.match((await transcript()).at(-1), / · interrupted$/, "New speech interrupts current output");
  await click("User pauses");
  await state("voiceTurn", "awaiting-reply");
  assert.equal((await transcript()).at(-1), "Keep it brief.", "The interrupting utterance remains in the transcript");
  await click("Queue reply");
  await click("Begin playback");
  await state("voiceTurn", "assistant-speaking");
  await connection.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await connection.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await state("voiceTurn", "interrupted");
  await state("voiceSession", "connected");
  await click("End fixture");
  await state("voiceSession", "disconnected");
  await click("Start fixture");
  await state("voiceSession", "connected");
  assert.deepEqual(await transcript(), [], "Restart creates a fresh fixture session");
  await evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'))`);
  await state("voiceSession", "disconnected");
  await evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))");
  await state("voiceSession", "disconnected");
  assert.match(await evaluate(`${fixture}.querySelector('[role=status]').textContent`), /microphone off/);
  checks.push("Fixture supports speech/button/Escape interruption, retained cut-in utterance, restart and simulated visibility cleanup");
  // The caller navigates away with the session active, exercising hook teardown.
  await click("Start fixture");
  await state("voiceSession", "connected");
}

async function productVoiceCheck() {
  const status = (text) => waitFor(`document.querySelector('.voice-controls [role=status]').textContent.startsWith(${JSON.stringify(text)})`, text);
  const run = (expression) => evaluate(`window.__voiceSmoke.${expression}`);
  const commands = () => run("commands().map(event => event.type)");
  const clean = async () => {
    const snapshot = await run("snapshot()");
    for (const key of ["activeTracks", "activePeers", "activeChannels", "attachedAudio"]) {
      assert.equal(snapshot[key], 0, `Cleanup releases ${key}`);
    }
  };
  const start = async () => {
    await clickButton("Start conversation");
    await waitFor("window.__voiceSmoke.snapshot().answerApplied && window.__voiceSmoke.snapshot().activePeers === 1", "mock SDP answer");
    await status("Connecting");
    await run("open()");
    await status("Connecting");
    assert.match(await evaluate("document.querySelector('.response-region__heading').textContent"), /Connecting to OpenAI/);
    await run("ready()");
    await status("Ready to listen");
    assert.match(await evaluate("document.querySelector('.response-region__heading').textContent"), /Live with OpenAI/);
  };
  const turn = async (id) => {
    const count = (await commands()).filter((type) => type === "response.create").length;
    await run(`speech(${JSON.stringify(id)})`);
    await status("Listening");
    await run(`commit(${JSON.stringify(id)}, 'Tell me about Signal.')`);
    await waitFor(`window.__voiceSmoke.commands().filter(event => event.type === 'response.create').length === ${count + 1}`, "one reply request after provider commit");
  };
  const reply = async (id) => {
    await run(`reply(${JSON.stringify(id)}, 'A generated answer with words that may not have played.')`);
    await status("Speaking");
    assert.equal(await run("snapshot().muted"), false);
  };
  sessionMode = "available";
  await run("permission = 'denied'");
  const requestsBeforeDenial = sessionRequests.length;
  await clickButton("Start conversation");
  await status("Microphone permission denied");
  assert.match(await evaluate("document.querySelector('[role=alert]').textContent"), /Allow it in your browser to retry/);
  assert.deepEqual(sessionRequests.slice(requestsBeforeDenial), ["GET"], "Denied permission never posts SDP");
  await clean();

  await run("permission = 'pending'");
  await clickButton("Start conversation");
  await waitFor("document.querySelector('.voice-controls [role=status]').textContent.includes('permission pending')", "pending permission");
  await clickButton("End conversation");
  await run("releasePermission()");
  await status("Conversation ended");
  await clean();
  await run("permission = 'granted'");
  sessionMode = "error";
  await clickButton("Start conversation");
  await status("Conversation error");
  assert.match(await evaluate("document.querySelector('[role=alert]').textContent"), /Try again, or type below/);
  await clean();
  sessionMode = "available";
  checks.push("Denied permission, End during permission, and failed SDP show usable fallback and release resources");

  await start();
  await turn("normal");
  await reply("r-normal");
  await run("done('r-normal')");
  await status("Speaking");
  await run("drain('r-normal')");
  await status("Settling");
  await status("Ready to listen");

  for (const method of ["button", "Escape"]) {
    const id = `r-${method}`;
    await turn(method);
    await reply(id);
    const before = (await commands()).length;
    if (method === "button") await clickButton("Interrupt · Esc");
    else {
      await connection.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await connection.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    }
    await status("Interrupted");
    assert.equal(await run("snapshot().muted"), true);
    assert.deepEqual((await commands()).slice(before), ["response.cancel", "output_audio_buffer.clear"], `${method} explicitly cancels and clears`);
    assert.match(await evaluate("document.querySelector('.voice-transcript li:last-child').textContent"), /words that may not have played\.[\s\S]*generated transcript · interrupted; may include unplayed words/);
    await run(`done(${JSON.stringify(id)}, 'cancelled')`);
    await run(`clear(${JSON.stringify(id)})`);
  }
  checks.push("Ready waits for session/peer/channel; actual Interrupt and Escape cancel/clear separately from generation drain");

  await turn("before-cut-in");
  await reply("r-cut-in");
  const beforeSpeech = (await commands()).length;
  await run("speech('cut-in')");
  await status("Listening");
  assert.equal(await run("snapshot().muted"), true);
  await run("commit('cut-in', 'Keep it brief and remember Signal.')");
  await status("Waiting for reply");
  assert.equal((await commands()).length, beforeSpeech, "Automatic speech waits for provider reconciliation without duplicate cancel/clear");
  await run("done('r-cut-in', 'cancelled')");
  assert.equal((await commands()).length, beforeSpeech, "Generation cancellation alone does not release pending audio history");
  await run("clear('r-cut-in')");
  await waitFor(`window.__voiceSmoke.commands().length === ${beforeSpeech + 1}`, "reply after automatic reconciliation");
  assert.equal((await commands()).at(-1), "response.create");
  await reply("r-follow-up");
  await run("server({ type: 'response.output_audio_transcript.delta', response_id: 'r-cut-in', delta: 'STALE_WORDS' })");
  await run("clear('r-cut-in')");
  assert.equal(await run("snapshot().muted"), false, "Old acknowledgement cannot mute the next reply");
  const transcript = await evaluate("document.querySelector('.voice-transcript').textContent");
  assert.match(transcript, /Keep it brief and remember Signal/);
  assert.doesNotMatch(transcript, /STALE_WORDS/);
  assert.ok(!(await commands()).includes("conversation.item.truncate"), "No client-invented word or audio alignment");
  await layoutCheck();
  assert.equal(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
  checks.push("Automatic cut-in preserves new text, waits for provider history, rejects stale text/clear; honest generated labels fit at 375px with reduced motion");

  // Typed input during live voice belongs to the adapter, not the local simulator.
  await evaluate("document.querySelector('#signal-prompt').focus()");
  await connection.send("Input.insertText", { text: "A typed clarification" });
  await pressEnter();
  await waitFor("document.querySelector('#signal-prompt').value === ''", "live typed submission");
  await run("done('r-follow-up', 'cancelled')");
  await run("clear('r-follow-up')");
  await waitFor("window.__voiceSmoke.commands().some(event => event.type === 'conversation.item.create')", "typed item sent to adapter");
  assert.match(await evaluate("document.querySelector('.voice-transcript').textContent"), /A typed clarification/);
  await reply("r-typed");
  await clickButton("End conversation");
  await status("Conversation ended");
  await clean();
  assert.match(await evaluate("document.querySelector('.response-region__heading').textContent"), /Simulated locally/);
  await evaluate("document.querySelector('#signal-prompt').focus()");
  await connection.send("Input.insertText", { text: "Local again" });
  await pressEnter();
  await waitFor("document.querySelector('#active-behavior').textContent === 'Reasoning'", "typed simulation resumes after End");
  const beforeRestart = sessionRequests.length;
  await start();
  await delay(5500);
  await status("Ready to listen");
  assert.equal(await evaluate("document.querySelector('.response-region output') === null"), true, "Old simulation cannot replace live conversation");
  assert.equal(sessionRequests.length, beforeRestart + 2);
  await evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))");
  await status("Conversation ended");
  await clean();
  await evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))");
  await status("Conversation ended");

  await start();
  await run("fail()");
  await status("Conversation error");
  await clean();
  await start();
  await evaluate("document.querySelector('a[href=\"/system\"]').click()");
  await waitFor("document.querySelector('#voice-fixture')", "route away during live session");
  await clean();
  await evaluate("document.querySelector('a[href=\"/\"]').click()");
  await waitFor("document.querySelector('#signal-prompt')", "return after session cleanup");
  await status("Conversation ended");
  checks.push("Live typing, End, fallback arbitration, hidden-tab shutdown, connection loss, and active route teardown release all fake tracks/peers/audio");
}

try {
  const response = await fetch(baseUrl);
  assert.ok(response.ok, `Local app returned ${response.status}`);
  browser = spawn(executable, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  browser.stderr.on("data", (chunk) => {
    chromeOutput = (chromeOutput + chunk.toString()).slice(-4_000);
  });
  let launchError;
  browser.on("error", (error) => { launchError = error; });
  const port = await eventually(async () => {
    if (launchError) throw launchError;
    if (browser.exitCode !== null) throw new Error(`Chrome exited: ${chromeOutput}`);
    try { return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; }
    catch { return false; }
  }, "Chrome debug port", 20_000);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((target) => target.type === "page");
  assert.ok(page, "Chrome created a page");
  connection = new CDP();
  await connection.connect(page.webSocketDebuggerUrl);
  connection.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
    errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
  });
  connection.on("Runtime.consoleAPICalled", ({ type, args }) => {
    if (type === "error") errors.push(args.map((item) => item.value ?? item.description).join(" "));
  });
  // Fulfill the session endpoint inside Chrome, before it reaches the server.
  // All other API/external requests fail closed, even with a configured local key.
  connection.on("Fetch.requestPaused", async ({ requestId, request }) => {
    const url = new URL(request.url);
    if (url.origin === baseUrl.origin && url.pathname === "/api/voice/session") {
      sessionRequests.push(request.method);
      const post = request.method === "POST";
      const failed = post && sessionMode === "error";
      await connection.send("Fetch.fulfillRequest", {
        requestId, responseCode: failed ? 502 : 200,
        responseHeaders: [{ name: "Content-Type", value: post && !failed ? "application/sdp" : "application/json" }],
        body: Buffer.from(post
          ? failed ? JSON.stringify({ error: "connection-failed" }) : "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"
          : JSON.stringify(sessionMode === "unavailable" ? { available: false, reason: "not-configured" } : { available: true })).toString("base64"),
      });
    } else if (url.origin !== baseUrl.origin || url.pathname.startsWith("/api/")) {
      errors.push(`Unexpected network request blocked: ${url.origin}${url.pathname}`);
      await connection.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
    } else {
      await connection.send("Fetch.continueRequest", { requestId });
    }
  });
  await connection.send("Page.enable");
  await connection.send("Runtime.enable");
  await connection.send("Fetch.enable", { patterns: [{ urlPattern: "http*" }] });
  await connection.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installVoiceBrowserFakes.toString()})()`,
  });
  await connection.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const tracked = new Map();
      const originalAdd = EventTarget.prototype.addEventListener;
      const originalRemove = EventTarget.prototype.removeEventListener;
      const track = (target, type) => (target === document &&
        ['visibilitychange', 'keydown'].includes(type)) ||
        (target instanceof HTMLCanvasElement && ['pointermove', 'pointerleave'].includes(type));
      EventTarget.prototype.addEventListener = function(type, listener, options) {
        if (track(this, type)) {
          let types = tracked.get(this);
          if (!types) tracked.set(this, types = new Map());
          let listeners = types.get(type);
          if (!listeners) types.set(type, listeners = new Set());
          listeners.add(listener);
        }
        return originalAdd.call(this, type, listener, options);
      };
      EventTarget.prototype.removeEventListener = function(type, listener, options) {
        tracked.get(this)?.get(type)?.delete(listener);
        return originalRemove.call(this, type, listener, options);
      };
      window.__signalSmoke = {
        snapshot: () => ({
          documentListeners: Object.fromEntries(Array.from(tracked.get(document) ?? [],
            ([type, listeners]) => [type, listeners.size])),
          canvasListeners: Array.from(tracked).filter(([target]) => target instanceof HTMLCanvasElement)
            .reduce((count, [, types]) => count + Array.from(types.values())
              .reduce((sum, listeners) => sum + listeners.size, 0), 0),
        }),
      };
    })()`,
  });
  await connection.send("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 3, mobile: false,
  });
  await connection.send("Page.navigate", { url: baseUrl.href });
  await waitFor("document.querySelector('.voice-controls') && document.querySelector('#signal-prompt')", "product hydration");
  await waitFor("document.querySelector('canvas').width > 100", "canvas first layout");
  await waitFor("window.__signalSmoke.snapshot().canvasListeners > 0", "canvas hydration");
  const initialListeners = await evaluate("window.__signalSmoke.snapshot()");
  assert.equal(initialListeners.canvasListeners, 2, "Strict Mode leaves one canvas listener pair");
  assert.equal((await evaluate("window.__voiceSmoke.snapshot()")).microphoneRequests, 0, "No capture before explicit Start");
  assert.deepEqual(sessionRequests, [], "No session request before explicit Start");
  assert.match(await evaluate("document.querySelector('.voice-controls').innerText"),
    /OpenAI[\s\S]*microphone audio[\s\S]*remote processing[\s\S]*AI-generated voice/i,
    "Remote processing and synthetic voice are disclosed before Start");
  await clickButton("Start conversation");
  await waitFor("document.querySelector('.voice-controls__notice')", "configuration fallback");
  assert.match(await evaluate("document.querySelector('.voice-controls').innerText"), /mic(?:rophone)?\s*(?:is\s*)?off/i);
  assert.equal((await evaluate("window.__voiceSmoke.snapshot()")).microphoneRequests, 0);
  checks.push("Missing provider stays explicit; Start keeps microphone off");

  await evaluate("document.querySelector('#signal-prompt').focus()");
  await connection.send("Input.insertText", { text: "Explain Signal" });
  await pressEnter(true);
  await waitFor("document.querySelector('#signal-prompt').value.includes('\\n')", "Shift+Enter inserts a newline");
  assert.notEqual(await evaluate("document.querySelector('#active-behavior').textContent"), "Reasoning");
  await pressEnter();
  await waitFor("document.querySelector('#signal-prompt').value === ''", "Enter submits typed input");
  await waitFor("document.querySelector('.response-region output').textContent.includes('without implying that a model is running.')", "typed simulation completion", 15_000);
  checks.push("Typed fallback completes; Enter submits and Shift+Enter adds a newline");

  await connection.send("Emulation.setDeviceMetricsOverride", {
    width: 375, height: 812, deviceScaleFactor: 3, mobile: false,
  });
  await delay(200);
  const layout = await layoutCheck();
  await connection.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await waitFor("matchMedia('(prefers-reduced-motion: reduce)').matches", "reduced-motion preference");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.prompt-composer')).transitionDuration"), "0s");
  checks.push(`375px viewport fits; Canvas DPR ${layout.dpr.toFixed(2)}; reduced-motion styles respond`);

  await productVoiceCheck();

  for (let index = 0; index < 2; index++) {
    await evaluate("document.querySelector('a[href=\"/system\"]').click()");
    await waitFor("document.querySelector('#system-behavior')", "system route");
    await clickButton("Responding", "document.querySelector('[aria-label=\"Signal behavior\"]')");
    await waitFor("document.querySelector('#system-behavior').textContent === 'Responding'", "existing behavior controls");
    await layoutCheck();
    const fixtureCapture = await evaluate("window.__voiceSmoke.snapshot().microphoneRequests");
    if (index === 0) await fixtureCheck();
    else await waitFor("document.querySelector('#voice-fixture').dataset.voiceSession === 'disconnected'", "fixture remount starts disconnected");
    assert.equal(await evaluate("window.__voiceSmoke.snapshot().microphoneRequests"), fixtureCapture, "System fixture never acquires browser media");
    await evaluate("document.querySelector('a[href=\"/\"]').click()");
    await waitFor("document.querySelector('#signal-prompt')", "product remount");
    await delay(150);
    const listeners = await evaluate("window.__signalSmoke.snapshot()");
    assert.deepEqual(listeners, initialListeners, "Client-route remount must not accumulate listeners or capture");
  }
  checks.push("System controls work; repeated client-route remounts clean canvas and document listeners");
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true });
    await connection.send("Emulation.setEmulatedMedia", { features: [] });
    for (const [name, width, height] of [["product-narrow", 375, 812], ["product-desktop", 1280, 900]]) {
      await connection.send("Emulation.setDeviceMetricsOverride", {
        width, height, deviceScaleFactor: 1, mobile: false,
      });
      await delay(250);
      const { data } = await connection.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      const path = join(screenshotDirectory, `${name}.png`);
      await writeFile(path, Buffer.from(data, "base64"));
      screenshots.push(path);
    }
  }
  assert.deepEqual(errors, [], "Browser reported errors");
  const version = await connection.send("Browser.getVersion");
  console.log(JSON.stringify({ browser: version.product, baseUrl: baseUrl.origin, checks, screenshots,
    simulatedSessionRequests: sessionRequests,
    limitations: "Actual UI with injected media/peer/provider events and intercepted session responses; system fixture remains fake. No real microphone, WebRTC audio, paid calls, acoustic echo or latency measurements." }, null, 2));
} catch (error) {
  if (errors.length) console.error(JSON.stringify({ browserErrors: errors }, null, 2));
  throw error;
} finally {
  connection?.close();
  if (browser && browser.exitCode === null) {
    const exited = new Promise((resolve) => browser.once("exit", resolve));
    browser.kill("SIGTERM");
    await Promise.race([exited, delay(3_000)]);
    if (browser.exitCode === null) {
      browser.kill("SIGKILL");
      await Promise.race([exited, delay(1_000)]);
    }
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
