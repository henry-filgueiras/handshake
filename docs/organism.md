# The organism

A description of the adaptive counterpart as built. Everything here
corresponds to code in `src/agents/adaptive/`; constants are in `params.ts`.

## What it receives and what it can do

Each tick it is given the impulses that occurred on the substrate
(`site`, `energy`, onset or release — no author) and read-only views of the
activation and warmth fields. It may issue motor commands: excite site *s*
with energy *e* at a tick at least 120 ms in the future, optionally sustaining.

## Mechanisms

**Perception** (`perception.ts`). Impulses it commanded itself are recognised
by efference copy and set aside. The rest pass through two imperfections:

- *Loudness adaptation.* A loud impulse raises the detection threshold, which
  then halves every 6 s. Quiet gestures soon after loud ones are not heard at
  all.
- *Attention.* A centre that is pulled toward each perceived impulse. Impulses
  more than four sites from it may be mislocated by one site.

**Phrasing** (`organism.ts`). Perceived onsets are grouped into a phrase,
closed after silence of 2.2× the phrase's median inter-onset interval
(0.45–1.6 s), or when eight notes are held in working memory. A phrase is
encoded as a *shape*: site intervals, inter-onset ratios (with 4 % timing
noise), long/short — so the same figure elsewhere or at another tempo is the
same shape.

**Motif memory** (`memory.ts`). Ten motifs at most. A new phrase reinforces
the most similar motif if similarity ≥ 0.78, overwriting its pitches with the
latest rendition; otherwise it is stored, evicting the weakest. Each motif has
a *strength* (decays over minutes; slower once consolidated) and a
*habituation* (rises with each hearing or playing, decays in ~30 s). Two
motifs are innate, generated from the seed: its own voice before it has heard
anything.

**Conventions** (`memory.ts`). Associations across a turn: "when I play X they
play Y" (used to predict) and "when they play X, answering Y was worth v"
(used by the `answer` strategy). Each new observation weakens the others.

**Interaction frames** (`frames.ts`). A belief over three readings of the
situation — `alternate` (we take turns), `together` (we sound at once),
`absent` (the other is not addressing me) — updated by likelihoods for
observable evidence: a reply after my phrase, an onset during it, silence,
related or unrelated content, being left room, the other stopping when I join.
Old evidence leaks away and no frame drops below 2 %. **The belief is sampled,
not maximised, whenever it matters**: whether to give way when the other
starts over me, whether to play along during the other's phrase, how keen to
respond.

**Expectation and outcome** (`organism.ts`). After playing, it expects a reply
within a window learned from past reply latencies, and predicts its content
(from a convention, else "they will repeat what they last played"). The
outcome — reply or silence, on time or on top of it, how similar to the
prediction — becomes a reward: any reply is worth something; a reply of
*moderate* surprise is worth most.

**Policy** (`policy.ts`, `strategies.ts`). Context is how familiar the heard
phrase is: `novel`, `familiar`, `saturated` (recognised but over-used), or
`silence`. Strategies: `mirror`, `shift` (transpose), `answer` (a learned
reply), `vary` (bend, swap, reverse, stretch), `extend` (add a note),
`truncate` (leave the last note unplayed), `offer` (recall another motif or
recombine two into a new one), `reprise` (its own last phrase), `rest`. Every
strategy generates a concrete proposal first; then one is drawn by softmax
over: learned value + optimism for the untried − motor cost − recent-use
penalty − a discount if the sampled frame is `absent`. Values move toward
rewards and relax to their priors with a four-minute half-life.

**Motor** (`organism.ts`). Preparation time grows with phrase length and is
shorter for familiar material. A reply enters on a multiple of the other's
pulse. Loudness follows the other's. Notes cost stamina; rest restores it. If
the other starts while notes remain and the sampled frame is not `together`,
the rest of the phrase is dropped.

**Playing along.** If the frame sampled when the other's phrase begins is
`together` and their intervals are steady, it predicts their next onset and
places a note there, a few sites away.

**Initiative.** In silence, a hazard of acting unprompted rises after about
5 s, scaled by stamina, by how worthwhile calling out has recently been, and
reduced when `absent` dominates. It never reaches zero.

## Why these and not more

The brief's list of candidate mechanisms is long. These were chosen because
they *interact*: habituation changes context, context changes strategy,
strategy changes what the human hears, the human's timing changes the frame
belief, the frame belief changes whether the organism waits. Curiosity as a
separate drive, an explicit model of the human, and attention to the warmth
field were left out (see observations § Left unimplemented).

## Where its mistakes come from

- It can mishear (threshold, blur) and mis-segment (a pause inside your phrase
  ends it; a ninth note starts a new one).
- It can take two different phrases for the same motif, and lose a motif to
  make room for another.
- It can read one interruption as the start of a convention of overlapping —
  or one silence as departure.
- With small probability it acts on a frame it mostly does not believe.
- It tires.

Each of these is visible in the observatory at the moment it happens.

## What it does not have

No representation of the human, of apology, of offence, of being liked. No
state whose purpose is to be shown. No timers that schedule events. No access
to anything that is not on the substrate.
