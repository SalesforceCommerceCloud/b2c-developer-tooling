# Critical Field Checks, Reference Review, and Blockers

This file has four parts, used in this order in step 4 of the skill:

1. [Answers that look complete but aren't](#answers-that-look-complete-but-arent): patterns to catch while parsing.
2. [Critical checks](#critical-checks): one confirmation question per critical field.
3. [Reference configuration review](#reference-configuration-review): follow-up questions when an answer departs from the configuration ACS is designed around.
4. [Blockers](#blockers): answers that stop onboarding or need an escalation.

## Answers that look complete but aren't

Real forms are filled in by several people over several weeks. Treat these as `incomplete` or `invalid`, not `complete`:

| Pattern in the answer                                                                     | Treat as                                                                                     |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `[OPEN]`, `[TBD]`, `TODO`, `TO-DO`, "pending", "in progress", "to be provided"            | `incomplete`. Record the owner named in the note, or ask for one                             |
| Future tense for a confirmation: "will be provided", "expects to have", "should be ready" | `incomplete`. A confirmation means it is true today                                          |
| A bare token where evidence is asked for, such as "OF" or "yes" for the signed order form | `incomplete`. Ask for the record link or ID                                                  |
| Both a Salesforce team and a partner ticked for one question                              | Valid only if the note says who owns which workstream. Otherwise ask                         |
| More than one tile type ticked                                                            | Valid, but goes to the reference review (tiles)                                              |
| Slicing is yes, with a note that nothing will change                                      | Still a blocker. The note doesn't remove it                                                  |
| A catalog total that covers several brands or sites                                       | Valid, but confirm the extraction is scoped to this site's storefront catalog                |
| A different answer for later phases (Phase 2+ sites, other brands)                        | Record it, but check only Phase 1. Note later-phase risks in Additional information          |
| A password or secret written out, or "shared separately"                                  | Written out: redact and flag. "Shared separately": fine, record that it was shared securely  |
| An answer in one section that contradicts another                                         | `invalid`. For example, a load-more pagination answer but "no custom search logic" elsewhere |

## Critical checks

Run one check for every **Crit** field in [field-catalog.md](field-catalog.md) that applies, even when the answer looks complete. Show the user what the form says, state the expectation, ask the question, and record **Confirmed**, **Corrected** (new value), or **Open** (owner).

| Field ID              | Ask the user                                                                                                 | Common mistakes                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `search.current`      | "Is the site on native B2C Commerce search today, or on a third-party engine?"                               | A third-party engine used only for suggestions, or an A/B test, is missed |
| `search.replacing`    | "Will ACS fully replace the third-party engine, or run alongside it?"                                        | "Yes" for search while suggestions stay on the old engine                 |
| `order.signed`        | "Is the order form fully signed? Can you share the record link or ID?"                                       | Sent, or a contract upgrade still in progress                             |
| `impl.owner`          | "Who makes the storefront changes, and who owns each workstream (search, Shopper Agent)?"                    | TBD left unresolved, or two owners with no split                          |
| `site1.realm`         | "Is this the realm the site's live production traffic runs on?"                                              | An instance hostname or SCAPI organization ID instead of the realm ID     |
| `site1.site-id`       | "Is this copied exactly from Manage Sites?"                                                                  | Site display name instead of the ID                                       |
| `site1.locales`       | "Is every shopper-facing locale listed, and are any enabled locales unused?"                                 | Only the default locale, or several locales that carry the same content   |
| `realm.type`          | "Is this realm live production, or a test realm?"                                                            | A staging instance described as a test realm                              |
| `realm.prod-id`       | "Is the production catalog kept in sync with this test realm?"                                               | No sync process                                                           |
| `site.architecture`   | "Which storefront technology serves the site today?"                                                         | Planned replatform answered instead of current state                      |
| `scope.acs`           | "Are browse or recommendations in scope for phase 1?"                                                        | Browse selected without knowing it needs a timeline discussion            |
| `licenses.agent`      | "Has the account AE confirmed every required license and the core org, today?"                               | "Will be provided", or admin license count not checked                    |
| `activity.source`     | "Which analytics system holds the clickstream data for this site, and which one should be extracted first?"  | CIP assumed when the site uses another analytics tool                     |
| `activity.days`       | "How many days of production activity data can be provided now?"                                             | History counted from before a replatform or site change                   |
| `activity.production` | "Does the activity data come from the live production site?"                                                 | Staging analytics used                                                    |
| `locale.english`      | "Is there an English catalog, or only another language?"                                                     | "Yes" when only some attributes are in English                            |
| `locale.modeling`     | "Which single language should modeling use?"                                                                 | Several languages listed                                                  |
| `catalog.tile-types`  | "On a search results page, what does one tile show: a master, a variant, or a variation group?"              | Answered from the catalog structure instead of the storefront             |
| `catalog.slicing`     | "Did you check the master catalog export for `slicing-attribute="true"`?"                                    | Answered without checking, or the storefront catalog checked instead      |
| `catalog.searchable`  | "Is this filtered on Online, Searchable, and Categorized together, for this site's storefront catalog?"      | One filter only, or the count for every site sharing the master catalog   |
| `images.env-specific` | "Where are product images hosted, and do staging and production use different hosts?"                        | Not compared                                                              |
| `images.mapping`      | "Which environment's image URLs should be used, and does an image URL load outside a browser?"               | A staging host for a production site, or a CDN that blocks non-browsers   |
| `custom.search-logic` | "Does any server code, controller, or API gateway change search parameters or pick a price book at runtime?" | Customizations not known to the person filling in the form                |
| `sort.options`        | "Is every sorting option shoppers can pick listed, with its rule?"                                           | Option names without rule definitions                                     |
| `pagination`          | "When a shopper loads more, how does the code request the next page?"                                        | Type given without the logic                                              |
| `env.dev`             | "Is this environment dedicated to this project, and not reset by others?"                                    | A shared environment with other brands or projects not mentioned          |
| `env.parity`          | "Can dev get the same catalog and search configuration as production, and who replicates it, when?"          | "Yes" without a replication plan                                          |
| `env.parity-diff`     | "Are these all the intentional differences?"                                                                 | Reduced catalog percentage left out                                       |
| `env.expiry`          | "When does the sandbox expire?"                                                                              | Default sandbox time to live not checked                                  |
| `agent.ecom`          | "Do the realm and site ID here match the Phase 1 site?"                                                      | A different site or instance than Phase 1                                 |
| `agent.slas`          | "Does the client have both `sfcc.shopper-standard` and `sfcc.session_bridge`, and is it private?"            | A public client, or a missing scope                                       |
| `agent.scapi`         | "Is the organization ID copied from Salesforce Commerce API Settings on the dev instance?"                   | Short code and organization ID from different instances                   |
| `agent.core-org`      | "Which two core sandboxes are linked to the Commerce dev and staging instances?"                             | Only production named, or sandboxes not created yet                       |

## Reference configuration review

ACS is designed around a reference site configuration. The closer a site is to it, the faster onboarding goes. When an answer departs from it, ask the follow-up question and record the result in the validation report under **Needs review**, with the class. These are not blockers unless the class is **Unsupported**.

Classes: **Recommended** (matches the reference), **Review** (works, but needs onboarding or partner review), **Unsupported** (doesn't work with ACS today; conform before go-live).

| Area                 | Signal in the form                                                                           | Ask                                                                                                                   | Class                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Tiles                | More than one tile type in `catalog.tile-types`                                              | "Can one tile type be used across the catalog? Is Merged Variation Groups on in Search Preferences?"                  | Review                                                                              |
| Tiles                | `catalog.slicing` is yes                                                                     | "Can slicing be converted to variation groups?"                                                                       | Unsupported                                                                         |
| Tiles                | No mention of default variants                                                               | "Does each master have a default variant set? Its image and price show when the query names no variant."              | Recommended if yes                                                                  |
| Images               | Instance host or CDN with bot protection in `images.*`                                       | "Does a product image URL load from a plain server-side request? If not, which reachable host can be used instead?"   | Review                                                                              |
| Product IDs          | SKU or model search mentioned in custom logic or searchable attributes                       | "Which one attribute holds the SKU shoppers search by? Exact or partial match?"                                       | Recommended with one attribute; Review with several                                 |
| Attribute IDs        | Attribute IDs with parentheses or other special characters                                   | "Can these attribute IDs be renamed?"                                                                                 | Review                                                                              |
| Refinements          | Refinements defined on many categories, not the root                                         | "Can the common refinements move to the root category? Is each attribute's bucket display value the same everywhere?" | Review                                                                              |
| Refinements          | Threshold buckets on a numeric attribute other than price, or two refinements sharing a name | "Can these use range refinements, and unique names?"                                                                  | Unsupported                                                                         |
| Sorting              | Sorting options with several attributes or weights                                           | "What does each option mean for the business (for example, what is 'Best Sellers')?"                                  | Review. Only Best Match and price ascending and descending are available by default |
| Prices               | Price books picked per shopper, country, or customer group                                   | "Can every applicable price book be assigned to the site?"                                                            | Unsupported if not                                                                  |
| Prices               | Search relies on promotional prices                                                          | "Is it understood that search sorts and filters on price book prices, not promotions?"                                | Unsupported                                                                         |
| Store pickup         | Store inventory used in search                                                               | "Does every store have an inventory list? Is Default in stock off?"                                                   | Review                                                                              |
| Locales              | Several enabled locales with the same content                                                | "Can the site use one supported locale?"                                                                              | Review                                                                              |
| Data freshness       | Replication cadence or ownership in `ops.deployment`                                         | "Is there a daily full replication plus incremental updates? When does it finish?"                                    | Recommended if yes                                                                  |
| New product launches | Products scheduled with Online From and Online To dates                                      | "Can launches use replication instead? Scheduled dates only take effect at the next indexing run."                    | Unsupported (support in progress)                                                   |
| Storefront           | Extensive custom search, tile, refinement, price, or pagination code                         | "Which customizations are search-adjacent?"                                                                           | Review                                                                              |

Data quality in the catalog itself (missing names, descriptions, or images, duplicate IDs, uncategorized products) can't be checked from the form. If the user has the catalog readiness check that Salesforce provides for Business Manager exports, suggest running it on the Phase 1 site's exports and attaching the results. Don't run it from this skill.

## Blockers

A blocker stops onboarding or needs an escalation. Record every one that applies, with its action and owner, at the top of the validation report.

| Condition                                                                            | Action                                                                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `order.signed` isn't confirmed                                                       | Onboarding can't start. Owner: account AE                                                              |
| `realm.type` is test realm                                                           | Needs Product Management approval, and the production catalog must stay in sync. Owner: account team   |
| `scope.acs` includes browse or recommendations                                       | Needs a discussion with Product on timeline feasibility before committing                              |
| `scope.adoption` includes Shopper Agent and `licenses.agent` isn't confirmed         | Missing licenses block the Shopper Agent setup. Owner: account AE                                      |
| `activity.days` is under 90                                                          | Modeling won't start until 90 days of activity data is provided                                        |
| `activity.production` is no                                                          | Model training needs production activity data                                                          |
| `activity.source` includes a source other than CIP                                   | Send the customer the extraction instructions for that analytics tool, unless they agree CIP is enough |
| `catalog.slicing` is yes                                                             | Product slicing isn't supported. Escalate before committing to a timeline                              |
| A reference review item is **Unsupported**                                           | Agree how the site conforms before go-live, or escalate                                                |
| `impl.proserv` is yes                                                                | Alert the Commerce AE right away                                                                       |
| `pagination` is load more or infinite scroll with custom code                        | A storefront code change is likely. Add it to the implementation plan                                  |
| `env.expiry` is no                                                                   | Ask for a sandbox with at least 6 months left, or a non-expiring one                                   |
| `env.dev` is missing                                                                 | Implementation can't start without a dev environment                                                   |
| `scope.adoption` includes Shopper Agent and `agent.slas` or `agent.core-org` is open | The agent can't be set up. Owner: customer technical contact                                           |
| A storefront password or client secret is written in the document                    | Don't copy it. Ask the customer to share it securely and remove it from the document                   |
