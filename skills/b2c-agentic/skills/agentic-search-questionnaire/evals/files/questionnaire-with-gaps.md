# Example Outfitters: Agentic Commerce Search (ACS) | Shopper Agent Discovery Questionnaire

Synthetic test fixture. All names, IDs, hosts, and values are made up.

## Account | Intake Information

| Ref | Topic                  | Why It Matters                      | Answer / Comments                                                                                                                               |
| --- | ---------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1 | Account Information    | Clear cross-functional ownership    | Account Name: Example Outfitters. Account AE: Alex Example (alex@example.com). Commerce AE: Sam Example (sam@example.com). Account Lead CSM: NA |
| 0.2 | Search Solution        | Determines the data extraction path | [X] Native SF ECOM Search (lexical). Note: an A/B test with a third-party chat tool runs until year end.                                        |
| 0.3 | Signed Order Form      | Prevents project roadblocks         | Signed Order Form: OF                                                                                                                           |
| 0.4 | Implementation Partner | Clarifies project leadership        | [X] Salesforce (eng, proserv) [ ] Customer [X] Partner. Partner name: Example Digital. Contact: Pat Partner / pat@example.net                   |

## Business & Operations

| Ref | Topic                           | Why It Matters                        | Answer / Comments                                                                                                             |
| --- | ------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1.1 | Project Governance (RACI)       | Faster setup and alignment            | Executive Sponsor: Jo Sponsor jo@example.com. Business Contact: Lee Business lee@example.com. Technical Contact: Name / email |
| 1.2 | Operational & Timeline Risks    | Avoids scheduling conflicts           | Desired go live: March 2027. Code freeze mid-November to early January.                                                       |
| 1.3 | Deployment & Security Protocols | Change management across environments | The partner owns code deployment and data replication. Catalog changes on Staging are replicated to Production nightly.       |
| 1.4 | A/B Testing                     | A/B testing may alter the timeline    | [X] Yes [ ] No. Testing tool: Vendor name. TO DO: If yes, send the customer instructions.                                     |

## Feature Scope

| Ref | Topic                           | Why It Matters                       | Answer / Comments                                                                                                                                                                                                                                               |
| --- | ------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 | Realm & Site Rollout            | Models train on real production data | Production Realm Details: Realm ID: abcd. Site ID: example_us. Storefront URL: https://www.example.com/. Test Realm Details: Realm ID: Site ID:                                                                                                                 |
| 2.2 | Site Architecture               | Technical compatibility              | [X] SFCC SFRA                                                                                                                                                                                                                                                   |
| 2.3 | Capability / Adoption Pattern   | Rollout sequencing                   | [x] Both: On-Site Search & Shopper Agent                                                                                                                                                                                                                        |
| 2.4 | Capability Alignment            | Matches business expectations        | ACS: [x] On-Site Search [ ] Suggestions [x] Category Browse. Interfaces: [x] Browser. Shopper Agent: [X] Product Expert [X] Cart Actions [TBD] Site FAQ                                                                                                         |
| 2.5 | Shopper Agent Required Licenses | Missing licenses cause roadblocks    | B2C Commerce: [x] Yes. Agentic Commerce Search: [x] Yes. Core Foundations: will be provided. Flex Credits: [ ] Yes [ ] No. Data Cloud Provisioning: [ ] Yes [ ] No. Core System Admin Licenses (min 5): [x] Yes. 2 Partial or 2 Full Core Org Sandboxes: [OPEN] |

## Activity Data

VERY IMPORTANT: Salesforce will NOT start modeling until at least 90 days worth of Activity Data has been provided.

| Ref | Topic                                       | Why It Matters           | Customer Action                                                                                                                              |
| --- | ------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1 | Activity data source                        | Prevents training delays | [X] SF OOB Commerce Intelligence Platform (CIP) [X] Google Analytics (GA4). About 14 months in CIP. TO-DO: send the extraction instructions. |
| 3.2 | Production Data Required for Model Training | Production data required | [X] Yes                                                                                                                                      |

## Catalog Data

| Ref | Topic                                   | Why It Matters                    | Answer / Comments                                                                                                                                                                                            |
| --- | --------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 4.1 | Language / Locales                      | Primary language for embeddings   | Most detailed locale: en_US. English version: [X] Yes                                                                                                                                                        |
| 4.2 | Product Merchandising                   | Aligns tiles with catalog records | Types: [X] Variation Base Product (Master) [X] Variation Product [X] Product Set. Grouping: [X] Display only Variation Base Product (Master). Variants assigned directly: [X] Yes. Details: Provide details. |
| 4.3 | Catalog Size and Optimization           | Reduces processing                | Total: 52,000 in the master catalog shared by all brands. Searchable: 4,100 online, searchable, categorized in the US storefront catalog. Remove obsolete: [X] No                                            |
| 4.4 | Product Image Accessibility and Hosting | Images must be reachable          | Hosted externally: [x] Yes. Endpoints: https://staging-example.example.net/images/ for all environments. Accessible without restrictions: [x] No. The CDN only allows our office IP ranges.                  |

## Current-State Search Implementation

| Ref  | Topic                               | Why It Matters                       | Answer / Comments                                                                                                                                    |
| ---- | ----------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1  | Search As You Type (SAYT)           | Unmapped logic causes review defects | After typing (3 characters): suggested terms, categories, products. Manual suggestions: none. Enhanced phrases: [x] Yes. Align with results: [x] Yes |
| 5.2  | Custom Search / Sorting Rules Logic | Unmapped logic causes review defects | None of the options checked. Other: custom autocomplete.                                                                                             |
| 5.3  | Custom Search Preferences           | Preserves search behavior            | [x] No                                                                                                                                               |
| 5.4  | Catalog Search Refinements          | Preserves refinements                | [x] No                                                                                                                                               |
| 5.5  | Searchable Attributes               | Current-state searchable attributes  | name, ID, color, customModel                                                                                                                         |
| 5.6  | Search Driven Redirects             | Redirects bypass results             | 12 redirects: 9 category, 3 content                                                                                                                  |
| 5.7  | Keyword Sorting Rules               | Preserves ranking                    | Keyword rule: dynamic attribute views 40%, revenue 30%, conversion 20%, orders 10%. Keyword group rules: [x] No                                      |
| 5.8  | Storefront Sorting Options          | Preserves ranking                    | Best Sellers: revenue, units, views at 33% each. New Arrivals: creationDate, Descending. Different on search and browse: [x] No                      |
| 5.9  | Merchandising Rules                 | Rules must be recreated              | Boost brand = ExampleBrand on all searches                                                                                                           |
| 5.10 | Product Availability Overrides      | API overrides aren't visible in BM   | [x] No                                                                                                                                               |
| 5.11 | Search Results Pagination           | ACS returns only the current page    | [x] Yes. Load more: the storefront fetches 96 results once and skips the ones already shown.                                                         |

## Environments

| Ref | Topic                           | Why It Matters               | Answer / Comments                                                                                                                                                                                                                                                                                                                 |
| --- | ------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1 | Dev / Staging                   | Prevents work stoppages      | Dev BM: https://dev.example.net/on/demandware.store/Sites-Site. Dev storefront: https://dev-us.example.net. Username: storefront. Password: Winter-Demo-2026. Shared with other brand work. Staging BM: https://staging.example.net/on/demandware.store/Sites-Site. Staging password: shared separately. IP allowlisting: [x] Yes |
| 6.2 | DEV-PRD Parity                  | Prevents configuration drift | [X] Yes                                                                                                                                                                                                                                                                                                                           |
| 6.3 | Stability & Locked Integrations | Protects engineering time    | [X] Yes                                                                                                                                                                                                                                                                                                                           |
