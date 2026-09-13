// Start the local app first, then run: node scripts/voice-browser-smoke.mjs
// Uses an installed Chrome and Node's native CDP/WebSocket support. No live calls.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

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
  assert.equal((await evaluate("window.__signalSmoke.snapshot()")).microphoneRequests, 0);
  checks.push("Fixture supports speech/button/Escape interruption, retained cut-in utterance, restart and simulated visibility cleanup");
  // The caller navigates away with the session active, exercising hook teardown.
  await click("Start fixture");
  await state("voiceSession", "connected");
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
  // Fail closed: this script validates the unavailable provider and local fake.
  // No browser API endpoint or remote request may exercise a cost-bearing service.
  connection.on("Fetch.requestPaused", async ({ requestId, request }) => {
    const url = new URL(request.url);
    if (url.origin !== baseUrl.origin || url.pathname.startsWith("/api/")) {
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
      let microphoneRequests = 0;
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async () => {
          microphoneRequests++;
          throw new DOMException('Smoke tests must not request real capture', 'NotAllowedError');
        };
      }
      window.__signalSmoke = {
        snapshot: () => ({
          microphoneRequests,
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
  assert.equal(initialListeners.microphoneRequests, 0, "No capture before explicit Start");
  assert.match(await evaluate("document.querySelector('.voice-controls').innerText"),
    /unavailable|not configured|not connected|setup|no.*provider/i,
    "Product honestly identifies missing live voice setup");
  await clickButton("Start conversation");
  await waitFor("document.querySelector('.voice-controls__notice')", "configuration fallback");
  assert.match(await evaluate("document.querySelector('.voice-controls').innerText"), /mic(?:rophone)?\s*(?:is\s*)?off/i);
  assert.equal((await evaluate("window.__signalSmoke.snapshot()")).microphoneRequests, 0);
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

  for (let index = 0; index < 2; index++) {
    await evaluate("document.querySelector('a[href=\"/system\"]').click()");
    await waitFor("document.querySelector('#system-behavior')", "system route");
    await clickButton("Responding", "document.querySelector('[aria-label=\"Signal behavior\"]')");
    await waitFor("document.querySelector('#system-behavior').textContent === 'Responding'", "existing behavior controls");
    await layoutCheck();
    if (index === 0) await fixtureCheck();
    else await waitFor("document.querySelector('#voice-fixture').dataset.voiceSession === 'disconnected'", "fixture remount starts disconnected");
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
    limitations: "Unavailable-provider/local-fixture checks only. No real microphone, audible output, paid calls, or acoustic latency measurements." }, null, 2));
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
