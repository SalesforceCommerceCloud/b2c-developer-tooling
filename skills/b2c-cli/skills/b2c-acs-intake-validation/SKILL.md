---
name: b2c-acs-intake-validation
description: Validate a completed Agentic Commerce Search (ACS) discovery questionnaire, the intake form a partner or customer fills in before onboarding. Run it as /b2c-acs-intake-validation. It reads the filled-in form, finds missing, placeholder, or contradictory answers and asks for them with guidance on where to find each value and why it matters, double-checks the critical answers that block onboarding, and writes a completed version of the form plus a validation report. Use this skill whenever the user wants to review, validate, check, or complete an Agentic Commerce Search discovery questionnaire, intake form, or onboarding document, asks "is this discovery doc complete" or "what is missing from the intake form", or runs /b2c-acs-intake-validation.
---

# Validate the Agentic Commerce Search Discovery Questionnaire

Before a site is onboarded to Agentic Commerce Search (ACS), the partner or customer fills in a discovery questionnaire. It has seven sections (Account and Intake Information, Business and Operations, Feature Scope, Activity Data, Catalog Data, Current-State Search Implementation, and Environments), and newer versions add an eighth, Shopper Agent Access and Org Details. Each topic has a "Why It Matters" column and an answer column. This skill checks the answers with the user, fills the gaps through conversation, and writes a completed version.

It works only from the form and the user's answers. It does **not** connect to Business Manager or any instance, and it does not fill values in automatically. When a value has to come from Business Manager, tell the user where to find it and wait for them to provide it.

- Every field, where to find it, why it matters, and how to check it: [references/field-catalog.md](references/field-catalog.md)
- The checks for critical fields and the answers that block onboarding: [references/critical-checks.md](references/critical-checks.md)
- The output layout: [assets/intake-output-template.md](assets/intake-output-template.md)

## Rules for the whole run

- Never guess a value or reuse one from another customer or project. If the user doesn't know, record it as **Open** with an owner.
- Never ask for, print, or write a secret. The form asks for **storefront passwords** in the Environments section: if one is filled in, write `<provided, redacted>` in the output, never echo it in the chat, and tell the user to share it through a secure channel instead of the document.
- Never change Business Manager or any instance. Tell the user what to look up and wait.
- Keep the form and the output out of version control. They contain customer configuration and contact details.
- Ask in small groups (one topic or section at a time, three to five questions at most), not one long list.

## Step 1: Get the form

Ask the user for the filled-in questionnaire. Accept, in this order of preference:

1. A local `.docx` exported from the document editor (**File > Download > Microsoft Word**), or a Markdown or plain-text export.
2. Content pasted into the chat.
3. A link, but only if a document-reading tool is available in this session. If reading fails, ask for an export instead.

Create a working folder outside any repository, for example `~/acs-intake/<site-id>`, and copy the original there as `intake-original.<ext>`. Never edit the original.

To read a `.docx`, convert it to text without running anything from inside the document's folder, for example `pandoc intake-original.docx -t gfm -o intake-original.md`, or on macOS `textutil -convert txt intake-original.docx`. Keep the table structure if the converter allows it: the questionnaire is a table of Topic, Why It Matters, and Answer columns.

## Step 2: Parse and map

Map each answer to a field ID in [references/field-catalog.md](references/field-catalog.md). Match on the topic and question text, not on position, because sections may be reordered or renamed.

Read the answers carefully. The template has traps:

- **Placeholder text counts as missing.** The template's answer cells start with prompt text such as `Name / email`, `Month, year`, `Enter total # of items`, `List rule attributes`, `Provide details`, or `Default locale`. If that text is unchanged, the field is `missing`.
- **Checkboxes.** An unanswered choice is `[ ]`. Treat `[x]`, `[X]`, `☒`, `✓`, or a highlighted or bolded option as selected. If you can't tell which option was chosen, ask.
- **Conditional fields.** Many questions only apply after a specific answer (for example, "If third-party, please specify the vendor"). The catalog's **Applies when** column says when. Mark the rest `not-applicable`.
- **Contradictions.** For example, Shopper Agent in scope but no licenses confirmed, or "Show Orderable Products Only" selected but no availability details. Flag these as `invalid`.
- **Answers that look complete but aren't.** `[OPEN]` or `[TBD]` markers, future-tense confirmations ("will be provided"), and bare tokens where evidence is asked for. See [Answers that look complete but aren't](references/critical-checks.md#answers-that-look-complete-but-arent).
- **Later phases.** Check Phase 1 only. Keep Phase 2+ answers as written and note their risks.

Classify every catalog field:

| Status           | Meaning                                                                              |
| ---------------- | ------------------------------------------------------------------------------------ |
| `complete`       | Answered, and the answer passes the check in the catalog                             |
| `missing`        | Blank, placeholder text unchanged, no checkbox selected, or the question was deleted |
| `incomplete`     | Partly answered (for example, a site ID but no locales)                              |
| `invalid`        | Answered, but fails the check or contradicts another answer                          |
| `not-applicable` | The **Applies when** condition isn't met                                             |

Fields marked **Critical** in the catalog are also confirmed in step 4, whatever their status.

Answers that don't map to any catalog field are kept as **Additional information** in the output, not dropped.

Show the user a short summary: counts per status for each section, and any **blockers** already visible (see [references/critical-checks.md](references/critical-checks.md#blockers)). Then continue.

## Step 3: Fill the gaps

Go section by section in form order. For each `missing`, `incomplete`, or `invalid` field, ask the question and include, from the catalog:

- **Where to find it**: the Business Manager path, or the person or team who usually knows.
- **Why it matters**: the form's own "Why It Matters" text, plus what goes wrong in onboarding without it.
- **Expected answer**: the options, or the format, with a placeholder example.

Accept "I don't know" or "later". Record those as **Open** with the owner the user names. Do not block the run on them.

## Step 4: Confirm the critical fields

For every field marked **Critical** in the catalog that applies, even when it looks complete, run its check in [references/critical-checks.md](references/critical-checks.md):

1. Show the user what the form says.
2. State what is expected and why.
3. Ask the confirmation question from the check.
4. Record the result as **Confirmed**, **Corrected** (with the new value), or **Open**.

Then run the [Reference configuration review](references/critical-checks.md#reference-configuration-review) for every signal the form shows, and record each item under **Needs review** with its class.

Then go through the **Blockers** list in the same file. A blocker is an answer that stops onboarding or needs an escalation (for example, product slicing in use, under 90 days of activity data, or a test realm without approval). Record each blocker that applies, with the action and owner.

## Step 5: Write the final version

Fill in [assets/intake-output-template.md](assets/intake-output-template.md) and write two files to the working folder:

- `intake-final.md`: the completed questionnaire in the form's section order, every field with its final value and a status marker (Confirmed, Corrected, Provided during review, Not applicable, or Open).
- `intake-validation-report.md`: blockers, reference review items, open items with owners, changes from the original, and what was confirmed.

Never overwrite these without asking. If they already exist, ask whether to replace them or write `-v2` files.

If the user wants the result in the original document, tell them to copy the answers from `intake-final.md` into it. Writing a `.docx` is out of scope for V1.

## Step 6: Hand back

Summarize in the chat:

- The blockers, each with its action and owner.
- Counts: complete in the original, provided during review, corrected, confirmed, not applicable, still open.
- The open items, critical ones first, with owners.
- The files written.
- Whether the questionnaire is ready for onboarding to start. It is ready only when there are no blockers and every applicable **Critical** field is Confirmed or Corrected.

## Out of scope for V1

- Filling values in automatically from Business Manager or an instance (needs Business Manager access).
- Writing back into the source document or producing a `.docx`.

## Related Skills

- `b2c-cli:b2c-sites` - List sites, their locales, and storefront URLs to confirm the Feature Scope answers
- `b2c-cli:b2c-cip` - Query Commerce Intelligence data to check how much activity data is available
- `b2c-cli:b2c-sandbox` - Check a sandbox's expiry for the Environments section
