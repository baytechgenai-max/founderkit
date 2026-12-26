# 2026-12-12 — Calls from the optimize loop

**Status:** Decided by Claude for the owner, pending owner review. Calls 1 to 3: optimize round 2 (the lead
decided them at the owner's request; this agent recorded and implemented them). Calls 4 to 8: optimize round 4,
decided by Claude while fixing bugs the seeded hunts found. Calls 9 to 11: optimize round 5, decided by Claude
while closing round 4's gaps. Calls 12 to 14: review of 2026-12-13, decided by Claude, pending owner review.
Background: `logs/2026-12-12-optimize.md` (round 1, sections 3 and 6; rounds 2, 4 and 5).

## 1. Missing metrics are not 0

**Decision:** a SaaS metric whose inputs were not entered shows "No data", gets no grade, and
says which input it needs. This holds in the view, the text fallback and so the model context.
Before, with only MRR entered, the summary said "Monthly revenue churn 0% (great)".

**Rationale:** a missing value graded as excellent is misleading.

**How it works** (`code/src/metrics.ts`):

- A blank (absent or non-finite) input is "not entered". An entered 0 is a value and is graded.
- New MRR and churned MRR are both needed for anything built on the month's movement: start MRR,
  growth, churn, NRR, quick ratio, burn multiple, magic number, LTV and LTV:CAC.
- Expansion and contraction MRR refine the movement and count as 0 when blank, and the view shows
  them as 0. Gross margin keeps its documented 80% default, shown in its field; the text summary now
  says when a shown number rests on it.
- Each such metric carries `needs` (e.g. `["churned MRR"]`), and the insights say
  "N metrics have no data yet: enter ... (0 if there was none) to see them."
- `MetricsResult.startMrr` and `netNewMrr` are null until new and churned MRR are entered.
- The view shows blank inputs as empty fields with the placeholder "Not entered", not as 0.

**Not changed:** neither the view nor the tools can clear an entered value back to blank. That
would be a feature, and is out of scope for this loop.

**Tests:** `code/test/core.test.ts` (4), `code/test/money.prop.test.ts` (2 properties: no grade
without data; the `needs` lists are complete, checked by mutation), `backend/test/summaries.test.ts`
(1), `frontend/test/ui.test.ts` (2), and the seeded fuzz now checks null movement for blank inputs.
A/B: 7 fail on the original code and pass on the new code.

## 2. No minifying of the server bundle for 0.1

**Decision:** ship the server bundle unminified in 0.1.0.

**Rationale:** readable stack traces in a local tool are worth more than about 10 ms per chat start.
Revisit if start-up time becomes a complaint. (Measured in round 1: 1.6 MB to 0.9 MB, a median of
113 ms to 98 ms to answer `initialize`.)

## 3. Accept "Stakeholder Name" in CSV import

**Decision:** "Stakeholder Name" and "Stakeholder" name the holder column in CSV import, alongside
"Stockholder Name".

**Rationale:** Carta says "stakeholder" as well as "stockholder"; the existing Carta-style
fixtures already carry a "Stakeholder ID" column next to the name. Header matching stays exact
(after trimming, lower-casing and collapsing spaces), so "Stakeholder ID" is never taken for the
name.

**Tests:** `code/test/csv.test.ts` (1). A/B: fails on the original parser, passes on the new one.

## 4. CSV: read the delimiter, and refuse share counts that read two ways

**Decision:** the CSV import reads its delimiter from the first row with content: a tab, else a semicolon, else a
comma (quoted text does not count). A share count with one `.` and exactly three digits after it ("10.000",
"12.500") is refused with a line-numbered error that names both readings, and so is a single `,` group ("1,500") in
a semicolon file. Unambiguous groupings are accepted: "1.234.567" and Swiss "1'234'567".

**Why:** both were silent wrong share counts, the failure the parser exists to avoid.

- A semicolon file (Excel's CSV wherever the comma is the decimal mark) was split on commas: "Lin;7,175,132" became a
  holder "Lin;7" with 175 shares and no error.
- "10.000" (ten thousand in Germany) was read as 10 shares with no warning. "12.500" was read as 12.5 and rounded
  to 13 with only a warning.

**Alternatives rejected:**

- Guessing the locale from the file: one row with a single group cannot be told apart.
- Reading "1,500" as ambiguous in comma files too: US exports quote "1,500" all the time, and it has always
  meant 1,500.

**Cost:** a share count written with three decimals ("100.000" for 100) is now refused; real share counts are
whole numbers.

## 5. No exponents in founder-facing numbers

**Decision:** amounts from 10^18 up print as "over $1,000,000T" (or "below -$1,000,000T"). Percentages, ratios and
months print as "over 10¹⁸%", "over 10¹⁸x" and so on. Share prices print as "over USD 10¹⁸". This replaces the
exponent form ("$1.0e+18", "4.6e+40%") of rounds 1 and 3.

**Why:** the schemas allow plans that reach these numbers (opex growth of 500% a month for 120 months; an LTV on a
$1T ARPA), and the text fallback printed figures like "peaks at €4.4e+41/month" for 199 of 2,000 seeded extreme workspaces
(about 1 in 10). An exponent is
a garbage token to a founder. Below 10^18 nothing changes: grouped trillions as before.

## 6. Ownership columns add up to 100% on screen

**Superseded by call 12** (review 2026-12-13): the view now shows each row's own rounding, as the text does, with a Total row.

**Decision:** the cap table view rounds the Before and After columns, and the exit Share column, as a whole
(largest remainder at one decimal), so each column shows 100.0% in total. Each figure moves by less than 0.1
points from its own rounding. A tie goes to the earlier row. The SAFE table shows the same figure as the ownership
table. A stake that is real but rounds to nothing shows "<0.1%", not "0%". The tiles, the model's text and the math
are unchanged.

**Why:** row-by-row rounding showed 99.9% or 100.1% in total for about half of realistic cap tables (2,450 of 5,000
seeded ones). Three equal founders read 33.3% each. A founder checking the column sees a cap table that does not
add up. "0%" next to a non-zero payout reads as a bug.

**Alternative rejected:** apportioning the six-holder line in the model's text. It lists only the largest holders,
so it never adds up to 100% anyway.

## 7. Pipeline coverage: never "100%" short of the target, and a ceiling

**Decision:** committed and weighted coverage show whole percents rounded down below 100 (99.6% is "99%"). Above
1,000% they show "over 1,000%". This applies in the view and the text.

**Why:**

- 99.6% printed "weighted pipeline covers 100%" next to "does not cover the target yet".
- A target of a few cents, which the schema allows, printed "Infinity%", "7.07e+21%" or 21-digit percentages.

A stored target below one currency unit is left as it is, not treated as "no target", so no saved data changes
meaning.

## 8. A cap table needs a holder with shares

**Decision:** a cap table whose holders all have 0 shares is refused with the existing message, "The cap table
needs at least one holder with shares.", even when options or a pool exist.

**Why:** the old check counted the pool. Such a table showed "Option pool (unissued) 100%", founders at 0%, and an
exit split that paid no one, while the message already said a holder is needed.

## 9. Share counts are whole numbers

**Status:** decided by Claude (optimize round 5), pending owner review.

**Decision:** holder shares, options granted and the unissued pool are whole numbers from 0 to 10^13.

- **Tools** (model and view): a fraction is refused with "holders.0.shares: Use a whole number of shares (0 or
  more).", in the existing "path: message" form of every validation error.
- **View:** a fraction typed in a share field is rounded to a whole share and saved, with "Shares are whole numbers;
  saved 2." This is the same pattern as months ("Months run from 1 to 120 (whole months); saved 3.").
- **Repair:** a fraction in a hand-edited file is rounded on load (0.4 becomes 0, 2.5 becomes 3), as CSV import has
  always rounded with a warning.
- **CSV import:** a row whose shares round to 0 is skipped with a note, not kept as a 0-share holder. A count above
  10^13 is refused with its line; the import used to save "1e20" past the schema bound.
- 0 stays valid: a listed holder with nothing issued yet.

**Why:** real share counts are whole. With fractions, a table of 0.001 shares priced a round at "over USD 10¹⁸" a
share, a number that is correct and meaningless. With whole shares the capitalization is at least 1 share, so a
price is at most the pre-money valuation ($10^12).

**Alternative rejected:** showing "—" for a degenerate price. It hides the symptom and leaves the cause: the
ownership, SAFE conversions and exit split on fractional shares are just as meaningless.

**Cost:** a stored fraction changes on the next load (by less than half a share). No workflow writes one: the view's
share inputs step by 1 and CSV import already rounded.

## 10. Stated amounts below one currency unit show cents

**Decision:** a stated pipeline amount (the target, committed and weighted money, cheque sizes, stage totals) below
one currency unit shows cents ("$0.40") or "<$0.01", in the view, the brief and the text (`fmtAmount`). Computed
figures elsewhere keep `fmtMoney`, which rounds to whole units.

**Why:** a target of $0.004, which the schema allows, read "of the $0 target", so a target looked unset or broken.

**Alternatives rejected:**

- Refusing targets below 1 at input: call 7 keeps stored targets as they are, and the display would still need the
  fix for existing files.
- Changing `fmtMoney` everywhere: float residue in computed sums (round 3) would then show as "<$0.01" instead of
  "$0".

## 11. CSV: refuse a file whose delimiter cannot be told

**Decision:** the delimiter is chosen from up to 50 rows with content:

1. A header row that names a name and a shares column under exactly one delimiter decides.
2. Otherwise, the delimiter that splits every row. If several do, the one with a steady field count.
3. If none splits every row, the one that splits the first row, else the one that splits the most rows.
4. A tie goes to the reading with more plausible rows: a share count, and a name that shows no missed delimiter.
5. If it is still tied, the import is refused, with nothing imported: "Line N: can't tell whether this file is
   separated by commas or semicolons, so nothing was imported. Add a header row with "Name" and "Shares" columns, or
   put names that contain a comma, semicolon or tab in double quotes."

**Why:** round 4 read the first row only. A comma file whose header had a stray ";" ("Notes; internal") or whose
first row had an unquoted ";" or tab was split on it, and every row failed. A guess between two equal readings
could import wrong names or share counts, the failure the parser exists to avoid. One clear refusal that says how to
fix the file is better than per-row errors that blame the numbers.

**Cost:** in the round 5 fuzz, 125 of 20,000 files were refused, about 1.5% of the header-less ones, each with every
row reading two ways (such as "Lin; Ltd,100"). No file with a recognised header was refused. Round 4's parser lost
every row in 1,949 of the same files.

## 12. Ownership figures match the text; a Total row instead of whole-column rounding

**Status:** decided by Claude (review 2026-12-13, `logs/2026-12-13-review.md`), pending owner review. It replaces
call 6 for the cap table view.

**Decision:** each ownership figure (Before, After, the SAFE table's Ownership and the exit Share) is rounded on its
own, `fmtStakePct`, which is the figure the text summary gives the model. The ownership and exit tables end with a
Total row, the exact sum (100%), and a note says the rows are rounded on their own and can add up to 99.9% or
100.1%. "<0.1%" for a real stake that rounds away stays.

**Why:**

- Call 6 showed a figure the model never saw. Three equal founders read 33.4%, 33.3% and 33.3% on screen and 33.3%
  each in the text, and 126 of 1,500 seeded workspaces disagreed on at least one holder. A founder who asks the
  assistant about a stake gets a number that differs from the one on screen.
- Largest remainder breaks ties by row order, so equal stakes looked unequal: a false statement about who owns
  more.
- Apportioning the text as well (call 6's rejected alternative) would put a display adjustment into the numbers the
  model treats as fact.

**Cost:** a column's rows can add up to 99.9% or 100.1% again, now with the Total row and the note next to them,
the usual "figures may not sum due to rounding" practice. `apportion()` stays in the core (tested) but the view
no longer uses it.

## 13. No minor unit, no decimals: "<¥1"

**Status:** decided by Claude (review 2026-12-13), pending owner review.

**Decision:** a stated amount below one unit in a currency without a minor unit (JPY, KRW, VND, CLP and the other
zero-decimal codes in CLDR, read through `Intl`) shows "<¥1" (or ">-¥1"), not "¥0.40". Two-decimal currencies keep
call 10 ("$0.40", "<$0.01"). Three-decimal currencies keep cents' precision, as before. An unknown code counts as
two decimals. `fmtMoney` already rounds to whole units, so `fmtAmount` was the only place that showed a minor unit.

**Not changed:** share prices keep 4 decimals in every currency ("JPY 0.4000"): a conversion price per share is a
fraction by nature, even in yen.

## 14. A save whose lock was taken over is refused

**Status:** decided by Claude (review 2026-12-13), pending owner review.

**Decision:** a lock held past 10 s is still taken over (a hung holder must not block saves). The holder, if it
wakes, re-reads its lock before the rename and, if the lock is no longer its own, refuses its write: "Not saved:
another FounderKit process took over the workspace lock (...) while this save was running, because it took too
long. Nothing was changed by this save; try again."

**Why:** before, the holder renamed its copy over the newer save, silently losing it. A refused save is visible and
can be retried; a lost one is not. The check and the rename are two steps, so a takeover in between still wins;
the window is the length of a rename instead of the whole save.

**Lock ages:** no file time is used (a network drive or VM stamps it with another clock). A lock from this boot is
aged by the monotonic clock it records; a lock from another machine by how long the waiter has seen it unchanged,
so such a lock left by a crash now costs the next save up to 10 s once, even when its file time is old.

**Amended 2026-12-26 (round 39, log `logs/2026-12-26-r39-founder-tmp-litter.md`):** the same `LockLost` refusal
now also applies when the holder's own lock is within 250 ms of the stale time (a waiter may take it over from
the stale time on, so the rename must start clear of it), and the lock is checked before an unreadable workspace
is moved aside, not only before the rename. Temp files left by a save that crashed before its rename are removed
by the next save under the lock: one from this boot whose pid is gone (temp names now record the boot), or one
older than 10 minutes. The check and the rename remain two steps (Node has no atomic compare-and-swap rename).
