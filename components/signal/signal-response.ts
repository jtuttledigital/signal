/** Scripted text is an observable input; it never supplies animation parameters. */
export type SignalDemoScenario = "conversation" | "interruption" | "recovery";

export interface SignalResponseRequest {
  readonly prompt: string;
  readonly attempt: number;
  readonly scenario?: SignalDemoScenario;
}

export interface SignalResponseProvider {
  stream(request: SignalResponseRequest, signal: AbortSignal): AsyncIterable<string>;
}

export interface SignalResponseCallbacks {
  onStart(): void;
  onDelta(text: string): void;
  onComplete(): void;
  onError(): void;
}

/** Aborting and checking ownership also protects against sources that ignore abort. */
export class SignalResponseRunner {
  private generation = 0;
  private controller: AbortController | null = null;

  cancel(): void {
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
  }

  async start(
    provider: SignalResponseProvider,
    request: SignalResponseRequest,
    callbacks: SignalResponseCallbacks,
  ): Promise<void> {
    this.cancel();
    const generation = this.generation;
    const controller = new AbortController();
    this.controller = controller;
    const current = () => generation === this.generation && !controller.signal.aborted;
    let started = false;
    let characters = 0;

    try {
      for await (const text of provider.stream(request, controller.signal)) {
        if (!current()) return;
        if (!text) continue;
        characters += text.length;
        if (characters > 20_000) throw new Error("Response limit exceeded");
        if (!started) {
          started = true;
          callbacks.onStart();
        }
        if (!current()) return;
        callbacks.onDelta(text);
        if (!current()) return;
      }
      if (current()) {
        if (!started) throw new Error("Empty response");
        callbacks.onComplete();
      }
    } catch {
      if (current()) callbacks.onError();
    } finally {
      if (generation === this.generation) this.controller = null;
    }
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export function createDemoResponseProvider(
  timing = { work: 1_800, chunk: 48 },
): SignalResponseProvider {
  return {
    async *stream(request, signal) {
      await wait(timing.work, signal);
      const prompt = request.prompt.toLowerCase();
      let text: string;
      if (request.scenario === "recovery") {
        if (request.attempt === 0) throw new Error("Scripted connection failure");
        text = "The connection is back. Your request was kept, so you could retry without starting over. The same continuous signal settles, then returns to a quiet presence. This recovery was scripted for the demo.";
      } else if (request.scenario === "interruption" || /interrupt|stop/.test(prompt)) {
        text = "You can interrupt me at any point. Start typing, press Escape, or use Interrupt below. The current response stops immediately and the signal redirects toward your new input. A late response from the previous turn cannot take control again. Notice how the same trace holds its identity through that change. This longer scripted reply gives you time to try it.";
      } else if (/motion|behav|work|state/.test(prompt)) {
        text = "One continuous trace changes its geometry, rhythm, and persistence as the interaction changes. Typing opens it into listening. Waiting introduces a coherent attractor. Streaming draws it toward a more ordered form. Completion holds briefly, then exhales. These are scripted responses to observable events, not a view into a model’s thoughts.";
      } else {
        text = "This is a scripted local demo. SIGNAL uses one continuous trace to express attention, cognition, response, and resolution. Try typing, sending a message, or interrupting this reply. The words and timing are scripted, without implying that a model is running.";
      }
      for (let index = 0; index < text.length; index += 3) {
        await wait(timing.chunk, signal);
        yield text.slice(index, index + 3);
      }
    },
  };
}

export const DEMO_RESPONSE_PROVIDER = createDemoResponseProvider();
