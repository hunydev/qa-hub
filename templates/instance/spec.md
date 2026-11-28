# <Service> — expected behavior (<version>)

<!--
  The QA agents judge every report against this document:
    differs from the spec → bug · not covered → asked to the supervisor · out of scope → explained, no ticket.
  Write it so a careful stranger could decide "bug or not" without asking you:
  - one rule per line, with numbers and boundaries ("1–80 characters", "30 min to 4 h", "back-to-back is allowed")
  - UI text exactly as shown (buttons, toasts, error messages)
  - interpretation rules (time zone, currency, rounding, sort order)
  - feature IDs (F1, F2 …) so cases and tickets can refer to them
  - an "Out of scope" section — required
-->

## F1. <Feature>
- Input: …
- Rules
  - …
- On success: <what the user sees, exact text>
- On failure: <error text>

## F2. <Feature>
- …

## Out of scope
- <not implemented yet>
- <known limitations of the test environment>
