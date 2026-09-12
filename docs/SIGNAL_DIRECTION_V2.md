# SIGNAL — Direction V2

## Updated thesis

SIGNAL visualizes the quality and progression of interaction between a person and an intelligent system.

The current continuous XY trace remains the baseline identity, but it is not a permanent hard limit. Future expressions may include:

- one dominant path
- restrained subordinate paths
- field contours
- temporary attractors
- layered depth
- structural forms
- restrained color modulation

> One system. Many expressions. Always becoming.

## Practical runtime model

### Level 1 — Universal interaction signals

Works with any AI surface:

- focus
- typing
- typing pause
- submit
- latency
- stream start
- stream cadence
- stream pause
- completion
- interruption
- idle

### Level 2 — Tool and workflow signals

Used when available:

- retrieval start and finish
- tool call start and finish
- file processing
- image generation
- code execution
- multi-step agent progress
- approval or handoff
- background work

### Level 3 — Optional semantic signals

Used only when genuinely available or transparently derived:

- task complexity
- response structure
- branching
- novelty
- confidence proxy
- uncertainty proxy
- convergence
- interaction momentum

SIGNAL must degrade gracefully when Levels 2 and 3 are unavailable.

## Visual direction families

### A. Single Path — Essence

Use for Presence, Attention, simple tasks, and clear resolution.

- one primary continuous trace
- restrained persistence
- minimal crossings
- high coherence

### B. Multi-Path Harmonics — Dialogue

Use when the interaction becomes richer or parallel work appears.

- one dominant path
- a small number of subordinate paths
- paths may split, echo, merge, or converge
- hierarchy must remain clear

### C. Field + Attractors — Thought Space

Use during active cognition and long-running work.

- restrained contour field
- temporary attractor centers
- field supports the trace rather than competing with it

### D. Structural Forms — Moments of Insight

Use when clarity or a meaningful result emerges.

- brief mathematical structures
- never literal icons by default
- appears, holds, then dissolves

### E. Layered Depth — Presence Field

Use when stronger presence or long processing needs ambient continuity.

- controlled depth
- one dominant signal remains readable
- no cinematic or HUD treatment

### F. Adaptive Complexity — Conversation Field

Use when task complexity grows.

- complexity is earned by events
- additional paths appear only when needed
- density decreases as the system converges

## Identity rules

Preserve:

- dark calm environment
- precise typography
- strong negative space
- oscillator and vector-display heritage
- deterministic mathematical generation
- smooth continuity
- restrained persistence
- observable-event-first architecture

Expand carefully:

- path count
- depth
- field behavior
- attractor variety
- color
- semantic modulation

Avoid:

- generic cyberpunk dashboards
- decorative particles without meaning
- equal visual weight across multiple paths
- random path multiplication
- pretending to reveal hidden reasoning
- constant high complexity
- telemetry presented as emotion
- color as the sole semantic carrier

## Path hierarchy

### Primary path

- represents the dominant interaction
- remains the clearest line
- owns the main transition
- stays identifiable in every state

### Secondary paths

May represent:

- alternative branches
- tool activity
- retrieved context
- parallel processing
- residual memory
- supporting harmonics

Rules:

- use the minimum number needed
- remain subordinate
- appear and disappear continuously
- converge or dissolve when no longer relevant

### Field contours

- represent latent influence and context
- remain low contrast
- may gather around active attractors

## Color direction

Cyan remains the baseline identity color.

Color may later reinforce:

- tool class
- convergence
- branch distinction
- temporary semantic emphasis
- interaction intensity

Rules:

- geometry must remain legible first
- no rainbow-by-state system
- no color dependency for accessibility
- richer color belongs to active complexity, not idle decoration

## Naming

Keep SIGNAL as the working project name for now.

Do not rename until:

- the three-level product model is demonstrated
- adaptive path behavior exists
- the portfolio story is drafted
- the visual identity is stable

## Portfolio model

### Product Experience

A credible AI interaction surface driven by observable events.

### SIGNAL Engine

A reusable visual interaction component.

### SIGNAL Lab

A design and tuning environment for behaviors, paths, fields, attractors, accessibility, and reduced motion.

## Roadmap

### Phase A — Documentation alignment

- add this document
- update AGENTS.md with compact durable rules
- update SIGNAL_BUILD_PLAN.md
- keep the current implementation stable

### Phase B — Runtime event model

Create typed observable event inputs.

### Phase C — Adaptive expression layer

Map events into:

- energy
- coherence
- convergence
- branching
- focus
- continuity
- complexity
- persistence

### Phase D — Multi-path prototype

Add one controlled secondary-path use case, then refine its history-aware
divergence and rejoining grammar on `/system` before broader integration.

### Phase E — Field and structural moments

Refine fields, attractors, and completion convergence.

### Phase F — Color exploration

Add restrained semantic color only after monochrome geometry is approved.

### Phase G — Portfolio integration

Deploy the product, Engine/Lab surface, motion recording, and case study.

## Next Codex task — documentation alignment

```text
Read AGENTS.md, README.md, docs/SIGNAL_BUILD_PLAN.md, docs/SIGNAL_MOTION_SEMANTICS.md, and docs/SIGNAL_DIRECTION_V2.md.

This task is documentation and architecture alignment only.

Do not change rendering code.
Do not change presets.
Do not change the Product Shell.
Do not add dependencies.
Do not add routes.
Do not implement multi-path rendering yet.

Update the repository documentation to reflect the expanded direction.

1. AGENTS.md
Add compact durable rules:
- observable interaction events are the primary runtime inputs
- no privileged model reasoning is required
- one dominant primary path remains the baseline
- restrained subordinate paths may appear when semantically justified
- the primary path must remain dominant
- complexity should emerge only when the interaction earns it
- geometry must remain legible before color is added
- preserve one coherent visual species

2. docs/SIGNAL_BUILD_PLAN.md
Add:
- Level 1 universal interaction events
- Level 2 tool/workflow events
- Level 3 optional semantic signals
- progressive enhancement and graceful degradation
- adaptive expression layer
- primary, secondary, and field hierarchy
- future multi-path prototype phase
- Product Experience / Engine / Lab portfolio model

3. docs/SIGNAL_MOTION_SEMANTICS.md
Clarify:
- one continuous path remains the baseline identity, not a permanent hard limit
- multiple coordinated paths may appear when semantically justified
- the primary path must remain dominant
- complexity must resolve as the interaction converges
- visual expression may represent the interaction field rather than hidden model thought

4. README.md
Add a concise summary:
- what SIGNAL is
- what is implemented
- what Direction V2 adds
- why the system remains practical and deployable

Cross-reference documents rather than duplicating them.

Run:
- npm run lint
- npx tsc --noEmit --ignoreDeprecations 6.0
- npm run build
- git diff --check

At completion report:
1. files modified
2. durable rules added
3. architecture language added
4. inconsistencies resolved
5. verification results
6. recommended first implementation task
```
