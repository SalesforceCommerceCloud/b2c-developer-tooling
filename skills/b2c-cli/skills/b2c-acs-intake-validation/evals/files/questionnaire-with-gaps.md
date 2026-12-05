# Example Outfitters: Agentic Commerce Search (ACS) | Shopper Agent Discovery Questionnaire

Synthetic test fixture. All names, IDs, hosts, and values are made up.

## Account | Intake Information

| Topic                  | Why It Matters                      | Answer / Comments                                                                                                                               |
| ---------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Account Information    | Clear cross-functional ownership    | Account Name: Example Outfitters. Account AE: Alex Example (alex@example.com). Commerce AE: Sam Example (sam@example.com). Account Lead CSM: NA |
| Search Solution        | Determines the data extraction path | [X] Native SF ECOM Search (lexical). Note: an A/B test with a third-party chat tool runs until year end.                                        |
| Signed Order Form      | Prevents project roadblocks         | Signed Order Form: OF                                                                                                                           |
| Implementation Partner | Clarifies project leadership        | [X] Salesforce (eng, proserv) [X] Third-party (partner). Partner Name: Example Digital. Partner Contact: Pat Partner / pat@example.net          |

## Business & Operations

| Topic                        | Why It Matters                        | Answer / Comments                                                                                                             |
| ---------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Project Governance (RACI)    | Faster setup and alignment            | Executive Sponsor: Jo Sponsor jo@example.com. Business Contact: Lee Business lee@example.com. Technical Contact: Name / email |
| Operational & Timeline Risks | Avoids scheduling conflicts           | Desired go live: end of March 2027. [OPEN] Pending contract, upgrading SKU. Code freeze mid-November to early January.        |
| Deployment & Security        | Change management across environments | The partner owns code deployment and data replication. Catalog changes on Staging are replicated to Production nightly.       |

## Feature Scope

| Topic                  | Why It Matters                       | Answer / Comments                                                                                                                  |
| ---------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Realm & Site Rollout   | Models train on real production data | Realm ID: abcd (production instance abcd_prd). Site ID: example_us. Storefront URL: https://www.example.com/. Locale: en_US        |
| Realm type             | Test realms need approval            | [X] Production / live traffic                                                                                                      |
| Phase 2+               | Sequences rollouts                   | Realm ID: abcd. Site ID: example_ca, example_mx. Locales: en_CA, fr_CA, es_MX. Price book picked per country by a site preference. |
| Site Architecture      | Technical compatibility              | [X] SFCC SFRA                                                                                                                      |
| Adoption Pattern       | Rollout sequencing                   | [x] Both: On-Site Search & Shopper Agent                                                                                           |
| Capability Alignment   | Matches business expectations        | [x] On-Site Search. Shopper Agent: [X] Product Expert [X] Cart Actions [TBD] Site FAQ                                              |
| Shopper Agent Licenses | Missing licenses cause roadblocks    | Confirmed - needed licences and core orgs will be provided                                                                         |

## Activity Data

VERY IMPORTANT: Salesforce will NOT start modeling until at least 90 days worth of Activity Data has been provided.

| Topic                 | Why It Matters                           | Customer Action                                                                             |
| --------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| Activity data source  | Prevents training delays                 | [X] SF OOB Commerce Intelligence Platform (CIP) [X] Google Analytics (GA4). Start with CIP. |
| Days of activity data | Modeling needs at least 90 days          | About 14 months in CIP                                                                      |
| Production data       | Prevents training on non-production data | Activity data comes from the live Production site example_us.                               |

## Catalog Data

| Topic                 | Why It Matters                         | Answer / Comments                                                                                                                                          |
| --------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language / Locales    | Primary language for embeddings        | Default: en_US. Others: none. English version: [X] Yes                                                                                                     |
| Product Merchandising | Aligns tiles with catalog records      | [X] Variation Base Product (Master) [X] Variation Product [X] Product Set                                                                                  |
| Product Slicing       | Product slicing isn't supported        | [X] Yes. [x] Color: 18 categories slice 40 products by colour. No catalog changes planned.                                                                 |
| Catalog Size          | Catalog bloat slows extraction         | Total: 52,000 in the master catalog shared by all brands. Searchable: 4,100 online, searchable, categorized in the US storefront catalog. Optimize: [X] No |
| Image URL Resolution  | Environment-specific URLs break images | [x] Yes. Point at https://staging-example.example.net/images/                                                                                              |
| Catalog Completeness  | External feeds must be indexed         | Names, descriptions and images come from a PIM imported into the master catalog. Prices from one price book. Stock from the ERP.                           |

## Current-State Search Implementation

| Topic                         | Why It Matters                       | Answer / Comments                                                                                                                                                                                 |
| ----------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search & Sorting Custom Logic | Unmapped logic causes review defects | Runtime filters: none. Boost & bury: none in code. Redirects: standard. Multi-pricebook: no on US. Other: custom autocomplete.                                                                    |
| Search As You Type            | Unmapped logic causes review defects | After typing (3 characters): suggested terms, categories, products                                                                                                                                |
| Searchable Attributes         | Current-state searchable attributes  | name 2.5, ID 1.0, color 3.0, customModel 4.0                                                                                                                                                      |
| Refinements                   | Preserves refinements                | Root category: Colour, Size, Price (USD buckets), Material. Another 60 categories define their own.                                                                                               |
| Sorting Rules                 | Preserves ranking                    | Keyword rule: dynamic attribute views 40%, revenue 30%, conversion 20%, orders 10%. Options: Best Sellers (revenue, units, views at 33% each), New Arrivals, Price high to low, Price low to high |
| Search Preferences            | Foundational search behavior         | [X] Show Orderable Products Only [X] Search Suggestions                                                                                                                                           |
| Pagination                    | ACS returns only the current page    | Load more / lazy load combo                                                                                                                                                                       |

## Environments

| Topic               | Why It Matters               | Answer / Comments                                                                                                                                                                                                                                                                            |
| ------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dev / Staging       | Prevents work stoppages      | Dev BM: https://dev.example.net/on/demandware.store/Sites-Site. Dev storefront: https://dev-us.example.net. Storefront Password: Winter-Demo-2026. Shared with other brand work. Staging BM: https://staging.example.net/on/demandware.store/Sites-Site. Staging password: shared separately |
| Sandbox Expiry      | Stability                    | [X] Yes                                                                                                                                                                                                                                                                                      |
| Sandbox–Prod Parity | Prevents configuration drift | [X] Yes                                                                                                                                                                                                                                                                                      |
| Stability           | Protects engineering time    | [X] Yes                                                                                                                                                                                                                                                                                      |

## Shopper Agent Access & Org Details

| Topic         | Why It Matters                | Answer / Comments                                                                                         |
| ------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| ECOM Access   | End-to-end testing            | Realm ID: abcd. Site ID: example_us. [OPEN] Storefront user to be created by the partner                  |
| SLAS          | API permissions for the agent | [OPEN] Partner creates a private SLAS client once redirect URIs are confirmed                             |
| SCAPI         | The agent reads the catalog   | Short Code: abc12345. Organization ID: f_ecom_abcd_dev. Site ID: example_us. Locale: en-US. Currency: USD |
| SF Org Access | Where the agent is set up     | [OPEN] Contact, login URL and sandboxes to be provided                                                    |
| Other Agents  | Reuse existing workflows      | None                                                                                                      |
