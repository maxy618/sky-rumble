# WORKLOG — Rank I USSR combined-arms update

Owner: this session. `STATE.md` belongs to another agent; do not touch it.
Branch: `main` (origin https://github.com/maxy618/sky-rumble.git). User asked for
commits/pushes of big updates; foreign WIP (`src/world/*`, `STATE.md`,
`tools/qa/`, `src/physics/instructor.ts`, `src/__tests__/instructor.test.ts`)
is left unstaged.

## Scope
| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | 2 more iconic Rank I USSR aircraft, toy-low-poly, max fidelity | in progress | — |
| 2 | Aircraft selection screen before flight | todo | — |
| 3 | Rework cockpit per aircraft (small tweaks allowed) | todo | — |
| 4 | Ground war: trenches, infantry, AA, denser AA near enemy airfield | todo | — |
| 5 | Bombs only where carried, loadouts, weapon selector, drop on attack, bombsight predictor | todo | — |
| 6 | Point victory: kills + bombing + partial base damage; infantry/AA worth less | todo | — |
| 7 | Infantry labelled ЦЕЛЬ, rest of UI English | todo | — |
| 8 | Fix architectural issues found, break nothing | in progress | blueprint cache key, AI spec hardcode |
| 9 | Build + Playwright visual verification | todo | — |
| 10 | Optional Muse Ember live playtest (can watch video) | todo | — |

## Decisions / assumptions
- I-153 «Чайка» (M-62, 4×ShKAS, 2×FAB-100) and LaGG-3 series 11 (M-105PF,
  1×ShVAK + 2×ShKAS, 2×FAB-100) added procedurally; I-16 keeps GLB.
- Base HP 375 kg TNT; FAB-100 = 40 kg TNT -> ~10.7% per bomb, one pass can
  never level a base.
- Score: aircraft 100, base 500 (proportional to damage), AA 25, infantry 5.
- Ground war anchored on the northern front; AA density rises toward the
  enemy airfield.
- Assumed: user's "commit/push big updates" supersedes the old "do not commit"
  note for **my** files only; foreign WIP stays out of the commits.

## Log
- Baseline: build green, preview :4173 serving old dist; working tree dirty.
