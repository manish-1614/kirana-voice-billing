# Phase 3 plan: correct first, then fast to use, then complete

Written 2026-12-24. Status: **proposed, not started**. No code changes until the owner approves.

Goal: at the counter the app never bills a wrong item, shows the whole bill at a glance, lets any
number be corrected in one or two taps, understands the shop's own words, and does everything
the web app did.

## How this plan is ordered

| Order | Phase | Why here |
|---|---|---|
| 1 | A. Never bill the wrong thing | Money is at stake, and the live database is now in use |
| 2 | B. Bill screen | The most-used screen |
| 3 | C. Web app parity | Features you built and expect |
| 4 | D. The shop's vocabulary | Needs A (correct matching) underneath it |
| 5 | E. Your real catalogue | Needs D's naming rule before you type in items |
| — | F. Release and later ideas | Owner decides |

One date does not move: the pinned voice model shuts down on **2027-03-31** (task F1).

Each phase ends with its own check by you on a phone before the next starts.

## Rules for every task

- One task, one commit, on a branch. Nothing is pushed or deployed without the owner.
- Gates: `pnpm test:all` (external keys blank), `pnpm build`,
  `android\gradlew.bat test assembleDebug assembleStaging assembleRelease`, and
  `connectedDebugAndroidTest` for screen changes.
- A test that fails before the fix and passes after it, for every bug.
- **[H]** = owner only: real keys, the live database, deploys, signing, phone installs.
- Database changes are new migration files, rehearsed on a local PostgreSQL before the owner applies them.

---

## Phase A. Never bill the wrong thing

### Findings

**A-F1 (confirmed, serious).** With a real database, a name the database does not know is matched
against the built-in **sample** catalogue. Probed with a fake empty database: `maggi` → sample
Maggi ₹14, `namak` → sample Tata Salt ₹28, `sarso` → sample Mustard Oil ₹145, `jeera` ₹380,
`haldi` ₹32. Cause: `lib/item-resolver.ts` falls through to the in-memory path when the database
returns no rows (line 276) or errors (line 283). The sample ids are not database ids, so adding
such a line should fail; that last step is inferred, not tested.

**A-F2 (from reading code).** Variant information for real items is looked up in the sample list
(`attachVariantInfo`, `matchVariantGroup` in the same file), and `app/api/session-items/route.ts`
(lines 188, 249) also falls back to sample items.

**A-F3.** Nothing tests the database functions against PostgreSQL. That is how adding an item and
changing a price were broken on every call until migration 14.

### Tasks

| ID | Task | Done when | Size |
|---|---|---|---|
| A1 | When a database is configured, never read the sample catalogue. No match = "not found" (offer to register). Database error = a visible "database problem" message, never a guess | The A-F1 probe returns `not_found` for all words; an error returns `error` | M |
| A2 | Same rule in the session-items route, variant lookup, price changes and catalogue admin. List every `SEED_CATALOG` / `getAllCatalogItems` use and justify or remove it | A test fails if a configured server returns a sample id | M |
| A3 | Database test suite: build a throwaway PostgreSQL, apply stand-ins for Supabase roles, then `upgrade-from-01.sql`; call every function the server calls; check access rules and finalized-bill locking | `pnpm test:db` passes locally | M |
| A4 | End-to-end check of server + database (add, override, variant, undo, finalize, reopen, new item, price change, merge). Needs a local Supabase stack in Docker, which is a large download: **ask the owner first**. Without it, use a written phone checklist | Every flow works against a real database | L |
| A5 | After A1–A4, **[H]** phone smoke test on the live database with a test bill | Checklist signed off | S |

---

## Phase B. Bill screen

### Findings

- In the emulator capture the bill area is roughly a quarter of the screen; customer name, add item,
  six buttons, a text box and a large HOLD button take most of the rest (`ui/BillingUi.kt`).
- Each row is two lines with 12 dp padding (`ui/billing/BillTable.kt`).
- Rows open an edit panel when tapped, but nothing shows they can be tapped. The owner did not
  know the price override existed.
- The override field has no number keyboard (`ui/billing/EditItemSheet.kt`).

### Target layout (phone, portrait)

```
┌──────────────────────────────────────────┐
│ #49  Ramesh ✎          ● Ready   ⋮       │  one-line header
├──────────────────────────────────────────┤
│ Item              Qty     Rate    Amount │
│ Sugar            500 g    115       58   │
│ Gota sarso       250 g    100       25   │
│ Atta               2 kg    38*      76   │  * = special rate
│ …                                        │  the list takes all free height
├──────────────────────────────────────────┤
│ 3 items                     TOTAL  ₹159  │
├──────────────────────────────────────────┤
│ [+ Item]  [Undo]  [Finalize]     (HOLD)  │
└──────────────────────────────────────────┘
```

| ID | Task | Detail | Done when | Size |
|---|---|---|---|---|
| B1 | One-line header | Bill number, customer name (tap to edit), status, overflow menu (New bill, History, Catalogue, Mic, Diag) | Separate name field gone | M |
| B2 | Compact rows | Single line, four columns, numbers right-aligned; long names wrap to a second line; variant shown small | At least 8 rows visible on the Pixel emulator | M |
| B3 | Edit in place | Tap **Qty** → quantity chips and number pad. Tap **Rate** → number pad, shows catalogue rate and "this bill only". Tap name → switch variant. Each saves in one more tap | Changing a rate takes 2 taps plus typing | L |
| B4 | Delete and undo | Swipe a row to delete, with "Undo" for a few seconds; delete also in the edit panel | No accidental permanent loss | M |
| B5 | Bottom bar | Add item, Undo, Finalize, HOLD in one bar; "+ Item" opens a panel with search and quantity; typed voice command moves into that panel | Controls use at most a quarter of the height | L |
| B6 | Feedback | New or changed row highlights and scrolls into view; total animates briefly | Visible without reading the whole list | S |
| B7 | States | Empty, finalized (read-only with Reopen), no voice, pending confirmation, keyboard open, large font (1.3×), tablet two-pane | Screen tests for each; touch targets at least 48 dp | M |

Before B1, show the owner two or three picture mock-ups and let them pick.

**Special-rate question:** today an override applies to one line. A "use this rate for the rest of
today" option is possible but is a new feature (see decisions).

---

## Phase C. Web app parity

From reading both code bases. **C0 is a walkthrough with the owner to catch anything missed.**

| Web feature | Android today | Action |
|---|---|---|
| Rate override on a line | Present, hidden | B3 |
| Delete a line from the table | Only in edit panel | B4 |
| Switch variant from the row | Only in edit panel | B3 |
| Merge duplicate catalogue items | **Missing** | C1 |
| History filters: status and date | **Missing** (search only) | C2 |
| Example phrases on an empty bill | **Missing** | C3 |
| New item: calculated line total and loose/fixed choice | **Missing** | C4 |
| Manual add with suggestions | Present | Restyle in B5 |
| Register unknown item and add | Present | C4 |
| Ambiguity choice and confirmation | Present | Check in B7 |
| Customer name, finalize, reopen, undo, typed command, mic choice, slow-network notice | Present | Keep |
| Keyboard shortcuts | Not needed on a phone | Only if a hardware keyboard is used |

| ID | Task | Done when | Size |
|---|---|---|---|
| C0 | Run the web app side by side with the owner and complete this table | Owner agrees the list | S |
| C1 | Merge screen in Catalogue: pick duplicate and keeper, see the effect, confirm | Server merge test and screen test | M |
| C2 | History: status chips and date picker, using the server's existing `status` and `date` filters | Filtered results match the web | S |
| C3 | Tappable example phrases on the empty bill | Tap sends the phrase | S |
| C4 | New-item form: loose/fixed choice, live line total, category list | Total equals the saved line | M |

---

## Phase D. The shop's vocabulary

Whole spices are called **gota** or **khada** (also sabut); ground ones **pisa** or **powder**.
Today `gota jeera` and `khada sarso` are simply not found, and bare `sarso` can match mustard **oil**.

### Rules to build (owner to confirm)

1. A form word (gota, khada, sabut, akha) means **whole**; (pisa, pisi, powder) means **ground**.
2. If a form is said, only that form can match.
3. If no form is said and both exist, ask on screen. If only one exists, use it.
4. A spice never matches an oil unless "tel" or "oil" is said.
5. "Gota" also means "piece" in some speech ("do gota nimbu"). A number before it is a count, not a form.

| ID | Task | Detail | Done when | Size |
|---|---|---|---|---|
| D1 | Vocabulary table | Owner fills in names per spice (sarso, jeera, golki, dhaniya, methi, saunf, ajwain, haldi, mirch, …), including which words mean the same | Table in `docs/` | S **[H]** |
| D2 | Name understanding | Split a name into form + base before matching, in the server resolver; synonyms kept as data, not code | Phrase tests from D1 pass | M |
| D3 | Ask when unsure | Link whole and ground as variants (the variant tables now exist) so the confirmation card shows both | "jeera" asks; "khada jeera" does not | M |
| D4 | Voice instruction | Tell the model to keep form words in the item name and never translate spice names | Bridge test; live check | S |
| D5 | Teach on the spot | When a name is not found: "Which item did you mean?" then remember it as an alias | A second use matches directly | M |
| D6 | Real speech check | **[H]** 30 phrases including 10 spice ones; record misses | At least 28 of 30 | S |

---

## Phase E. Your real catalogue

The database holds 29 mostly sample items.

| ID | Task | Done when | Size |
|---|---|---|---|
| E1 | Import from a spreadsheet: name, form, unit, price, category, spoken names. Shows what will be added, changed or skipped before writing | A trial file imports with a preview; bad rows are named | M |
| E2 | Retire sample items by archiving, never deleting (old bills keep them) | Sample items no longer match | S |
| E3 | **[H]** Enter your items, check prices, then take a backup | Backup made after entry | owner |
| E4 | Automatic daily backup to a folder outside the project | Restore tried once on a local database | M |

---

## Phase F. Release, then optional ideas

| ID | Task | Note |
|---|---|---|
| F1 | Try the newer voice model and switch before **2027-03-31** | Compare on the D6 phrases; check price first |
| F2 | **[H]** Deploy to Cloud Run, create the signing key, install on the phone, use for one week | `docs/cloud-run-release-checklist.md` |

Optional, none planned until you ask: send a bill on WhatsApp; show your UPI QR on a finished bill
(display only, the app handles no money); daily sales summary; udhaar (credit) notebook per
customer; full Hindi screens; billing while offline (large).

---

## Decisions for the owner

| # | Question | My suggestion |
|---|---|---|
| 1 | Spice said without "gota/pisa" and both exist: ask, or assume one? | Ask |
| 2 | Special rate: this line only, or rest of the day too? | This line only for now |
| 3 | Phone only, or a tablet at the counter too? | Design for phone, keep tablet working |
| 4 | Download a local Supabase stack for A4? | Yes, if disk space allows |
| 5 | Which optional ideas in F matter? | Decide after a week of real use |
