# 0005 — Canvas 2D, Web Audio, TypeScript, no framework

**Decision.** One 2-D canvas with additive blending for the instrument; plain
DOM built from template strings for the observatory; raw Web Audio nodes; no
runtime dependencies.

**Why.** The scene is about twenty lines and a few hundred dots; Canvas 2D
draws it at display rate with headroom and no shader pipeline to maintain.
WebGL would buy bloom and little else. The observatory is one panel whose
state is "re-render this tab from the log"; a UI framework would outweigh it.
No audio library: the voices are a dozen nodes each and need exact control of
scheduling.

**Revisit if.** The visual direction moves toward volumetric light or
thousands of elements (then WebGL), or the observatory grows editing features
(then a small reactive layer).
