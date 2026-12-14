---
'@salesforce/b2c-cli': minor
'@salesforce/b2c-tooling-sdk': minor
---

Add `[BETA] b2c agentic-search questionnaire` commands (`read`, `check`, `report`, `complete`) for the Agentic Commerce Search discovery questionnaire. They read a `.docx`, HTML, or Markdown form, find missing, placeholder, and invalid answers, write a shareable HTML report of what to fill in and why, and write a completed copy in Word and HTML once every required answer is filled in. Passwords in the form are always redacted. The SDK exposes the same operations as the beta `@salesforce/b2c-tooling-sdk/agentic-search-questionnaire` module.
