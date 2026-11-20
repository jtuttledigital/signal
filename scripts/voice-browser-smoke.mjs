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

async function activateTestPage() {
  // Headless Chrome can background its page on macOS. Signal intentionally
  // stops its engine when hidden, so paint checks need an active test page.
  await connection.send("Page.bringToFront");
  await connection.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await waitFor("document.visibilityState === 'visible' && !document.hidden && document.hasFocus()",
    "test page is visible and focused");
}

function matchesCanvasRgb(color, expected) {
  if (typeof color !== "string") return false;
  const value = color.trim().toLowerCase();
  let channels;
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(value)) {
    const hex = value.length <= 5
      ? Array.from(value.slice(1), digit => digit + digit).join("")
      : value.slice(1);
    channels = [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  } else {
    const rgb = /^rgba?\(([^)]+)\)$/.exec(value);
    if (!rgb) return false;
    channels = rgb[1].trim().split(/[\s,/]+/).slice(0, 3).map(Number);
  }
  return channels.length === 3 && channels.every((channel, index) => channel === expected[index]);
}

async function waitForCanvasPalette(rgb, name, afterStrokes) {
  try {
    await activateTestPage();
    await waitFor(`(() => {
      const paint = window.__signalSmoke.canvasSnapshot();
      return paint.strokes > ${afterStrokes} &&
        (${matchesCanvasRgb.toString()})(paint.colors.at(-1), ${JSON.stringify(rgb)});
    })()`, `active Canvas draws exact ${name} palette`);
  } catch (error) {
    const detail = await evaluate(`({
      url: location.href,
      visibility: document.visibilityState,
      hidden: document.hidden,
      focused: document.hasFocus(),
      afterStrokes: ${afterStrokes},
      selectedAccent: document.querySelector('[data-signal-accent]')?.dataset.signalAccent,
      swatches: Array.from(document.querySelectorAll('[data-swatch]'), button => ({
        name: button.getAttribute('aria-label'), pressed: button.getAttribute('aria-pressed'),
      })),
      paint: window.__signalSmoke.canvasSnapshot(),
    })`);
    throw new Error(`${error.message}\nCanvas diagnostic: ${JSON.stringify(detail)}`, { cause: error });
  }
}

async function canvasVisibilityCheck() {
  let paused;
  try {
    await evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'))`);
    paused = await evaluate("window.__signalSmoke.canvasSnapshot()");
    await evaluate("document.querySelector('[aria-label=\"Red signal\"]').click()");
    await waitFor("document.querySelector('[aria-label=\"Red signal\"]').getAttribute('aria-pressed') === 'true'",
      "red preference changes while the Canvas is paused");
    await delay(250);
    assert.deepEqual(await evaluate("window.__signalSmoke.canvasSnapshot()"), paused,
      "A hidden page stops painting even when its selected palette changes");
  } finally {
    await evaluate(`delete document.hidden; delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'))`);
  }
  await waitForCanvasPalette([242, 3, 6], "red after visibility resumes", paused.strokes);
  const resumed = await evaluate("window.__signalSmoke.canvasSnapshot()");
  assert.equal(resumed.sameCanvas, true, "Visibility changes preserve the Canvas node");
  assert.equal(resumed.contextReads, paused.contextReads, "Resuming does not reconstruct the engine");
  await evaluate("document.querySelector('[aria-label=\"Teal signal\"]').click()");
  await waitForCanvasPalette([14, 225, 251], "teal after visibility resumes", resumed.strokes);
  checks.push("Simulated hidden-page visibility pauses Canvas paint; resuming paints the selected palette without rebuilding the engine");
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

async function pressKey(key, code, keyCode) {
  for (const type of ["keyDown", "keyUp"]) {
    await connection.send("Input.dispatchKeyEvent", {
      type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
    });
  }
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

async function productDemoCheck() {
  const output = () => evaluate("document.querySelector('.response-region output').textContent");
  const status = (text) => waitFor(
    `document.querySelector('.response-region [role=status]').textContent.startsWith(${JSON.stringify(text)})`,
    text,
  );
  const startInterruption = async () => {
    await clickButton("Try interruption ↗");
    await status("Responding.");
    await waitFor("document.querySelector('.response-region output').textContent.length > 24", "partial scripted response");
  };
  assert.match(await evaluate("document.querySelector('.response-region__heading').textContent"), /Scripted demo.*no AI or microphone/);
  const requestsBefore = sessionRequests.length;
  const capturesBefore = (await evaluate("window.__voiceSmoke.snapshot()")).microphoneRequests;
  await startInterruption();

  await evaluate("window.__signalSmoke.pinCanvas(); document.querySelector('[aria-label=\"Teal signal\"]').focus()");
  const isolated = await evaluate(`(() => {
    const before = window.__signalSmoke.canvasSnapshot();
    const unrelated = document.createElement('canvas').getContext('2d');
    unrelated.strokeStyle = '#ff00ff';
    for (let i = 0; i < 24; i++) unrelated.stroke();
    return { before, after: window.__signalSmoke.canvasSnapshot() };
  })()`);
  assert.deepEqual(isolated.after, isolated.before, "Other Canvas contexts cannot contaminate Signal's paint measurements");
  const before = await evaluate("window.__signalSmoke.canvasSnapshot()");
  await pressKey("Tab", "Tab", 9);
  assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"), "Red signal", "Both swatches are keyboard reachable");
  await pressEnter();
  await waitFor("document.querySelector('[aria-label=\"Red signal\"]').getAttribute('aria-pressed') === 'true'", "Red swatch pressed");
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Teal signal\"]').getAttribute('aria-pressed')"), "false");
  await waitForCanvasPalette([242, 3, 6], "red", before.strokes);
  const after = await evaluate("window.__signalSmoke.canvasSnapshot()");
  assert.equal(after.sameCanvas, true, "Switching color preserves the Canvas node");
  assert.equal(after.contextReads, before.contextReads, "Switching color does not reconstruct the Canvas engine");
  assert.ok(after.strokes > before.strokes, "Canvas continues drawing during color change");
  assert.equal(await evaluate("document.querySelector('#active-behavior').textContent"), "Responding", "Swatch interaction preserves the active response");
  const beforeTeal = await evaluate("window.__signalSmoke.canvasSnapshot()");
  await evaluate("document.querySelector('[aria-label=\"Teal signal\"]').focus()");
  await pressKey(" ", "Space", 32);
  await waitFor("document.querySelector('[aria-label=\"Teal signal\"]').getAttribute('aria-pressed') === 'true'", "Space activates Teal swatch");
  await waitForCanvasPalette([14, 225, 251], "teal", beforeTeal.strokes);
  const afterTeal = await evaluate("window.__signalSmoke.canvasSnapshot()");
  assert.equal(afterTeal.sameCanvas, true, "Teal activation preserves the Canvas node");
  assert.equal(afterTeal.contextReads, before.contextReads, "Teal activation does not reconstruct the Canvas engine");
  checks.push("Palette checks isolate Signal's Canvas, require a fresh paint, and compare exact RGB across color serializations");
  checks.push("Teal/red swatches support Tab, Enter, Space and aria-pressed; exact palette reaches active Canvas without engine recreation or response reset");

  await clickButton("Interrupt ↙");
  await status("Interrupted.");
  const interrupted = await output();
  assert.ok(interrupted.length > 24, "Interruption retains visible partial output");
  await delay(700);
  assert.equal(await output(), interrupted, "Cancelled stream cannot append stale chunks");
  await evaluate("document.querySelector('#signal-prompt').focus()");
  await connection.send("Input.insertText", { text: "A fresh question" });
  assert.equal(await output(), interrupted, "Focusing and typing preserve the interrupted reply until the next submission");
  await pressEnter();
  await status("Scripted response complete.");
  assert.match(await output(), /without implying that a model is running\.$/);

  await startInterruption();
  await evaluate("document.querySelector('#signal-prompt').focus()");
  await connection.send("Input.insertText", { text: "Keep it brief." });
  await status("Interrupted.");
  const typedInterruption = await output();
  await delay(350);
  assert.equal(await output(), typedInterruption, "Typing interrupts without deleting the partial reply");
  await startInterruption();
  await pressKey("Escape", "Escape", 27);
  await status("Interrupted.");
  const escaped = await output();
  await delay(350);
  assert.equal(await output(), escaped, "Escape preserves partial output and stops further chunks");
  checks.push("Button, typing and Escape interrupt scripted streaming; partial replies persist and cancelled chunks cannot resume");

  await clickButton("Try recovery ↗");
  await status("Response interrupted. Your request is ready to retry.");
  assert.match(await evaluate("document.querySelector('.response-error').textContent"), /connection failure is part of the demo/);
  const originalRequest = await evaluate("document.querySelector('.last-prompt').textContent");
  await clickButton("Retry request ↗");
  await status("Scripted response complete.");
  assert.equal(await evaluate("document.querySelector('.last-prompt').textContent"), originalRequest, "Retry preserves the original request");
  assert.match(await output(), /The connection is back\.[\s\S]*This recovery was scripted for the demo\./);
  assert.equal(await evaluate("document.querySelector('.response-error')"), null, "Successful retry clears the recoverable error");
  assert.equal(sessionRequests.length, requestsBefore, "Scripted scenarios make no session requests");
  assert.equal((await evaluate("window.__voiceSmoke.snapshot()")).microphoneRequests, capturesBefore, "Scripted scenarios never acquire a microphone");
  checks.push("Scripted recovery discloses its failure, retries the original request and completes without microphone or provider calls");
}

async function fixtureCheck() {
  const fixture = "document.querySelector('#voice-fixture')";
  const click = (label) => clickButton(label, fixture);
  const state = (name, value) => waitFor(
    `${fixture}.dataset[${JSON.stringify(name)}] === ${JSON.stringify(value)}`,
    `fixture ${name} becomes ${value}`,
  );
  const transcript = () => evaluate(`Array.from(${fixture}.querySelectorAll('li p'), node => node.textContent)`);
  const disabled = async (label) => {
    assert.equal(await evaluate(`Array.from(${fixture}.querySelectorAll('button')).find(button =>
      button.textContent.trim() === ${JSON.stringify(label)}).disabled`), true, `${label} must be disabled outside its valid step`);
  };
  const motion = (label) => waitFor(`${fixture}.querySelector('canvas').getAttribute('aria-label').startsWith(${JSON.stringify(`${label} signal:`)})`, `fixture renders ${label}`);
  const guidance = (text) => waitFor(`${fixture}.querySelector('#voice-fixture-guidance').textContent.includes(${JSON.stringify(text)})`, text);
  const prepareReply = async () => {
    await click("User speaks");
    await state("voiceTurn", "user-speaking");
    await click("User pauses");
    await state("voiceTurn", "awaiting-reply");
    await click("Queue reply");
  };
  await waitFor(fixture, "voice fixture");
  for (const label of ["User speaks", "User pauses", "Queue reply", "Begin playback", "Finish generation", "Drain playback"]) await disabled(label);
  await click("Start fixture");
  await state("voiceSession", "connected");
  await state("voiceTurn", "listening");
  for (const label of ["User pauses", "Queue reply", "Begin playback", "Finish generation", "Drain playback"]) await disabled(label);
  await click("User speaks");
  await state("voiceTurn", "user-speaking");
  await motion("Listening");
  assert.deepEqual(await transcript(), [], "Interim speech must not commit a final message");
  await click("User pauses");
  await state("voiceTurn", "awaiting-reply");
  await motion("Attention");
  await disabled("User pauses");
  await disabled("Begin playback");
  await disabled("Finish generation");
  await disabled("Drain playback");
  assert.equal((await transcript()).length, 1, "One completed input creates one user turn");
  await click("Queue reply");
  await disabled("Queue reply");
  await disabled("Drain playback");
  await guidance("Reply queued");
  await motion("Attention");
  assert.equal((await transcript()).length, 1, "Generated but unheard text stays out of shared transcript");
  await click("Begin playback");
  await state("voiceTurn", "assistant-speaking");
  await motion("Responding");
  await disabled("Begin playback");
  await click("Finish generation");
  await state("voiceTurn", "assistant-speaking");
  await motion("Responding");
  await disabled("Finish generation");
  await guidance("Generation finished; playback is still active");
  await click("Interrupt");
  await state("voiceTurn", "interrupted");
  const interrupted = await transcript();
  assert.match(interrupted.at(-1), /^SIGNAL is a continuous · interrupted$/);
  for (const label of ["Queue reply", "Begin playback", "Finish generation", "Drain playback"]) {
    await disabled(label);
    // Native clicks on unavailable fixture actions must not dispatch stale work.
    await evaluate(`Array.from(${fixture}.querySelectorAll('button')).find(button =>
      button.textContent.trim() === ${JSON.stringify(label)}).click()`);
  }
  assert.deepEqual(await transcript(), interrupted, "Cancelled audio and completion cannot restore unheard output");
  await state("voiceTurn", "listening");

  await prepareReply();
  await click("Begin playback");
  await state("voiceTurn", "assistant-speaking");
  await click("Finish generation");
  await state("voiceTurn", "assistant-speaking");
  await click("Drain playback");
  await state("voiceTurn", "settling");
  await motion("Completion");
  await state("voiceTurn", "listening");
  assert.equal((await transcript()).length, 4, "One later utterance produces exactly one final reply");
  for (const label of ["Queue reply", "Begin playback", "Finish generation", "Drain playback"]) await disabled(label);
  checks.push("Fixture gates invalid or repeated actions, explains unchanged motion, and renders playback/completion transitions");

  // Generation and playback are independent: completion must work in both orders.
  await prepareReply();
  await click("Begin playback");
  await click("Drain playback");
  await state("voiceTurn", "awaiting-reply");
  await guidance("Playback drained");
  await disabled("Drain playback");
  await click("Finish generation");
  await state("voiceTurn", "settling");
  await motion("Completion");
  await state("voiceTurn", "listening");

  await prepareReply();
  await click("Finish generation");
  await state("voiceTurn", "awaiting-reply");
  await guidance("Generation finished before playback");
  await click("Begin playback");
  await state("voiceTurn", "assistant-speaking");
  await motion("Responding");
  await click("Drain playback");
  await state("voiceTurn", "settling");
  await motion("Completion");
  await state("voiceTurn", "listening");
  checks.push("Fixture completes when playback drains before generation, or generation finishes before playback starts");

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
  assert.match(await evaluate("document.querySelector('.response-region__heading').textContent"), /simulated locally/i);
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
  await activateTestPage();
  await connection.send("Fetch.enable", { patterns: [{ urlPattern: "http*" }] });
  await connection.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installVoiceBrowserFakes.toString()})()`,
  });
  await connection.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const tracked = new Map();
      const paints = new WeakMap();
      const paintFor = canvas => {
        if (!canvas) return { contextReads: 0, strokes: 0, colors: [], fillStyle: null };
        let paint = paints.get(canvas);
        if (!paint) {
          paint = { contextReads: 0, strokes: 0, colors: [], fillStyle: null };
          paints.set(canvas, paint);
        }
        return paint;
      };
      let pinnedCanvas;
      const originalContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        if (type === '2d') paintFor(this).contextReads++;
        return originalContext.call(this, type, ...args);
      };
      const originalStroke = CanvasRenderingContext2D.prototype.stroke;
      CanvasRenderingContext2D.prototype.stroke = function(...args) {
        const paint = paintFor(this.canvas);
        paint.strokes++;
        paint.colors.push(this.strokeStyle);
        if (paint.colors.length > 12) paint.colors.shift();
        return originalStroke.apply(this, args);
      };
      const originalFillRect = CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect = function(...args) {
        paintFor(this.canvas).fillStyle = this.fillStyle;
        return originalFillRect.apply(this, args);
      };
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
        pinCanvas: () => { pinnedCanvas = document.querySelector('canvas'); },
        canvasSnapshot: () => ({
          ...paintFor(document.querySelector('canvas')),
          sameCanvas: pinnedCanvas === document.querySelector('canvas'),
        }),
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
  checks.push("Headless test page is visible and focused before UI checks");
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

  await productDemoCheck();
  await canvasVisibilityCheck();

  for (const [width, height] of [[1440, 1000], [768, 1024], [375, 812]]) {
    await connection.send("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 3, mobile: false,
    });
    await delay(200);
    const layout = await layoutCheck();
    checks.push(`${width}px product viewport fits; Canvas DPR ${layout.dpr.toFixed(2)}`);
  }
  await connection.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await waitFor("matchMedia('(prefers-reduced-motion: reduce)').matches", "reduced-motion preference");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.prompt-composer')).transitionDuration"), "0s");
  await waitFor("window.__signalSmoke.canvasSnapshot().fillStyle && !window.__signalSmoke.canvasSnapshot().fillStyle.startsWith('rgba')", "Canvas switches to opaque reduced-motion frames");
  checks.push("Reduced motion disables composer transitions and Canvas persistence while retaining the interaction");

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
  await evaluate("document.querySelector('a[href=\"/about\"]').click()");
  await waitFor("document.querySelector('.case-page')", "case study route");
  for (const [width, height] of [[375, 812], [768, 1024], [1440, 1000]]) {
    await connection.send("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 3, mobile: false,
    });
    await delay(200);
    await layoutCheck();
  }
  assert.match(await evaluate("document.querySelector('.case-page').innerText"), /scripted replies/i);
  await evaluate("document.querySelector('a[href=\"/\"]').click()");
  await waitFor("document.querySelector('#signal-prompt')", "product return from case study");
  checks.push("About case study loads with scoped claims and fits mobile, tablet and desktop");
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true });
    await connection.send("Emulation.setEmulatedMedia", { features: [] });
    for (const [name, width, height] of [["product-narrow", 375, 812], ["product-tablet", 768, 1024], ["product-desktop", 1440, 1000]]) {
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
  await connection.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return type === '2d' ? null : original.call(this, type, ...args);
      };
    })()`,
  });
  const requestsBeforeFallback = sessionRequests.length;
  await connection.send("Page.navigate", { url: baseUrl.href });
  await waitFor("document.querySelector('.canvas-fallback')", "Canvas-unavailable fallback");
  assert.match(await evaluate("document.querySelector('.canvas-fallback').textContent"), /unavailable/i);
  await clickButton("Meet Signal ↗");
  await waitFor("document.querySelector('.response-region [role=status]').textContent.startsWith('Scripted response complete.')", "scripted response works without Canvas");
  assert.ok((await evaluate("document.querySelector('.response-region output').textContent")).length > 40);
  assert.equal((await evaluate("window.__voiceSmoke.snapshot()")).microphoneRequests, 0);
  assert.equal(sessionRequests.length, requestsBeforeFallback);
  checks.push("Canvas-unavailable fallback remains visible and scripted interaction completes without media or network calls");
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
