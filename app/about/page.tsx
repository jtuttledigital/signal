import Link from "next/link";
import type { Metadata } from "next";

import { SignalCanvas } from "@/components/signal/SignalCanvas";

export const metadata: Metadata = {
  title: "SIGNAL — Interaction study / John Tuttle",
  description:
    "Designing a continuous motion language for AI presence, response, interruption, and recovery. An independent product prototype by John Tuttle.",
};

export default function AboutPage() {
  return (
    <main className="case-page">
      <header>
        <Link className="wordmark" href="/" aria-label="SIGNAL home">SIGNAL</Link>
        <Link className="system-link" href="/">Try the interaction ↗</Link>
      </header>

      <section className="case-intro">
        <p className="system-eyebrow">John Tuttle / Independent interaction study</p>
        <h1>A continuous visual language for AI.</h1>
        <p>
          How can an assistant communicate a changing interaction without becoming
          another source of visual noise? Signal explores one continuous trace
          that stays recognizable as its behavior changes.
        </p>
      </section>

      <dl className="case-metadata">
        <div>
          <dt>My role</dt>
          <dd>Concept, visual direction,<br />interaction and motion systems</dd>
        </div>
        <div>
          <dt>Built with</dt>
          <dd>React, TypeScript, Canvas 2D<br />AI-assisted implementation</dd>
        </div>
        <div>
          <dt>Current release</dt>
          <dd>Working interaction prototype<br />Public demo uses scripted replies</dd>
        </div>
      </dl>

      <div className="case-stage"><SignalCanvas behavior="responding" /></div>

      <section className="case-section">
        <h2>01 / Design question</h2>
        <div>
          <h3>Keep the interaction understandable as it changes.</h3>
          <p>
            AI assistants move through input, waiting, output, and interruption.
            Signal investigates whether geometry, rhythm, and persistence can
            make those changes legible while preserving a calm visual identity.
            Text labels remain available; motion carries expression rather than
            replacing accessible information.
          </p>
        </div>
      </section>

      <section className="case-section">
        <h2>02 / Motion language</h2>
        <div>
          <table>
            <caption className="sr-only">Interaction states and their motion intentions</caption>
            <thead><tr><th scope="col">Interaction</th><th scope="col">Design intention</th></tr></thead>
            <tbody>
              <tr><td>Presence</td><td>A restrained continuous form suggests availability.</td></tr>
              <tr><td>Attention &amp; input</td><td>Focus and typing open the form; a pause lets it settle.</td></tr>
              <tr><td>Waiting</td><td>Coherent mathematical attractors give structure to the interval.</td></tr>
              <tr><td>Response</td><td>Streaming events draw the signal toward a more ordered expression.</td></tr>
              <tr><td>Completion</td><td>A brief hold and exhale resolve the interaction.</td></tr>
              <tr><td>Interruption &amp; recovery</td><td>Output stops, the trace redirects, and the user can continue or retry.</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="case-section">
        <h2>03 / From concept to code</h2>
        <div>
          <h3>One renderer. Observable events. Continuous behavior.</h3>
          <p>
            The Canvas engine interpolates shared mathematical parameters rather
            than swapping animation clips. React handles interaction state, while
            animation frames remain inside the engine. The product controller
            coordinates the scripted response lifecycle and the existing voice
            session controller, preserving cancellation and stale-event guards.
          </p>
          <p>
            “Reasoning” names the demo’s visible waiting behavior. The visualization
            does not claim access to a model’s private thoughts, confidence, or
            reasoning. Teal and red are appearance preferences; geometry and
            motion carry the behavior in either color.
          </p>
          <p>
            Codex assisted implementation and iteration. The design direction,
            behavior vocabulary, visual decisions, and acceptance criteria are my
            contribution; this is independent portfolio work.
          </p>
        </div>
      </section>

      <section className="case-section">
        <h2>04 / What you can evaluate</h2>
        <div>
          <ul>
            <li>Type, pause, submit, and interrupt a streaming response using typing, Escape, or the visible control.</li>
            <li>Trigger a scripted failure and retry with the original request intact.</li>
            <li>Review presets, attractors, and controlled secondary-path experiments in the System view.</li>
            <li>Use keyboard controls or reduced motion, which retains the same behavior labels and interaction.</li>
          </ul>
          <p>
            The current demo demonstrates the implementation and design intent.
            User comprehension, preference, and usefulness still need testing
            with people; there are no claimed usability results or measured
            product outcomes.
          </p>
        </div>
      </section>

      <section className="case-section">
        <h2>05 / Scope &amp; next step</h2>
        <div>
          <p>
            The public demo generates its replies locally and needs no microphone
            or model API. The existing conversational voice implementation uses
            OpenAI Realtime over WebRTC and a server endpoint restricted to local
            development. Voice controls disclose remote audio processing before
            Start; generated transcripts may include words that were never played.
          </p>
          <p>
            Voice integration has been checked with simulated media and provider
            events. Real microphone audio, audible interruption, echo handling,
            conversational continuity, and live latency remain unverified. A
            deployed preview offers the scripted demo without enabling that local
            voice endpoint.
          </p>
          <p>
            Next I would test whether people can identify the interaction states,
            tune transitions around their observations, then validate voice under
            real latency and interruption in a separately authorized local test.
          </p>
          <div className="case-actions">
            <Link className="system-link" href="/">Try Signal ↗</Link>
            <Link className="system-link" href="/system">Explore the system ↗</Link>
            <a className="system-link" href="https://github.com/jtuttledigital/signal" target="_blank" rel="noreferrer">Source ↗</a>
          </div>
        </div>
      </section>
    </main>
  );
}
