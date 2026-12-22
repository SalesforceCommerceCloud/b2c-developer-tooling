# Agentic Commerce Search (ACS) Discovery Questionnaire

Synthetic test fixture. The template's prompt text is left in most answer cells.

## Account | Intake Information

| Ref | Topic                  | Why It Matters                      | Answer / Comments                                                                                         |
| --- | ---------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 0.1 | Account Information    | Clear cross-functional ownership    | Account Name: Example Home Goods. Account AE: Name / email. Commerce AE: Name / email                     |
| 0.2 | Search Solution        | Determines the data extraction path | [ ] Native SF ECOM Search (lexical) [x] Third-party. Vendor: Example Search Co. Replacing: [ ] Yes [ ] No |
| 0.3 | Signed Order Form      | Prevents project roadblocks         | Signed Order Form:                                                                                        |
| 0.4 | Implementation Partner | Clarifies project leadership        | [ ] Salesforce (eng, proserv) [ ] Customer [ ] Partner                                                    |

## Business & Operations

| Ref | Topic                        | Why It Matters              | Answer / Comments               |
| --- | ---------------------------- | --------------------------- | ------------------------------- |
| 1.1 | Project Governance (RACI)    | Faster setup and alignment  | Technical Contact: Name / email |
| 1.2 | Operational & Timeline Risks | Avoids scheduling conflicts | Month, year                     |
| 1.4 | A/B Testing                  | May alter the timeline      | [ ] Yes or [ ] No               |

## Feature Scope

| Ref | Topic                         | Why It Matters                       | Answer / Comments                                                                                                                             |
| --- | ----------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 | Realm & Site Rollout          | Models train on real production data | Production Realm Details: Realm ID: zz01-staging. Site ID: Example Home Goods US. Test Realm Details: Realm ID: wxyz. Site ID: homegoods_test |
| 2.2 | Site Architecture             | Technical compatibility              | [x] SFC PWA                                                                                                                                   |
| 2.3 | Capability / Adoption Pattern | Rollout sequencing                   | [x] On-Site Search                                                                                                                            |
| 2.4 | Capability Alignment          | Matches business expectations        | [x] On-Site Search [x] Category Browse                                                                                                        |

## Activity Data

| Ref | Topic                                       | Why It Matters           | Customer Action                       |
| --- | ------------------------------------------- | ------------------------ | ------------------------------------- |
| 3.1 | Activity data source                        | Prevents training delays | [x] Adobe Analytics. We have 60 days. |
| 3.2 | Production Data Required for Model Training | Production data required | [ ] Yes or [ ] No                     |

## Catalog Data

| Ref | Topic                                   | Why It Matters                    | Answer / Comments      |
| --- | --------------------------------------- | --------------------------------- | ---------------------- |
| 4.1 | Language / Locales                      | Primary language for embeddings   | Language / locale      |
| 4.2 | Product Merchandising                   | Aligns tiles with catalog records | [ ] Master [ ] Variant |
| 4.3 | Catalog Size and Optimization           | Reduces processing                | Enter total # of items |
| 4.4 | Product Image Accessibility and Hosting | Images must be reachable          | [ ] Yes or [ ] No      |

## Current-State Search Implementation

| Ref  | Topic                               | Why It Matters                       | Answer / Comments                                       |
| ---- | ----------------------------------- | ------------------------------------ | ------------------------------------------------------- |
| 5.2  | Custom Search / Sorting Rules Logic | Unmapped logic causes review defects | Provide function & logic details                        |
| 5.8  | Storefront Sorting Options          | Preserves ranking                    | Sorting option name: Product attribute: Sort direction: |
| 5.11 | Search Results Pagination           | ACS returns only the current page    | [ ] Yes or [ ] No                                       |

## Environments

| Ref | Topic          | Why It Matters               | Answer / Comments                                                        |
| --- | -------------- | ---------------------------- | ------------------------------------------------------------------------ |
| 6.1 | Dev / Staging  | Prevents work stoppages      | Business Manager URL: Storefront URL: IP allowlisting: [ ] Yes or [ ] No |
| 6.2 | DEV-PRD Parity | Prevents configuration drift | [ ] Yes or [ ] No                                                        |
