<!--
Output template for the b2c-acs-intake-validation skill.
The skill writes two files from this template: intake-final.md (the "Final form" part)
and intake-validation-report.md (the "Validation report" part). Replace every <placeholder>.
Status markers: Confirmed, Corrected, Provided during review, Not applicable, Open.
Never write a storefront password or any other secret. Write <provided, redacted> instead.
-->

<!-- ===== Final form (intake-final.md) ===== -->

# Agentic Commerce Search Discovery Questionnaire: <site-id>

- **Source document:** <file name of the original>
- **Validated on:** <YYYY-MM-DD>
- **Ready for onboarding:** <Yes | No: N blockers, N critical items open>

## <Section number and name, in form order>

| Topic   | Question   | Answer        | Status                                                                   | Notes                                   |
| ------- | ---------- | ------------- | ------------------------------------------------------------------------ | --------------------------------------- |
| <Topic> | <Question> | <final value> | <Confirmed / Corrected / Provided during review / Not applicable / Open> | <where it came from, or the open owner> |

<!-- Repeat the section block for every section in the form (seven, or eight when the Shopper Agent section is present). -->

## Additional information

<Answers from the original form that don't map to a catalog field, kept as written.>

<!-- ===== Validation report (intake-validation-report.md) ===== -->

# Discovery Questionnaire Validation Report: <site-id>

## Blockers

| Blocker     | Action                 | Owner   |
| ----------- | ---------------------- | ------- |
| <condition> | <what needs to happen> | <owner> |

## Needs review

Answers that depart from the ACS reference configuration. Unsupported items are also listed under Blockers.

| Area   | What the form says | Class                                | Follow-up                       |
| ------ | ------------------ | ------------------------------------ | ------------------------------- |
| <area> | <answer>           | <Recommended / Review / Unsupported> | <question asked and the result> |

## Summary

| Status                   | Count |
| ------------------------ | ----- |
| Complete in the original | <n>   |
| Provided during review   | <n>   |
| Corrected                | <n>   |
| Confirmed (critical)     | <n>   |
| Not applicable           | <n>   |
| Open                     | <n>   |

## Open items

Critical items first.

| Field             | Critical | Owner   | What's needed                          |
| ----------------- | -------- | ------- | -------------------------------------- |
| <Topic: question> | <Yes/No> | <owner> | <what to provide and where to find it> |

## Changes from the original

| Field             | Original answer | Final answer | Reason           |
| ----------------- | --------------- | ------------ | ---------------- |
| <Topic: question> | <original>      | <final>      | <why it changed> |

## Redacted

<List the fields where a password or other secret was found and left out, and remind the user to have it removed from the source document and shared securely.>
