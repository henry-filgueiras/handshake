# 0004 — A motor commitment horizon, and the audio clock as master

**Decision.** Counterparts must issue commands ≥ 12 ticks (120 ms) before they
take effect, irrevocably. Logical time is mapped to the Web Audio clock; the
organism's notes are scheduled on that clock when committed. Human notes
sound at the moment of touch and are timestamped at the next tick.

**Why.** Timing is the medium here. Triggering sound from animation frames
would smear the organism's microtiming by up to 16 ms and the human's by a
frame. The lead also has behavioural meaning (it cannot take back a note once
begun, though it can abandon the rest of a phrase) and a visual one (the
filament that reaches for a reed before it sounds — anticipation that is true
to the mechanism, present for every counterpart alike).

**Cost.** The organism cannot react faster than 120 ms. That is slower than a
musician's ensemble adjustment but faster than a considered reply, and it
never needs to be faster in the present design.
