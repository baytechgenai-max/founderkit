# 2026-12-20, round 8: "Use my own company", from a stranger QA of the live demo

A stranger QA of founderkit-a48.pages.dev in own-company mode found five frictions. What changed (branch `r8/founder`):

1. **"No update recorded yet" next to "Your December 2026 update is already recorded".** When the only update
   recorded is this month's, it is not a baseline (a month is never compared with itself), so `previous` was null and
   core `updateFlags` added "No update recorded yet". It now takes `recorded` (an update for this period exists) and
   leaves that line out; the brief says "December 2026 recorded" instead of "no update sent yet". Fixed in core, so
   the view, the model's text and every host agree.
2. **"Ask the assistant to write the words" looked dead** (its note landed 97 px above the viewport at 1280 px,
   1,417 px at 390 px). The demo host no longer offers `message` in own-company mode; the view reads the host's
   capabilities (`canAsk` in `UiContext`: false only when the host said and left `message` out) and hides that button
   and the footer's "Ask for advice on this view". The words section says "Type them here, one item per line: each
   one goes into the update below as you leave the box." The follow-up and intro lines stop mentioning an assistant.
3. **Empty Runway said "Tell the assistant, for example..."**: with no assistant it says "No numbers yet. Type them
   under Assumptions below: the cash in the bank today, what comes in each month, payroll and other monthly costs."
   The empty overview, cap table and term sheet hints drop their assistant clause the same way.
4. **Monthly revenue (Runway) and MRR (Metrics) typed twice.** Decision: different concepts. Runway's revenue is all
   money that comes in each month (subscriptions, services, one-off sales), projected with growth; MRR is recurring
   subscription revenue at month end, which the metrics grade and the investor update reports. A services-heavy or
   pilot-stage company has revenue without equal MRR, so neither field fills the other by itself. Runway's label is
   now "Monthly revenue (all sources)" with a line saying what MRR counts; Metrics says the reverse. When one is
   empty (0) and the other is not, a button offers the copy ("Use Runway's monthly revenue, $20K"); it saves that one
   field, says so in the status ("Take out anything that is not recurring"), and never overwrites a filled field.
5. **"1 updates recorded"**: the import message counts in English (1 shareholder, 0 investors, 1 update).

Also: `?mode=own` opens own-company mode from a link (remembered like the button); `?mode=sample` opens the sample
without forgetting the visitor's choice; a shared `#s=` link wins over both; switching modes drops the parameter.
Landing page link: `https://founderkit-a48.pages.dev/?mode=own`.

Gates (Node 24.22, macOS, `nice -n 10`): `npm run verify` 719/719, 53 files (+5); demo check **58/58** (was 51: +7,
the empty Runway wording, the revenue/MRR labels and the one-click copy, no Ask button in own mode with the typing
hint, the sample keeps its Ask button, only this month recorded, the import counts, `?mode=own`); browser-check
45/45; view-e2e 14/14. View 468.46 kB / 136.09 kB gzip. Not deployed.
