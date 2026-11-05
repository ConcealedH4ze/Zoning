# OCPDC Zoning: Features and Quality-of-Life Ideas

Based on the current state report (30 October 2026) and the README. Focus: making the system easier and simpler to use for older or less tech-comfortable staff.

## Where older or less tech-savvy staff will probably struggle

- **There is no Save button.** Autosave and automatic completion are good engineering, but people used to Excel or paper often don't trust a form that never asks them to save. The only reassurance is a small indicator and one quiet toast.
- **The vocabulary is technical.** Examples are "Draft," "Missing 3," "Submitted" versus "Complete," "Awaiting decision," "Scans as Not valid yet," and "Keep theirs / Keep mine."
- **Barangays are created when focus leaves the field, and there is no delete.** One typo can create a permanent wrong barangay.
- **The Required message and 422 behavior are invisible.** A person who blanks a required field on a complete record just sees their typing "not stick."

## Easy-to-use quick wins

1. **Text size toggle (A / A+ / A++)** in the top bar, saved per user, plus an optional high-contrast mode. This is probably the single most helpful change for older eyes.
2. **A big, friendly "Done" button** in the form footer. It would only confirm and close ("Everything is saved. Back to list"). It wouldn't change the logic, since autosave stays, but it gives people the closure they expect.
3. **An unmissable saved indicator**, such as "✔ All changes saved at 10:42 AM" in plain, large text. It would show a clear warning in a different color if a save fails or the network drops.
4. **A plain-language pass on all labels:**
   - "Missing 3" → "3 things still to fill in," with a link that jumps to the first one.
   - "Draft" → "Not finished yet."
   - "Submitted" → "Sent to Zoning Administrator."
   - "Keep theirs / Keep mine" → "Use \[Name\]'s version / Use my version," with a one-line explanation of what happened.
5. **A "Required" explanation that stays visible.** If a required field is blanked on a complete record, show "This can't be left empty because the record is already finished," not just "Required."
6. **A session timeout warning.** Show "You'll be signed out in 2 minutes — Stay signed in" before the 30-minute idle logout. It also helps on shared PCs.
7. **Login conveniences:** a show-password eye, remembering the username, and a plain message on the login page like "Forgot your password? Ask your Administrator."
8. **A confirmation step on destructive actions** (delete a draft). It should name the record: "Delete draft 'LC-2026-0412'? This can't be undone."
9. **Barangay safety.** Instead of silently creating on blur, show "Add 'Brgy. 77 – Blur Barangay' as a new barangay? \[Yes, add\] \[No, let me fix\]." A "Did you mean…?" suggestion when the name closely matches an existing one would also prevent typo duplicates.

## Feature ideas that fit this system

### Guided mode

- A step-by-step form option ("Step 2 of 5: Property details") for people who find a long form overwhelming. The single-page form stays as the default for experienced users.
- A "What's next?" box on each record that says what to fill in, in order, in a sentence.

### Help in context

- A small **?** next to each field with an example ("Land area in square meters, e.g. 250").
- A one-page, large-print cheat sheet the office can tape to the desk, linked from the Help menu so it prints from the app.
- A short built-in tour on first login, for each role.

### Finding and continuing work

- A **"Continue where I left off"** card on the dashboard showing the last 3 records you touched.
- A big, simple search box labeled "Find a record by number or owner name" that is the first thing on every registry. Filters and sorting would be tucked behind "More options."
- A **"Copy from a previous record"** button. The existing duplicate-to-prefill hint suggests this is half-built.

### Reducing mistakes

- A **next document number suggestion** ("Last number used: LC-2026-0411") to reduce duplicates. The README mentions a last-used hint, so this would be making it more prominent.
- Gentle **warnings in plain words** for odd values: a land area of 0, a date in the future, or a building coverage larger than the land area (this last warning exists but could be worded more clearly).
- **Undo for the last change**, a Ctrl+Z-style "Undo" in the toast after an edit. The audit log already stores old values.

### Printing

- A **print-friendly record summary** (one page) that mirrors the paper layout, so people can check against paper. This is a cheaper step than the full permit layout in the open questions.

### Staying informed (no email on an offline system)

- An in-app **bell or "To do" list**. For ZA: "5 LCs waiting for your decision." For Encoders: "2 of your records were finished by ZA." This also answers the open question about "Needs ZA review."

## Things to hold off on

- A full attachments/scanning feature, a mobile app, or a theme system. The big payoff is simplicity, and these add surface area.
- Changing the logic behind autosave and sticky-complete. Wrapping them in clearer wording (above) is enough.

## Suggested order

1. **Text size, plain-language labels, Done button and a clearer saved message.** These are mostly frontend-only and low risk.
2. **Barangay confirm-before-add and the timeout warning.** These prevent real data problems.
3. **Help tooltips, the cheat sheet and "Continue where I left off."**
4. **Guided mode and the to-do list**, if staff feedback shows they're needed.

> **Caution:** the "Not tested" list in the state report says no real UAT has been done. Put one or two of the older staff in front of the app for 15 minutes before building any of this. Their actual stumbling points will probably re-rank this list.
