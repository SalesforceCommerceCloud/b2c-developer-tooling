# Example Garden Supply: Agentic Commerce Search (ACS) | Shopper Agent Discovery Questionnaire

Synthetic test fixture. All names, IDs, hosts, and values are made up.

## Account | Intake Information

| Ref | Topic                  | Why It Matters                      | Answer / Comments                                                                                                                                                 |
| --- | ---------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1 | Account Information    | Clear cross-functional ownership    | Account Name: Example Garden Supply. Account AE: Alex Example (alex@example.com). Commerce AE: Sam Example (sam@example.com). Account Lead CSM: none assigned yet |
| 0.2 | Search Solution        | Determines the data extraction path | [X] Native SF ECOM Search (lexical) [ ] 3rd Party                                                                                                                 |
| 0.3 | Signed Order Form      | Prevents project roadblocks         | Signed Order Form: https://files.example.com/shared/example-garden-order-form-signed.pdf (signed October 2026)                                                    |
| 0.4 | Implementation Partner | Clarifies project leadership        | [ ] Salesforce (eng, proserv) [ ] Customer [X] Partner. Partner name: Example Digital. Contact: Pat Partner / pat@example.net                                     |

## Business & Operations

| Ref | Topic                           | Why It Matters                        | Answer / Comments                                                                                                                                                               |
| --- | ------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1 | Project Governance (RACI)       | Faster setup and alignment            | Executive Sponsor: Jo Sponsor jo@example.com. Business Contact: Lee Business lee@example.com. Technical Contact: Kim Tech kim@example.com. All available kickoff to post-launch |
| 1.2 | Operational & Timeline Risks    | Avoids scheduling conflicts           | Desired go live: May 2027. Code freeze: none planned.                                                                                                                           |
| 1.3 | Deployment & Security Protocols | Change management across environments | Example Digital deploys code after sign-off from Kim Tech. Data replicates from Staging to Production nightly at 02:00, with incremental updates every hour.                    |
| 1.4 | A/B Testing                     | A/B testing may alter the timeline    | [ ] Yes [X] No                                                                                                                                                                  |

## Feature Scope

| Ref | Topic                           | Why It Matters                       | Answer / Comments                                                                                                                              |
| --- | ------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 | Realm & Site Rollout            | Models train on real production data | Production Realm Details: Realm ID: efgh. Site ID: garden_us. Storefront URL: https://www.example.org/. Test Realm Details: Realm ID: Site ID: |
| 2.2 | Site Architecture               | Technical compatibility              | [X] SFCC SFRA                                                                                                                                  |
| 2.3 | Capability / Adoption Pattern   | Rollout sequencing                   | [X] On-Site Search Only                                                                                                                        |
| 2.4 | Capability Alignment            | Matches business expectations        | ACS: [x] On-Site Search [x] Suggestions [ ] Category Browse. Interfaces: [x] Browser [x] Mobile App                                            |
| 2.5 | Shopper Agent Required Licenses | Missing licenses cause roadblocks    | Not applicable: on-site search only.                                                                                                           |

## Activity Data

| Ref | Topic                                       | Why It Matters           | Customer Action                                                     |
| --- | ------------------------------------------- | ------------------------ | ------------------------------------------------------------------- |
| 3.1 | Activity data source                        | Prevents training delays | [X] SF OOB Commerce Intelligence Platform (CIP). About 18 months.   |
| 3.2 | Production Data Required for Model Training | Production data required | [X] Yes. Catalog and activity data both come from the live US site. |

## Catalog Data

| Ref | Topic                                   | Why It Matters                    | Answer / Comments                                                                                                                                                         |
| --- | --------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1 | Language / Locales                      | Primary language for embeddings   | Most detailed locale: en_US. English version: [X] Yes                                                                                                                     |
| 4.2 | Product Merchandising                   | Aligns tiles with catalog records | Types: [X] Variation Base Product (Master) [X] Variation Product. Grouping: [X] Display only Variation Base Product (Master). Variants assigned directly: [X] No          |
| 4.3 | Catalog Size and Optimization           | Reduces processing                | Total: 9,800. Searchable: 7,200 online, searchable, and categorized in the garden_us storefront catalog. Remove obsolete: [X] No                                          |
| 4.4 | Product Image Accessibility and Hosting | Images must be reachable          | Hosted externally: [x] Yes. Endpoints: Production https://images.example.org/, Dev and Staging https://images-test.example.org/. Accessible without restrictions: [x] Yes |

## Current-State Search Implementation

| Ref  | Topic                               | Why It Matters                       | Answer / Comments                                                                                                                                                                    |
| ---- | ----------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 5.1  | Search As You Type (SAYT)           | Unmapped logic causes review defects | After typing (3 characters): suggested terms, categories, products; other suggestion types not used. Manual suggestions: none. Enhanced phrases: [x] No. Align with results: [x] Yes |
| 5.2  | Custom Search / Sorting Rules Logic | Unmapped logic causes review defects | None. Confirmed with Example Digital: no custom search logic.                                                                                                                        |
| 5.3  | Custom Search Preferences           | Preserves search behavior            | [x] No                                                                                                                                                                               |
| 5.4  | Catalog Search Refinements          | Preserves refinements                | [x] No                                                                                                                                                                               |
| 5.5  | Searchable Attributes               | Current-state searchable attributes  | name, ID, brand, manufacturerSKU. Shoppers search by SKU using manufacturerSKU.                                                                                                      |
| 5.6  | Search Driven Redirects             | Redirects bypass results             |                                                                                                                                                                                      |
| 5.7  | Keyword Sorting Rules               | Preserves ranking                    | Keyword rule: garden-default (relevance, then popularity). Keyword group rules: [x] No                                                                                               |
| 5.8  | Storefront Sorting Options          | Preserves ranking                    | Price Low to High: price, Ascending. Newest: creationDate, Descending. Different on search and browse: [x] No                                                                        |
| 5.9  | Merchandising Rules                 | Rules must be recreated              | None                                                                                                                                                                                 |
| 5.10 | Product Availability Overrides      | API overrides aren't visible in BM   | [x] No                                                                                                                                                                               |
| 5.11 | Search Results Pagination           | ACS returns only the current page    | [x] Yes. Page numbers: each page requests the next 24 results with an offset.                                                                                                        |

## Environments

| Ref | Topic                           | Why It Matters               | Answer / Comments                                                                                                                                                                                                                                                                                                                                                          |
| --- | ------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1 | Dev / Staging                   | Prevents work stoppages      | Dev BM: https://dev.example.org/on/demandware.store/Sites-Site. Dev storefront: https://dev-us.example.org. Dedicated to this project. Username: storefront. Password: shared separately. Staging BM: https://staging.example.org/on/demandware.store/Sites-Site. Staging storefront: https://staging-us.example.org. Password: shared separately. IP allowlisting: [x] No |
| 6.2 | DEV-PRD Parity                  | Prevents configuration drift | [X] Yes. Example Digital replicates catalog, prices, inventory, and search configuration from Production to Dev every Monday.                                                                                                                                                                                                                                              |
| 6.3 | Stability & Locked Integrations | Protects engineering time    | [X] Yes                                                                                                                                                                                                                                                                                                                                                                    |
