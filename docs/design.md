# How Regex Doctor proves a fix

Regex Doctor replaces a slow JavaScript regex with a fast one. That is only useful if the new regex matches exactly like the old one, so most of the design follows from one rule: a fix is never applied because it looks right, only because it was proven.

## Guess first, prove after

[`repair.ts`](../src/repair.ts) is a list of small rewrites: add a `(?!\w)`, exclude the next letter from a loop, drop a redundant branch, unroll a nested loop. None of them has to be correct in general. They only produce candidates.

Candidates are ranked by how much backtracking is left, and the promising ones go to [`equal.ts`](../src/equal.ts). A candidate that cannot be proven equal to the original is thrown away. A bad rewrite rule therefore costs time but cannot produce a wrong fix, as long as the proof itself is right.

The search is capped at 600 candidates, five rounds and eight proven candidates per round. There is a five-second limit too, but it is a safety margin: counting attempts keeps the result from depending on the speed of the machine.

## Equal means more than "accepts the same strings"

Two regexes can accept the same strings and still behave differently. `a|ab` and `ab|a` match different parts of `ab`. Code that calls `replace` or `split` sees the match position, the capture groups and the matches that follow, so all of those have to agree.

The proof runs both regexes side by side on the same input, one letter at a time. Each side keeps its live paths in priority order, which gives the same answer as a backtracking engine without the backtracking (Pike, 1987).

## Making the state space finite

Capture groups store positions, and positions grow without bound. A naive state would never repeat.

What matters is not the position itself but which positions are equal to each other. Before a state is stored, its positions are renamed in order of first appearance. Two states with the same pattern of equalities become the same state, and the search ends.

Letters get the same treatment. Characters that no part of either regex can tell apart are merged into one, so the walk covers a handful of classes instead of all of Unicode.

If the two sides ever record a different match, walking back through the states gives a string on which they differ.

## Lookarounds

A long lookahead does not fit in this walk. The proof does not try to work out whether it holds. It uses a weaker fact: the same lookaround at the same place gives the same answer on both sides. Both answers are tried.

This means equality can still be proven, but a difference cannot. The lookaround might never give the answer that led to it. In that case the result is "unknown", not "different". It also means the lookaround itself cannot be rewritten. More than four distinct lookarounds, or one that contains a group, is also "unknown".

## Reporting only what really slows down

Finding slow regexes works the same way: theory proposes, a run confirms. The ambiguity test (Weber and Seidl, 1991) finds two ways to read the same text. The tool then builds a string from it and runs it in an engine that counts steps. If the step count does not grow, nothing is reported as slow.

When the automaton gets too large, the analysis is repeated on a looser version of the regex. If the looser version is clean, so is the original.

## What this costs

- "Unknown" is a normal answer. The proof stops after 20,000 states.
- Regexes with backreferences get no fix.
- Most slow regexes have no fix. Of 2,692 in the [measurement](../README.md#measurements), 654 became linear and 87 got lighter.
- A `lastIndex` set by hand is outside the proof.

The proof code can have bugs as well. The tests compare its verdict with Node's own engine on 20,000 random pairs, and the pairs change on every CI run.
