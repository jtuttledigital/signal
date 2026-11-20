import assert from "node:assert/strict";
import test from "node:test";

import { SignalResponseRunner, createDemoResponseProvider } from "./signal-response.ts";

const request = { prompt: "What is Signal?", attempt: 0 };

function recorder() {
  const events = [];
  return {
    events,
    callbacks: {
      onStart: () => events.push("start"),
      onDelta: (text) => events.push(text),
      onComplete: () => events.push("done"),
      onError: () => events.push("error"),
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function collect(iterable) {
  const result = [];
  for await (const item of iterable) result.push(item);
  return result.join("");
}

test("scripted runner starts on the first nonempty delta and completes once", async () => {
  const output = recorder();
  await new SignalResponseRunner().start({
    async *stream() { yield ""; yield "one"; yield "two"; },
  }, request, output.callbacks);
  assert.deepEqual(output.events, ["start", "one", "two", "done"]);
});

test("cancellation retains partial output and rejects late chunks and completion", async () => {
  const gate = deferred();
  const output = recorder();
  const runner = new SignalResponseRunner();
  let signal;
  const pending = runner.start({
    async *stream(_request, abort) {
      signal = abort;
      yield "partial";
      await gate.promise;
      yield "late";
    },
  }, request, output.callbacks);
  await new Promise(setImmediate);
  runner.cancel();
  gate.resolve();
  await pending;
  assert.equal(signal.aborted, true);
  assert.deepEqual(output.events, ["start", "partial"]);
});

test("a replacement request keeps ownership when the cancelled provider fails later", async () => {
  const gate = deferred();
  const old = recorder();
  const next = recorder();
  const runner = new SignalResponseRunner();
  const pending = runner.start({
    async *stream() { yield "old"; await gate.promise; throw new Error("late failure"); },
  }, request, old.callbacks);
  await new Promise(setImmediate);
  await runner.start({ async *stream() { yield "new"; } }, request, next.callbacks);
  gate.resolve();
  await pending;
  assert.deepEqual(old.events, ["start", "old"]);
  assert.deepEqual(next.events, ["start", "new", "done"]);
});

test("cancellation during the start callback prevents its already yielded delta", async () => {
  const runner = new SignalResponseRunner();
  const output = recorder();
  let closed = false;
  await runner.start({
    async *stream() {
      try { yield "never shown"; }
      finally { closed = true; }
    },
  }, request, {
    ...output.callbacks,
    onStart() { output.events.push("start"); runner.cancel(); },
  });
  assert.deepEqual(output.events, ["start"]);
  assert.equal(closed, true);
});

test("a provider failure preserves its partial output and never completes", async () => {
  const output = recorder();
  await new SignalResponseRunner().start({
    async *stream() { yield "partial"; throw new Error("failure"); },
  }, request, output.callbacks);
  assert.deepEqual(output.events, ["start", "partial", "error"]);
});

test("empty and oversized responses report failure without completion", async () => {
  for (const chunks of [[], ["x".repeat(20_001)]]) {
    const output = recorder();
    await new SignalResponseRunner().start({
      async *stream() { yield* chunks; },
    }, request, output.callbacks);
    assert.deepEqual(output.events, ["error"]);
  }
});

test("recovery fails once, then retries the same immutable request successfully", async () => {
  const provider = createDemoResponseProvider({ work: 0, chunk: 0 });
  const fixture = Object.freeze({ ...request, scenario: "recovery" });
  await assert.rejects(collect(provider.stream(fixture, new AbortController().signal)), /Scripted connection failure/);
  const result = await collect(provider.stream({ ...fixture, attempt: 1 }, new AbortController().signal));
  assert.match(result, /connection is back/);
  assert.match(result, /scripted for the demo/);
  assert.equal(fixture.attempt, 0);
  assert.equal(fixture.prompt, request.prompt);
});

test("the interruption fixture is a disclosed reply with all three cancellation controls", async () => {
  const provider = createDemoResponseProvider({ work: 0, chunk: 0 });
  const result = await collect(provider.stream({ ...request, scenario: "interruption" }, new AbortController().signal));
  assert.match(result, /Start typing, press Escape, or use Interrupt/);
  assert.match(result, /scripted reply/);
});

test("scripted waits abort immediately during preparation and between chunks", async () => {
  const preparing = new AbortController();
  const pending = collect(createDemoResponseProvider({ work: 10_000, chunk: 10_000 }).stream(request, preparing.signal));
  preparing.abort();
  await assert.rejects(pending, { name: "AbortError" });

  const streaming = new AbortController();
  const iterator = createDemoResponseProvider({ work: 0, chunk: 0 }).stream(request, streaming.signal);
  assert.equal((await iterator.next()).done, false);
  streaming.abort();
  await assert.rejects(iterator.next(), { name: "AbortError" });
});
