<!--
Output template for the b2c-acs-intake-validation skill.
The skill writes two files from this template: questionnaire-completed.md (the "Completed form" part)
and questionnaire-review.md (the "Review" part). Replace every <placeholder>.
Statuses: Confirmed, Corrected, Added during review, Not applicable, Open.
Never write a storefront password or any other secret. Write <provided, redacted> instead.
-->

<!-- ===== Completed form (questionnaire-completed.md) ===== -->

# Agentic Commerce Search Discovery Questionnaire: <site-id>

- **Original document:** <file name of the original>
- **Reviewed on:** <YYYY-MM-DD>
- **Items that will hold up onboarding:** <N>
- **Open items:** <N, of which N are key>

## <Section number and name, in form order>

| Ref   | Topic   | Question   | Answer        | Status                                                                | Notes                                       |
| ----- | ------- | ---------- | ------------- | --------------------------------------------------------------------- | ------------------------------------------- |
| <Ref> | <Topic> | <Question> | <final value> | <Confirmed / Corrected / Added during review / Not applicable / Open> | <where it came from, or who is finding out> |

<!-- Repeat the section block for each of the seven sections (0 to 6). -->

## Additional information

<Answers from the original form that don't map to a catalog field, kept as written.>

<!-- ===== Review (questionnaire-review.md) ===== -->

# Discovery Questionnaire Review: <site-id>

## Holds up onboarding

Fix or confirm these before you submit the form.

| Item        | What to fix or confirm | Whom to ask      |
| ----------- | ---------------------- | ---------------- |
| <condition> | <what needs to happen> | <person or team> |

## Expect follow-up questions

Answers that differ from the configuration Agentic Commerce Search is designed around. Items that are not supported are also listed under Holds up onboarding.

| Area   | What the form says | Class                                                  | What to prepare                         |
| ------ | ------------------ | ------------------------------------------------------ | --------------------------------------- |
| <area> | <answer>           | <Matches / Expect follow-up questions / Not supported> | <question asked, the answer, next step> |

## Summary

| Status                   | Count |
| ------------------------ | ----- |
| Complete in the original | <n>   |
| Added during review      | <n>   |
| Corrected                | <n>   |
| Confirmed (key answers)  | <n>   |
| Not applicable           | <n>   |
| Open                     | <n>   |

## Open items

Key items first.

| Question          | Key      | Who is finding out | What's needed                          |
| ----------------- | -------- | ------------------ | -------------------------------------- |
| <Topic: question> | <Yes/No> | <person or team>   | <what to provide and where to find it> |

## Changes from the original

| Question          | Original answer | Final answer | Reason           |
| ----------------- | --------------- | ------------ | ---------------- |
| <Topic: question> | <original>      | <final>      | <why it changed> |

## Redacted

<List the questions where a password or other secret was found and left out. Remind the user to remove it from the original document and share it through a secure channel.>
