---
name: agentic-search-questionnaire
description: Check your Agentic Commerce Search (ACS) discovery questionnaire before you submit it. Finds missing, placeholder, and invalid answers, writes a shareable HTML report of what to fill in and why, works through the gaps in chat, and writes a completed copy in Word and HTML. Use when filling in or reviewing an Agentic Commerce Search or Shopper Agent discovery questionnaire, or asked "what's missing from my discovery questionnaire".
---

# Check an Agentic Commerce Search Discovery Questionnaire

Before a site starts Agentic Commerce Search, the customer or partner fills in a discovery questionnaire about the site, catalog, current search setup, and environments. Incomplete or incorrect answers are the most common reason onboarding is delayed, because each one turns into a round of follow-up questions.

This skill runs the `b2c agentic-search questionnaire` commands (beta) to check the form, write a report the user can share with the teams who need to fill something in, and, once every required answer is filled in, write a completed copy. The commands know the template's questions, placeholder text, checkboxes, realm and site ID formats, and which questions apply. Your part is to decide the answers the commands mark `unsure`, and to work through the gaps with the user.

The skill works from the form and the user's answers only. It doesn't connect to Business Manager or change anything on an instance. When a value has to be looked up, say where to find it and wait.

The formats of the two files you write, the chat answers and the decisions, are in [references/working-files.md](references/working-files.md).

## Rules for the whole run

- Never guess a value or reuse one from another project. If the user doesn't know, record it as **Open** with the person or team who will find out.
- The storefront username and password are normal answers: the form asks for them so the storefront can be tested. Keep them as written, and if the storefront is password protected and they are blank, ask for them like any other field. If the user says they won't share them, or will share them separately, accept that and move on; don't ask again or mark the field incomplete.
- Don't ask for API keys, client secrets, or tokens: the form doesn't need them. The commands replace any written in the form with `<provided, redacted>`; if a form has one, tell the user to remove it from the document.
- Keep the form, the report, and the completed copy out of version control. They contain site configuration and contact details.
- Describe the form as **incomplete** or **complete**, and nothing more. Don't say whether onboarding can start, is held up, or is blocked, and never say "ready for onboarding" or "approved": the form is reviewed after it's submitted.
- Speak to the person filling in the form and encourage them to complete it. For each field, say what to fill in, why it matters, and whom to ask.
- Ask in small groups, one section at a time and three to five questions at most.

## Step 1: Get the form

Ask for the filled-in questionnaire as a `.docx` (in the document editor, **File > Download > Microsoft Word**), an `.html` export, or Markdown. If the user pastes the content instead, save it as a `.md` file.

Create a working folder outside any repository, for example `~/agentic-search-questionnaire/<site-id>`, and copy the form there as `original.<ext>`. Never edit the original. On a later run, use the same folder and copy the updated form in as `original-<YYYY-MM-DD>.<ext>`.

## Step 2: Check the form

```bash
b2c agentic-search questionnaire check original.docx --json
```

Add `--answers answers-from-chat.md` and `--decisions decisions.json` when those files exist in the working folder from an earlier run. The commands use a chat answer only while the form still says what it said when the answer was given. When the form has changed, the field shows `chatAnswerIgnored`: tell the user the form's new answer is used.

If `templateVersion` is `older`, tell the user the form is an older version of the template and suggest they ask their Salesforce contact for the current one. If they want to continue, carry on: questions the current template doesn't have are kept under Additional information.

## Step 3: Decide the unsure answers

For each field with status `unsure`, read `formSays` and `reason`, and decide what the form means. For example, several activity data sources ticked with a note saying which one to use first is `complete`, and "Newest first, by date" as a sorting option with no direction is `incomplete`. If you can't tell, ask the user.

Write each decision to `decisions.json` in the working folder (see [references/working-files.md](references/working-files.md)), with a `reason` in the user's terms. Decisions are reused on later runs, so only decide what the form says, not what you expect it to say.

## Step 4: Write the report

```bash
b2c agentic-search questionnaire report original.docx --decisions decisions.json --output-dir . --json
```

The report is one self-contained HTML file, `validation-report-<YYYY-MM-DD>.html`, which is safe to forward. Each run writes a new file, so earlier reports show the progress. It lists the fields to fill in grouped by whom to ask, required ones first, each with why it matters and where to find the answer. It then lists the answers to review, the answers that will lead to follow-up questions, and the complete questions.

## Step 5: Reply in the chat

Summarize in a few lines:

- Whether the form is incomplete or complete, with the counts from `counts`.
- If incomplete: the required fields still to fill in (`key: true`), each with why it matters and whom to ask.
- The report's path, and that it can be shared with the teams named in it.

Then offer to work through the fields now. If the user declines, stop: they can send the report to the teams and run the skill again on the updated form.

## Step 6: Work through the fields in the chat

Go through the required fields first, then the other fields to fill in, then the answers to review, section by section. For each field, use the `ask`, `whyItMatters`, `whereToFind`, and `whomToAsk` values from the check result.

Accept "I don't know" or "later": record the answer as `Open:` with who is finding out, and move on. An open required field keeps the form incomplete.

Add each answer to `answers-from-chat.md` as you go. Remind the user that the original form doesn't have these answers yet: the completed copy will.

When the user stops, run step 4 again with `--answers answers-from-chat.md`, and give the new status.

## Step 7: Write the completed copy

When the check's `status` is `complete`:

```bash
b2c agentic-search questionnaire complete original.docx --answers answers-from-chat.md --decisions decisions.json --output-dir .
```

This writes `questionnaire-completed.docx` and `questionnaire-completed.html`. The HTML file opens in any browser. The copy keeps the form's sections and rows, adds each chat answer to its row, and lists the changes from the original. The command refuses while the form is incomplete or a required answer is unsure. If the files already exist, ask the user before adding `--force`.

Tell the user where both files are, and that they can submit the Word file or copy the answers into their document. Mention any answers to review.

## Related Skills

- `b2c-cli:b2c-sites` - List sites and their storefront URLs to answer the realm and site questions (2.1)
- `b2c-cli:b2c-cip` - Query Commerce Intelligence data to see how many days of activity data are available (3.1)
