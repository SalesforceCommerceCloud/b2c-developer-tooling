# Agentic Commerce Search (ACS) Discovery Questionnaire

Synthetic test fixture. The template's prompt text is left in most answer cells.

## Account | Intake Information

| Topic                  | Why It Matters                      | Answer / Comments                                                                                         |
| ---------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Account Information    | Clear cross-functional ownership    | Account Name: Example Home Goods. Account AE: Name / email. Commerce AE: Name / email                     |
| Search Solution        | Determines the data extraction path | [ ] Native SF ECOM Search (lexical) [x] Third-party. Vendor: Example Search Co. Replacing: [ ] Yes [ ] No |
| Signed Order Form      | Prevents project roadblocks         | Link to the record                                                                                        |
| Implementation Partner | Clarifies project leadership        | [x] TBD. Discuss contracting Professional Services? [x] Yes                                               |

## Business & Operations

| Topic                     | Why It Matters              | Answer / Comments               |
| ------------------------- | --------------------------- | ------------------------------- |
| Project Governance (RACI) | Faster setup and alignment  | Technical Contact: Name / email |
| Timeline                  | Avoids scheduling conflicts | Month, year                     |

## Feature Scope

| Topic                | Why It Matters                       | Answer / Comments                                                              |
| -------------------- | ------------------------------------ | ------------------------------------------------------------------------------ |
| Realm & Site Rollout | Models train on real production data | Realm ID: zz01-staging. Site ID: Example Home Goods US. Locale: Default locale |
| Realm type           | Test realms need approval            | [x] Test realm. Production realm ID:                                           |
| Site Architecture    | Technical compatibility              | [x] PWA Kit                                                                    |
| Adoption Pattern     | Rollout sequencing                   | [x] On-Site Search only                                                        |
| Capability Alignment | Matches business expectations        | [x] On-Site Search [x] Browse                                                  |

## Activity Data

| Topic                | Why It Matters                           | Customer Action     |
| -------------------- | ---------------------------------------- | ------------------- |
| Activity data source | Prevents training delays                 | [x] Adobe Analytics |
| Days of activity     | Modeling needs at least 90 days          | 60 days             |
| Production data      | Prevents training on non-production data | Provide details     |

## Catalog Data

| Topic                 | Why It Matters                         | Answer / Comments      |
| --------------------- | -------------------------------------- | ---------------------- |
| Language / Locales    | Primary language for embeddings        | Default locale         |
| Product Merchandising | Aligns tiles with catalog records      | [ ] Master [ ] Variant |
| Product Slicing       | Product slicing isn't supported        | [ ] Yes [ ] No         |
| Catalog Size          | Catalog bloat slows extraction         | Enter total # of items |
| Image URL Resolution  | Environment-specific URLs break images | [ ] Yes [ ] No         |

## Current-State Search Implementation

| Topic         | Why It Matters                       | Answer / Comments    |
| ------------- | ------------------------------------ | -------------------- |
| Custom Logic  | Unmapped logic causes review defects | Provide details      |
| Sorting Rules | Preserves ranking                    | List rule attributes |
| Pagination    | ACS returns only the current page    | Provide details      |

## Environments

| Topic               | Why It Matters               | Answer / Comments     |
| ------------------- | ---------------------------- | --------------------- |
| Dev / Staging       | Prevents work stoppages      | Business Manager URL: |
| Sandbox Expiry      | Stability                    | [ ] Yes [x] No        |
| Sandbox–Prod Parity | Prevents configuration drift | [ ] Yes [ ] No        |
