---
name: b2c-acs-intake-validation
description: Check your Agentic Commerce Search (ACS) discovery questionnaire before you submit it. Reads the filled-in form, finds missing, placeholder, or contradictory answers, explains why each question matters and where to find the answer in Business Manager or your team, double-checks the answers that most often cause delays, and writes a completed copy of the form plus a list of what to fix or confirm. Use this skill when you are filling in, reviewing, or finishing an Agentic Commerce Search or Shopper Agent discovery questionnaire, or ask "what's missing from my discovery questionnaire" or "is my questionnaire ready to send".
---

# Check Your Agentic Commerce Search Discovery Questionnaire

Before a site starts Agentic Commerce Search, you fill in a discovery questionnaire about your site, catalog, current search setup, and environments. It has seven sections, numbered 0 to 6: Account and Intake Information, Business and Operations, Feature Scope, Activity Data, Catalog Data, Current-State Search Implementation, and Environments. Each row has a Ref number, a Topic, a "Why It Matters" column, and an answer column.

This skill helps you get the form right before you send it. Incomplete or incorrect answers are the most common reason onboarding is delayed: each one turns into a round of follow-up questions. The skill goes through the form with you, explains what each answer is for and where to find it, and writes a completed copy plus a list of anything still to fix or confirm.

It works from the form and your answers. It doesn't connect to Business Manager or change anything on your instance. When a value has to be looked up, it tells you where to find it and waits for you.

- Every question, where to find the answer, why it matters, and how to check it: [references/field-catalog.md](references/field-catalog.md)
- The answers that are double-checked, and the ones that hold up onboarding: [references/key-checks.md](references/key-checks.md)
- The output layout: [assets/output-template.md](assets/output-template.md)

## Rules for the whole run

- Never guess a value or reuse one from another project. If the user doesn't know, record it as **Open** with the person or team who will find out.
- Never ask for, print, or write a secret. The Environments section asks for **storefront passwords**. Storefront usernames aren't secrets and can be recorded. If one is written in the form, write `<provided, redacted>` in the output, never repeat it in the chat, and tell the user to remove it from the document and share it through a secure channel instead.
- Never change Business Manager or any instance. Say what to look up and wait.
- Keep the form and the output out of version control. They contain site configuration and contact details.
- Ask in small groups (one section at a time, three to five questions at most), not one long list.
- Speak to the person filling in the form. For each issue, say what to fix or confirm and whom to ask: someone on their own team (e-commerce, catalog, analytics, storefront developers, Salesforce admin), their implementation partner, or their Salesforce account team (for the order form and licenses).
- Don't decide whether onboarding can start. That happens after the form is submitted. Report what will hold it up.

## Step 1: Get the form

Ask for the filled-in questionnaire. Accept, in this order of preference:

1. A local `.docx` exported from the document editor (**File > Download > Microsoft Word**), or a Markdown or plain-text export.
2. Content pasted into the chat.
3. A link, but only if a document-reading tool is available in this session. If reading fails, ask for an export instead.

Create a working folder outside any repository, for example `~/agentic-search-questionnaire/<site-id>`, and copy the original there as `original.<ext>`. Never edit the original.

To read a `.docx`, convert it to text without running anything from inside the document's folder, for example `pandoc original.docx -t gfm -o original.md`, or on macOS `textutil -convert html original.docx -output original.html`. Keep the table structure: the questionnaire is a table of Ref, Topic, Why It Matters, and Answer columns, and plain-text conversion loses the columns.

The skill checks against the current version of the form. If the form has a Shopper Agent Access and Org Details section, or questions about product slicing or sandbox expiry, it's an older version: tell the user, and suggest they ask their Salesforce contact for the current template and move their answers into it. If they want to continue anyway, check the questions the two versions share and keep the rest under Additional information.

## Step 2: Read and map the answers

Map each answer to a field ID in [references/field-catalog.md](references/field-catalog.md). Use the Ref number when it's there, and confirm it against the topic and question text, because rows can be renumbered.

Read the answers carefully. Filled-in forms have traps:

- **Notes for the form's preparers.** Skip lines that start with `TO DO` or `TO-DO`. They aren't questions, so don't count them as missing or repeat them to the user.
- **Placeholder text counts as missing.** The template's answer cells start with prompt text such as `Name / email`, `Month, year`, `Enter total # of items`, `List rule attributes`, `Provide details`, `Language / locale`, or `Vendor name`. If that text is unchanged, the answer is `missing`.
- **Checkboxes.** An unanswered choice is `[ ]`. Treat `[x]`, `[X]`, `☒`, `✓`, or a highlighted or bolded option as selected. If you can't tell which option was chosen, ask.
- **Conditional questions.** Many questions only apply after a specific answer (for example, "If third-party, please specify the vendor"). The catalog's **Applies when** column says when. Mark the rest `not-applicable`.
- **Contradictions.** For example, Shopper Agent capabilities ticked when the adoption pattern is search only, or custom pagination described but "no custom logic" in 5.2. Mark these `invalid`.
- **Answers that look complete but aren't.** `[OPEN]` or `[TBD]` markers, future-tense confirmations ("will be provided"), and short tokens where a record is asked for. See [Answers that look complete but aren't](references/key-checks.md#answers-that-look-complete-but-arent).
- **Yes with no details.** Many questions say "If Yes, please provide details". A Yes without them is `incomplete`.

Classify every catalog field:

| Status           | Meaning                                                                              |
| ---------------- | ------------------------------------------------------------------------------------ |
| `complete`       | Answered, and the answer passes the check in the catalog                             |
| `missing`        | Blank, placeholder text unchanged, no checkbox selected, or the question was deleted |
| `incomplete`     | Partly answered (for example, a realm ID but no site ID)                             |
| `invalid`        | Answered, but fails the check or contradicts another answer                          |
| `not-applicable` | The **Applies when** condition isn't met                                             |

Fields marked **Key** in the catalog are double-checked in step 4, whatever their status.

Answers that don't map to any catalog field are kept as **Additional information** in the output, not dropped.

Show the user a short summary: counts per status for each section, and any answers already visible that will [hold up onboarding](references/key-checks.md#answers-that-hold-up-onboarding). Then continue.

## Step 3: Fill the gaps

Go section by section in form order. For each `missing`, `incomplete`, or `invalid` field, ask the question and include, from the catalog:

- **Why it matters**: the form's own "Why It Matters" text, plus what happens during onboarding if the answer is missing or wrong.
- **Where to find it**: the Business Manager path, or who on the user's team usually knows.
- **Expected answer**: the options, or the format, with a placeholder example.

Accept "I don't know" or "later". Record those as **Open** with the person or team the user names. Don't block the run on them.

## Step 4: Double-check the key answers

For every field marked **Key** in the catalog that applies, even when it looks complete, run its check in [references/key-checks.md](references/key-checks.md#key-answer-checks):

1. Show what the form says.
2. Say what is expected and why.
3. Ask the check question.
4. Record the result as **Confirmed**, **Corrected** (with the new value), or **Open**.

Then go through [Answers that differ from the reference configuration](references/key-checks.md#answers-that-differ-from-the-reference-configuration) for every signal the form shows. Record each one under **Expect follow-up questions**, with what to prepare.

Then go through [Answers that hold up onboarding](references/key-checks.md#answers-that-hold-up-onboarding). Record each one that applies, with what to fix or confirm and whom to ask.

## Step 5: Write the completed form and the report

Fill in [assets/output-template.md](assets/output-template.md) and write two files to the working folder:

- `questionnaire-completed.md`: the questionnaire in the form's section order, every question with its final answer and a status (Confirmed, Corrected, Added during review, Not applicable, or Open).
- `questionnaire-review.md`: what will hold up onboarding, answers to expect follow-up questions on, open items with who is finding out, changes from the original, and what was confirmed.

Never overwrite these without asking. If they already exist, ask whether to replace them or write `-v2` files.

To update the original document, copy the answers from `questionnaire-completed.md` into it. Writing a `.docx` isn't supported.

## Step 6: Hand back

Summarize in the chat:

- What will hold up onboarding, each with what to fix or confirm and whom to ask.
- Counts: complete in the original, added during review, corrected, confirmed, not applicable, still open.
- The open items, key ones first, with who is finding out.
- The files written.
- What to do next: fix or confirm the listed items, copy the answers into the form, and submit it. If nothing is listed as holding up onboarding, say so, and that the form will still be reviewed after it's submitted.

## Related Skills

- `b2c-cli:b2c-sites` - List sites and their storefront URLs to answer the realm and site questions (2.1)
- `b2c-cli:b2c-cip` - Query Commerce Intelligence data to see how many days of activity data are available (3.1)
