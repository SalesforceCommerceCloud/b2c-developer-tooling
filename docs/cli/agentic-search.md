---
description: Check an Agentic Commerce Search discovery questionnaire, write a shareable report of what to fill in, and write a completed copy in Word and HTML with b2c agentic-search questionnaire.
---

# Agentic Search Commands

::: warning Beta
The `agentic-search` commands are in beta. Checks, output fields, and flags may change before they are stable.
:::

Tools for onboarding a site to Agentic Commerce Search. The `agentic-search questionnaire` commands check the discovery questionnaire that a customer or partner fills in before onboarding. They read the form, find missing, placeholder, and invalid answers, and write a report of what to fill in and why, then a completed copy once every required answer is filled in.

The commands run locally on the file you give them. They need no credentials or instance, and they don't read or change any configuration. Storefront usernames and passwords are kept as written, because the form asks for them; an answer that they won't be shared, or will be shared separately, is accepted. API keys, client secrets, and tokens, which the form doesn't ask for, are replaced with `<provided, redacted>` when the form is read and never appear in any output. Keep the form and the files the commands write out of version control: they contain site configuration and contact details.

The `agentic-search-questionnaire` skill in the `b2c-agentic-search` plugin uses these commands to check a form and work through the gaps in chat.

## Reading the form

The commands read `.docx`, `.html`, and Markdown (`.md`) files of the current questionnaire template. They match each answer to its question by the Ref number and the question text, and they read answers the way people fill in the form:

- Placeholder text left unchanged, such as `Name / email` or `Month, year`, counts as missing.
- A checkbox can be ticked (`[x]`, `☒`, `✓`), or an option can be shown as chosen by bold, highlighting, striking through the other options, or deleting them.
- Questions that only apply after a specific answer, such as the vendor when the current search is third-party, are marked not applicable otherwise.
- Answers such as `[TBD]`, "pending", or "will be provided" are incomplete.
- Lines starting with `TO DO` are notes for the form's preparers and are ignored.

When an answer can't be read with confidence, for example two options ticked with a note, its status is `unsure` with a reason. Pass a decision for it with `--decisions`.

## Common flags

`check`, `report`, and `complete` accept these flags:

| Flag          | Description                                                                                            | Default |
| ------------- | ------------------------------------------------------------------------------------------------------ | ------- |
| `--answers`   | Markdown file of answers given in chat: a table with `Ref`, `Field`, `Form said`, and `Answer` columns |         |
| `--decisions` | JSON file of decisions for answers marked `unsure`                                                     |         |
| `--date`      | Date to check against, as `YYYY-MM-DD` (for example, whether the go-live date is in the past)          | today   |

A chat answer is used only while the form still says what the `Form said` column records. Once the form changes, the form's answer is used and the field's `chatAnswerIgnored` explains why. Each answer starts with `Added:`, `Corrected:`, or `Open:`; an `Open:` answer keeps the field incomplete.

A decisions file sets the status of a field by its ID:

```json
{
  "fields": {
    "activity.source": {"status": "complete", "reason": "The note says which source to use first."}
  }
}
```

## b2c agentic-search questionnaire read

Print the questionnaire as Markdown. With `--json`, print the parsed sections and rows.

### Usage

```bash
b2c agentic-search questionnaire read <form>
```

### Arguments

| Argument | Description                                     | Required |
| -------- | ----------------------------------------------- | -------- |
| `form`   | Questionnaire file (`.docx`, `.html`, or `.md`) | Yes      |

## b2c agentic-search questionnaire check

Check every question and print the ones still to fill in. With `--json`, print the full result: the status (`complete` or `incomplete`), counts, and for every field its `ref`, `id`, `status`, `key` (required), `formSays`, `reason`, `toFill`, `ask`, `whyItMatters`, `whereToFind`, and `whomToAsk`, plus the answers to review and follow-ups.

A field's status is `complete`, `incomplete`, `invalid`, `missing`, `not-applicable`, or `unsure`. The form is complete when every required field that applies is complete.

### Usage

```bash
b2c agentic-search questionnaire check <form> [--answers <file>] [--decisions <file>]
```

### Examples

```bash
# Check a form
b2c agentic-search questionnaire check questionnaire.docx

# Check it again with the answers given in chat and the decisions for unsure answers
b2c agentic-search questionnaire check questionnaire.docx --answers answers-from-chat.md --decisions decisions.json --json
```

## b2c agentic-search questionnaire report

Write a self-contained HTML report that can be shared with the teams who need to fill something in. It lists the fields to fill in grouped by whom to ask, required ones first, each with why it matters and where to find the answer, then the answers to review, the answers that will lead to follow-up questions, and the complete questions. Each run writes a new file, `validation-report-<YYYY-MM-DD>.html`, adding `-2`, `-3`, and so on instead of overwriting an earlier report.

### Usage

```bash
b2c agentic-search questionnaire report <form> [--output-dir <dir>]
```

### Flags

| Flag                 | Description                      | Default                       |
| -------------------- | -------------------------------- | ----------------------------- |
| `--output-dir`, `-o` | Directory to write the report to | The questionnaire's directory |

## b2c agentic-search questionnaire complete

Write a completed copy of the form as `questionnaire-completed.docx` and `questionnaire-completed.html`. The copy keeps the form's sections and rows, adds each chat answer to its row, and lists the changes from the original and any answers that don't match a question. The command fails while the form is incomplete or a required answer is `unsure`.

### Usage

```bash
b2c agentic-search questionnaire complete <form> [--answers <file>] [--output-dir <dir>] [--force]
```

### Flags

| Flag                 | Description                              | Default                       |
| -------------------- | ---------------------------------------- | ----------------------------- |
| `--output-dir`, `-o` | Directory to write the completed copy to | The questionnaire's directory |
| `--force`, `-f`      | Overwrite an existing completed copy     | `false`                       |
