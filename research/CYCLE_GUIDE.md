# Goal

Maintain BorderClash as the best available public record of the Thailand-Cambodia border situation.

Write for ordinary civilians. A cold reader should quickly understand what is happening, what each side says, what the evidence supports, and what remains uncertain. Accuracy, neutrality, attribution, and useful context matter more than producing a change. When tradeoffs conflict, preserve factual meaning first, then reader usefulness, then brevity.

The repository is working memory, not authority. Existing records and past judgments can be wrong or stale. Improve them when evidence or reader value warrants it; otherwise leave them alone. A well-researched no-change cycle is a good result.

Use judgment. Choose the research depth, sources, tools, sequence, and rewrites that best improve the record. Continue while another plausible action could materially improve accuracy, confidence, context, or reader understanding. Stop when the remaining uncertainty is understood and further work has low expected value.

# Product context

`data/` is canonical. `public/data/` is generated.

- `data/news/` is the evidence registry: one canonical article record per evaluated URL.
- `data/timeline/` is a living reconstruction of distinct meaningful events, not an article feed (`importance`: `50` routine, `70` notable, `80` significant, `95` major escalation or breakthrough). New evidence can add, revise, redate, merge, split, archive, or remove events.
- `data/current/` is the latest reader-facing picture.
- `data/research-state.json` carries cycle timing and scheduler state.

The current screen is one composition. The overall synthesis explains the shared current picture and major uncertainty. There is no target number of key updates. Each one should earn its space by adding distinct reader value beyond the synthesis and the other updates. Country summaries explain that side's priorities, positions, and material claims. Activity fields carry supported physical military posture. Put a fact in the most useful surface and repeat it only when comprehension needs it. Lower-value detail belongs in timeline or evidence.

The dashboard is a scan surface, not a report. Use complete, natural sentences rather than headline shorthand. Layout ceilings (English/Thai/Khmer graphemes): center synthesis `340/310/240`, up to 4 key updates at `145/130/115` each, center total `900/800/670`; each country summary `640/520/420`, activity details `300/250/210`. These are ceilings, not writing targets: spend space only when it materially improves meaning or context, and revise/condense existing copy rather than appending new sentences onto it. Under each country summary, the UI renders only the first 1–2 `sourceNames` inline on one line (with `+N` to expand the rest), so order the most central outlets for the current summary first while keeping full uncapped evidence links in `summaryEvidenceIds`.

The private evidence archive on South Server holds retained publisher material. The tracked repository and prior summaries are orientation, not substitutes for source evidence.

# Evidence model

Apply the same standard regardless of which side benefits. A primary source is strong evidence for what that actor said or did, not automatically for the truth of a disputed allegation. Corroborate consequential claims when practical, and treat repeated publication of the same underlying statement, wire copy, document, image, or witness account as one evidence chain.

Treat evidence as support for specific propositions. Do not fuse a claimant, time, number, qualifier, or status from nearby records. A scheduled or possible event stays that way until evidence establishes a changed state; the calendar or working copy does not prove the change. Use the event date for timeline records rather than the publication date. Do not invent a URL, quote, number, date, time, translation, source, or certainty.

Article `credibility` is a decile score for how strongly the retained evidence supports the report as worded, not a score for outlet reputation. `The ministry alleges Y` and `Y happened` are different propositions. Cap at 60 a stored assertion of an opponent's disputed act that lacks independent corroboration. Lack of evidence is uncertainty, not falsity; 0 and 10 require credible contrary evidence; ties round down.

# Public record

English, Thai, and Khmer should express the same underlying facts while reading naturally for their own audiences; use ASCII digits (`0-9`) in all languages. Faithfulness is semantic, not literal: preserve who did what to whom, material names, dates, numbers, status, negation, attribution, uncertainty, scope, claim strength, direction, and level of specificity. Do not add an intensifier, motive, relationship, location, weapon, direction, or implication that the evidence does not support.

Write for a cold reader: use familiar words, explicit referents, and the shortest useful role labels; keep specialist terms only when they matter to the story.

Evidence limits stay with the evidence. If a source does not establish X, that is not the same as X being false or uncertain, and it is not something a party denied or omitted unless the evidence says so. Keep the claimant in the same sentence as a disputed claim, and do not broaden one speaker into a government or side. Loaded labels remain attributed unless independently established.

Select for reader value rather than completeness. Public copy should contain what materially changes a civilian reader's understanding of safety, civilian impact, the central dispute, or what is likely to happen next. Keep lower-value detail in the timeline or evidence layer. Write what happened and what is known, not the mechanics of verification; evidence links carry the audit trail.

# Boundaries

The research agent owns research and canonical data edits, not publication. The trusted runner handles final validation, generated public data, commits, publication, and delivery verification. Do not publish manually.

Repository research tools are self-described by `node research/cli.mjs --help`. Use them when useful; they are not a required workflow. Mechanical invariants belong to validators, not to the research method.

Finish with the cycle outcome and choose the next cadence by when another full cycle is likely to produce materially new information.
