# Build log

One row per piece of work: when it was asked for, when its pull request opened,
the time between them, and the estimate it was planned against. Times are UTC on
2026-12-12 unless a date is given.

- **Asked**: the time of the request in the project thread (Ari's message, or the
  coordinator's relay of it).
  For work queued behind other work, it is the time the work before it finished.
- **PR opened**: GitHub's `created_at` for the pull request.
- **Elapsed**: Asked to PR opened. The work ran in one Claude Code session
  (Claude Opus 5.5) with no waits on a person inside that interval, so elapsed
  time is agent time. CI and review after the PR opened are not counted; the
  merge time is listed separately.
- **Estimate**: the plan's figure for that work.
  "Original" is the first plan (agent-hours); "revised" is the plan as re-estimated
  at 20:52 after the prototype.

`bash scripts/build-times.sh` prints GitHub's own record for every pull request
(opened, first and last commit, merged), against which the PR column can be
checked. The thread's message times are the record for the Asked column.

| Work | Asked | PR opened | Elapsed | Merged | Estimate |
| --- | --- | --- | --- | --- | --- |
| Research and plan (Claude Doc) | 01:31:32 | doc done 01:39:34 | 8 min | — | — |
| Prototype: parser, checker, printer, WYSIWYG page, CI ([PR 1](https://github.com/aih/text-to-uscode/pull/1)) | 19:58:53 | 20:18:28 | 19.6 min | 20:29:42 | original 16–26 h |
| GitHub Pages deploy ([PR 2](https://github.com/aih/text-to-uscode/pull/2)) | 20:30:52 | 20:31:53 | 1.0 min | 20:34:55 | — |
| README: credit ProseMirror ([PR 3](https://github.com/aih/text-to-uscode/pull/3)) | 20:45:33 | 20:46:30 | 1.0 min | 20:48:53 | — |
| Review, re-estimate, plan update (Claude Doc) | 20:50:19 | doc done 20:52:31 | 2.2 min | — | — |
| Drafting checks, problems panel, quick fixes ([PR 4](https://github.com/aih/text-to-uscode/pull/4)) | 20:52:31 | 20:58:50 | 6.3 min | 21:05:15 | revised 0.5–1 h |
| Corpus coverage: inline syntax, footnotes, section ranges ([PR 5](https://github.com/aih/text-to-uscode/pull/5)) | 20:58:58 | 21:13:59 | 15.0 min | 21:16:44 | revised 1.5–3 h |
| Section picker across the US Code ([PR 6](https://github.com/aih/text-to-uscode/pull/6)) | 21:07:23, started 21:13:59 | 21:20:47 | 6.8 min | 21:25:10 | — |
| Structure toolbar and commands; OLRC download page address; 42/1983 hint; footer with copyright and build commit ([PR 7](https://github.com/aih/text-to-uscode/pull/7)) | started 21:25:10; 42/1983 asked 21:30:26; footer asked 21:32:59, done 21:35 | 21:30:31 | 5.4 min | 21:36:12 | part of the revised 6–14 h remaining |
| One open box, menus, XML pane hidden; worker checks and per-section parsing ([PR 8](https://github.com/aih/text-to-uscode/pull/8)) | 21:36:12; UI asked 21:49:55 | 21:54:05 | 17.9 min | 21:59:59 | revised 0.5–1 h (performance) |
| Title USLM Editor; notice and reload when a newer build is deployed ([PR 9](https://github.com/aih/text-to-uscode/pull/9)) | 22:03:44 | 22:05:19 | 1.6 min | 22:06:37 | — |
| Title and section being edited, at the top ([PR 10](https://github.com/aih/text-to-uscode/pull/10)) | 22:08:29 | 22:10:36 | 2.1 min | 22:15:09 | — |
| Notes and inline quoted content: syntax, parser, printer, view, drafting checks ([PR 11](https://github.com/aih/text-to-uscode/pull/11)) | started 21:59:59 after PR 8; paused 22:03–22:05 and 22:08–22:11 for PRs 9 and 10 | 22:15:36 | 15.6 min, about 10 min of it on notes | 22:24:09 | plan stage 5, 1–2 h |
| Estimates recalibrated in the plan (Claude Doc) | 22:24:48 | doc done 22:26:30 | 1.7 min | — | — |
| Faster As printed view: reused nodes, relative source ranges ([PR 12](https://github.com/aih/text-to-uscode/pull/12)) | started 22:24:09 after PR 11; paused 22:24:48–22:26:30 for the estimates | 22:28:43 | 2.9 min (4.6 less the estimates) | 22:40:38 | 15–30 min (calibrated 22:25) |
| Embeddable editor: mountEditor, toUslm/fromUslm, events, integration guide, example host (added to [PR 12](https://github.com/aih/text-to-uscode/pull/12) while it waited to merge) | 22:27:16 | committed 22:34:40 | 7.4 min, less about 1 min on the plan | | 30–60 min |
| Title number in the location line (PR 12) | 22:31:02 | committed 22:35:31 | 1 min of the interval | | — |
| WCAG 2.2 AA: axe-core scan in CI, fixes, plan stage (PR 12) | 22:31:02, started 22:35:31 | committed 22:38:17 | 2.8 min | | 45–90 min for the stage; the manual pass is still to do |
| PDF printing and download added to the plan (Claude Doc) | 22:37:12 | doc done 22:37:50 | 0.6 min | — | — |
| WCAG 2.2 AA keyboard and reflow pass: skip button, focus outlines, toolbar arrow keys, Escape on hover cards, reflow at 320 px and 200%, status messages, scripted checks, conformance statement (PR 13) | started 22:38:36 | committed 22:46 | 7.5 min | | 45–90 min for the stage, now 10.3 min; no screen reader run |
| PDF printing and download: File › Print with running head and page numbers, File › Download PDF with embedded fonts, `print()`/`toPdf()` (PR 13) | 22:37:12, started 22:46 | committed 22:55:09 | 9 min | | 30–60 min |
| Note topic `editorialNotes` from OLRC USLM 1 flagged on 42 U.S.C. 1983; topic scan over the samples and, in CI, every title of the current release (PR 13) | 22:54:04 | committed 22:57 | 3 min | | — |
| PR 13 CI: the release scan found 7 more topics (appropriations, constitutionality, courtRules, derivation, executiveProclamation, historical, retroactiveDate); Help menu 20 px past the window at 200% zoom on Linux | 22:57:26 | committed 23:01 | 4 min | | — |
| PR 13 merged | — | — | — | 23:01:15 | — |
| Tables in notes: `|=`, `|^`, `|` lines, parser, printer, content comparison, As printed view, PDF; Title 49 printable 523 → 1,071 (PR 14) | started 23:02 after PR 13 | committed 23:12 | 10 min | 23:15:55 | 30–60 min |
| Title 42 keystroke timings: `scripts/title-texts.ts`, `Timings` workflow on OLRC's release 119-154, one page per file in `e2e/timings.mjs`; whole title crashes the renderer (PR 15) | started 23:16 after PR 14 | 23:17:26 (draft), ready 23:30 | 14 min | 23:38:39 | 1–2 h |
| Document size limit: `large-document` warning above 2,000,000 characters, open, paste and typing refused above 10,000,000 (PR 16) | 23:39:56 | 23:42:44 | 2.8 min | 23:45:14 | 15–30 min |
| Python checker: `checker/certcheck.py` (expat, UTF-16 offsets), `checker/textstream.py`, `scripts/certificates.ts`; 11,512 of 11,512 sample certificates pass; 60,493 of 60,493 at release 119-154 in CI (PR 17) | started 23:45:14 after PR 16 | 23:50:37 | 5.4 min | 00:04:11 | 15–30 min |
| Release scan out of PR CI and Pages: `Release scan` workflow on the 1st of January and July and on demand, opening an issue on failure (PR 18) | 00:04:37 | 00:05:20 | 0.7 min | 00:06:26 | — |
| CI and Pages run only when a file the tests or the site read changes; PR 18 merged before these commits reached it (PR 19) | 00:06:46 | committed 00:07 | 1 min | | — |
| Lean 4 proof: `proof/Check.lean`, the check modelled over lists and `check_sound` proved, `Proof` workflow (PR 19) | started 00:05 after PR 17 | 00:09:42 | 4.7 min | 04:26:16 | 30–90 min |
| Profile, validation and currency: `npm run profile` on the three USLM 2 samples, `profile` drafting check, `scripts/currency.sh` in the release scan (PR 20) | started 04:26:16 after PR 19 | 04:30:02 | 3.8 min | 05:06:20 | 15–40 min |
| PR 20 CI: the property test found U+2029, which xmldom 0.9 reads as a line feed; it is written as `&#x2029;` like U+0085 and U+2028, and a test covers every character of the Basic Multilingual Plane | 04:30:33 | committed 04:36 | 3 min | | — |
| Hardening: File › Open a file… (typed text or USLM XML, Ctrl+O), downloads named for the section, user guide (`docs/user-guide.md`, Help › User guide) (PR 21) | started 05:06:20 after PR 20 | 05:09:31 | 3.2 min | | 15–30 min |
| Bills and resolutions: parser, quoted blocks, amending actions, table of contents, appropriations, bill checks, view, PDF, examples (plan stages B0, B1, B2, B5; [PR 22](https://github.com/aih/text-to-uscode/pull/22)) | 2026-12-13 15:45:41 | 2026-12-13 16:07:18 | 21.6 min | | 33–55 min (B0 10–15, B1 12–20, B2 6–10, B5 5–10) |
| Word export and import: `toDocx` with level styles, line numbers and the custom XML part, read-back check; own OOXML reader; `fromDocx` with own-file merge, list labels, tracked-change prompt, comments, text boxes; editor menu and open (plan stages B3, B4; added to PR 22) | started 2026-12-13 16:07:18 after PR 22 opened | committed 2026-12-13 16:14:46 | 7.5 min | | 20–35 min (B3 8–15, B4 12–20) |
| Amendments: `parseAmendment` (House, Senate, second degree, title amendments), `<amendment>` documents, the print reader (`readPrint` over pdf.js), page-and-line, struck-text and structural checks against the measure, File › Open the measure being amended…, sample, Word and PDF (plan stage B6; added to PR 22) | started 2026-12-13 16:14:46 | committed 2026-12-13 16:24:14 | 9.5 min | | 15–30 min |
| Carrying out instructions: `executeBill` on the Code (Title 1 bundled, the library otherwise), `executeAmendment` on its measure, the Changes pane, `redline` and tracked-change Word (plan stage B7; added to PR 22) | started 2026-12-13 16:24:14 | committed 2026-12-13 16:41:25 | 17.2 min | | 15–30 min |
| GovInfo's USLM bills: `printBill`, `billReport`, `scripts/fetch-bills.ts`, `docs/verification/bills-docx.json`, run-in designators, property tests for measures (plan stage B8; added to PR 22) | started 2026-12-13 16:41:25 | committed 2026-12-13 17:03:28 | 22.1 min | | 10–20 min |
| Typed text: selection matches only for a whole word of two or more letters (`src/editor/setup.ts`); a one-letter selection had marked every copy of the letter ([PR 24](https://github.com/aih/text-to-uscode/pull/24)) | 2026-12-14 02:40:38 | 2026-12-14 02:44:20 | 3.7 min | | — |

Total agent time to the end of PR 7: 71 minutes, against an original estimate of
16 to 26 agent-hours for stages 0 and 1 alone.

## Tokens

The session has no token meter it can read. The figures are estimates from the
number of tool calls and the size of the context each one re-reads; the account's
usage page has the measured numbers.

| Up to | Input tokens (mostly cache reads) | Output tokens |
| --- | --- | --- |
| PR 1 | 10–15M | 60–80k |
| PR 4 | 15–20M | 100–130k |
| PR 12 | 40–55M | 280–360k |
| PR 13 | 50–70M | 350–450k |
| PR 14 | 60–80M | 400–500k |
| PR 15 | 65–85M | 420–520k |
| PR 16 | 70–90M | 430–540k |
| PR 17 | 75–95M | 460–580k |
| PR 19 | 85–105M | 500–620k |
| PR 20 | 90–110M | 520–650k |
| PR 21 | 95–115M | 540–680k |
