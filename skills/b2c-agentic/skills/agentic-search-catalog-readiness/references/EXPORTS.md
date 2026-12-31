# Getting the exports

One site, one instance, one matching set of exports per review. Supply the original files without changes. The file names below make a review easy to recognize, but the review identifies each file by its contents, not its name.

- [Part 1: Business Manager, by hand](#part-1-business-manager-by-hand)
- [Part 2: the b2c CLI](#part-2-the-b2c-cli)

## Part 1: Business Manager, by hand

Download each file into `exports/<round>` in the working folder.

### Site settings: `site.zip`

1. In Business Manager, select **Administration** from the App Launcher.
2. Open **Site Development > Site Import & Export**.
3. In the **Export** section, set **Archive Name** to `site.zip`.
4. Under **Data Units to Export**, expand **Global Data** and select only **Meta Data** and **Sorting Rules**.
5. Expand **Sites**, then the one site to review, and select only **Site Descriptor**, **Site Preferences**, **Search Settings**, and **Sorting Rules**.
6. Select **Export**. A new entry appears in the **Status** table.
7. Refresh the table until the entry's status is **Success**.
8. Download the entry, titled like **Site Export (site.zip)**.

Leave the other units cleared. Selecting all of Global Data or the whole site brings users, access roles, service credentials, and OAuth providers into the working folder, and adds nothing to the review. The site preferences can hold API keys, so keep `site.zip` in the working folder and don't send it on.

The site archive doesn't hold the catalogs, price books, or inventory: export those below.

### Catalogs: `catalog.xml`, `catalog-001.xml`, ...

1. In Business Manager, select **Merchant Tools** from the App Launcher.
2. Open **Products and Catalogs > Import & Export Products and Catalogs**.
3. Under **Catalogs**, select **Export**.
4. Select the storefront catalog assigned to the site.
5. Set **Export File** to `catalog.xml`.
6. Select **Export Entire Catalog**. A new entry appears in the **Status** table.
7. Refresh the table until the entry's status is **Success**.
8. Download the entry, titled like **Catalog Export <catalog.xml>**.
9. Repeat for each base (master) and additional catalog the site uses, as `catalog-001.xml`, `catalog-002.xml`, and so on.

A storefront catalog often assigns products that are defined in a base catalog. Export every catalog the site uses, one at a time.

### Price books: `pricebooks.xml`

1. In **Merchant Tools > Products and Catalogs > Import & Export Products and Catalogs**, under **Price Books**, select **Export**.
2. Select every price book assigned to the site, **including their parent price books**. When unsure which are assigned, select **Select All**.
3. Select **Next**, then **Export Selected Only**.
4. Set **Export File** to `pricebooks.xml` and select **Export**.
5. Refresh the table until the entry's status is **Success**.
6. Download the entry, titled like **Price Book Export <pricebooks.xml>**.

The export shows which price books are assigned to the site, but not which one is primary or which currencies are expected. When the checker can't tell a product's price, it lists the check as not assessed. Zero prices and inherited prices are supported.

### Inventory: `inventory.xml`

1. In **Merchant Tools > Products and Catalogs > Import & Export Products and Catalogs**, under **Inventory Lists**, select **Export**.
2. Select every inventory list assigned to the site. When unsure, select **Select All**.
3. Select **Next**, then **Export Selected Only**.
4. Set **Export File** to `inventory.xml` and select **Export**.
5. Refresh the table until the entry's status is **Success**.
6. Download the entry, titled like **Inventory Export <inventory.xml>**.

Base products often rely on their variants' inventory. When the checker can't tell a product's stock from the inventory, it lists the check as not assessed.

## Part 2: the b2c CLI

`b2c job export` runs the same Site Import & Export job as Business Manager, downloads the archive over WebDAV, and deletes it from the instance. Step 2 of the skill (route B) gives the two commands: the site settings first, then the catalogs, price books, and inventory. This part explains them.

### What the commands select

| Flag | Units | What the checker reads from them |
|---|---|---|
| `--site <id> --site-data site_descriptor` | `sites/<id>/site.xml` | The site ID, currency, and site settings |
| `--site-data site_preferences` | `sites/<id>/preferences.xml` | The assigned catalog, price books, inventory list, and locales |
| `--site-data search_settings` | The site's search settings (`search.xsd`), under `sites/<id>/` | Searchable attributes and refinements |
| `--site-data sorting_rules` | The site's sorting rules (`sort.xsd`), under `sites/<id>/` | Sorting rules and their assignments |
| `--global-data meta_data` | `meta/system-objecttype-extensions.xml` and custom type definitions | Custom attribute definitions and attribute groups |
| `--global-data sorting_rules` | Global sorting rules (`sort.xsd`) | Rules the site's sorting assignments refer to |
| `--price-book all` | `pricebooks/<id>/pricebook.xml` | Prices, price book parents, currencies |
| `--inventory-list all` | `inventory-lists/<id>/inventory.xml` | Stock records and default in-stock settings |
| `--catalog <ids>` | `catalogs/<id>/catalog.xml` | Products, variations, categories, assignments, images |

Both routes select only the units above. The rest (users, access roles, services and their credentials, OAuth providers, customer groups, coupons, stores, payment settings) adds nothing to the review and shouldn't sit in a working folder. Don't widen the selection to `--global-data all` or drop `--site-data`, and in Business Manager don't select all of Global Data or the whole site. The site settings archive stays in the working folder, because its site preferences can hold API keys. The second archive holds the catalog, price book, and inventory files, which are the ones to send when the onboarding team asks for the exports.

`all` for price books and inventory lists exports every one on the instance. That is simplest, and it catches the parent price books. When the instance has many large price books or inventory lists that the site doesn't use, read the site's assignments first (from the site settings export, with `b2c agentic-search readiness inspect`) and export just those IDs, plus each assigned price book's parents.

When `--output` ends in `.zip`, the CLI writes that exact file without unpacking it. Keep it as a zip: the checker reads archives directly.

### Errors

| Message or symptom | Likely cause | What to do |
|---|---|---|
| Authentication fails, or 401 | Wrong API client ID or secret, or the client lacks the scopes | The user checks the client in Account Manager (`sfcc.jobs.rw`, `sfcc.sites`) and reruns `b2c setup instance create` |
| 403 on download | The client has no WebDAV write access to Impex | The customer's admin adds Impex read/write for the client in Business Manager > Administration > Organization > WebDAV Client Permissions |
| The job fails | A data unit or ID doesn't exist on the instance | Check the IDs with `b2c sites list` and the site's assignments; the `b2c-cli:b2c-job` skill shows how to read the job log |
| The command is still running after many minutes | A large catalog | Let it finish. Don't start a second export of the same data. Run it in the background next time |
| The zip is larger than 512 MiB unpacked | A large catalog | Expected. See the byte limit in step 3 of the skill |

### Instance

Export from the instance onboarding will read, usually production. Each export runs a Site Import & Export job on that instance, so on production run large exports off-peak. Every export in a round must come from the same instance, within the same window. A staging catalog can differ from production until replication runs.
