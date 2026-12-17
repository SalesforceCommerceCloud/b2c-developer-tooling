# Working Files

The skill writes two files in the working folder and passes them back to the `b2c agentic-search questionnaire` commands. Neither file may contain an API key, client secret, or token; storefront usernames and passwords may be recorded like any other answer.

## answers-from-chat.md

Answers given in the chat, added to as the user answers. Pass it with `--answers`.

```markdown
# Answers from the chat: {site ID or account name}

| Date       | Ref | Field           | Question                      | Form said | Answer                            | Given by |
| ---------- | --- | --------------- | ----------------------------- | --------- | --------------------------------- | -------- |
| 2026-12-13 | 1.4 | abtest.tool     | Which A/B testing tool?       | (blank)   | Added: Example Tool               | PM       |
| 2026-12-13 | 1.2 | timeline.golive | What is the go-live date?     | June 2027 | Corrected: May 2027               | PM       |
| 2026-12-13 | 0.3 | order.signed    | Link to the signed order form | OF        | Open: account team is finding out | PM       |
```

- **Ref** and **Field** come from the check result (`ref` and `id`). Field can be left blank when a Ref has only one question.
- **Form said** is the field's `formSays` when the answer was given, or `(blank)`. The commands use the answer only while the form still says this, so an answer isn't applied to a form someone has since changed.
- **Answer** starts with `Added:`, `Corrected:`, or `Open:`. An `Open:` answer keeps the field incomplete.

## decisions.json

Your decisions for fields the check marked `unsure`. Pass it with `--decisions`.

```json
{
  "fields": {
    "activity.source": {
      "status": "complete",
      "reason": "Both sources are ticked, and the note says to use the first-party feed first."
    },
    "sort.options": {
      "status": "incomplete",
      "reason": "\"Newest first\" doesn't say which date attribute it sorts on.",
      "toFill": "Name the attribute and the direction, for example creationDate descending."
    }
  }
}
```

- `status` is `complete`, `incomplete`, `invalid`, `missing`, or `not-applicable`.
- `reason` and `toFill` appear in the report, so write them for the person filling in the form.
- `selected` (optional) lists the options the form means, by value, when the question was which option is ticked.
- `reviews` and `followUps` (optional) add items to those report sections, with the same fields as in the check result.
