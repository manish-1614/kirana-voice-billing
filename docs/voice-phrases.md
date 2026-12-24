# Voice Phrase Test Script (R1.7)

Run against a **test item name** (never mutate real production catalogue rates accidentally).
Speak each phrase using **HOLD** → speak → release, and record **Pass / Fail** and any server log note.

**Target:** at least **27 of 30** pass, and **zero wrong prices saved**.

| # | Category | Spoken phrase | Expected tool | Expected result | Pass/Fail | Note |
|---|---|---|---|---|---|---|
| 1 | Bill line | "do kilo chini" | `add_line_item` | Chini 2 kg added at catalogue rate | | |
| 2 | Bill line | "aadha kilo atta" | `add_line_item` | Atta 0.5 kg added | | |
| 3 | Bill line | "ek paav chini" | `add_line_item` | Chini 0.25 kg added (ceiled) | | |
| 4 | Bill line | "dhai sau gram maida" | `add_line_item` | Maida 0.25 kg added | | |
| 5 | Bill line | "dedh kilo chini" | `add_line_item` | Chini 1.5 kg added | | |
| 6 | Bill line | "ek packet maggi" | `add_line_item` | Maggi 1 packet added | | |
| 7 | Bill line | "sarson tel ek litre" | `add_line_item` | Mustard oil 1 litre added | | |
| 8 | Bill line | "500 ml sarson tel" | `add_line_item` | Mustard oil 0.5 litre added | | |
| 9 | Multi-item burst | "ek kilo chini aur do packet maggi" | 2× `add_line_item` | Two separate rows added in order | | |
| 10 | Multi-item burst | "aadha kilo atta, ek kilo maida, paav chini" | 3× `add_line_item` | Three rows added | | |
| 11 | Bill line (no add verb!) | "test sarso 25 ka 250g" | `add_line_item` | Treated as bill line, NOT catalogue registration | | |
| 12 | Price override | "chini ek kilo, 40 rupaye me lagao" | `add_line_item` (`price_override`) | Row uses ₹40; catalogue unchanged | | |
| 13 | Price override (Hindi) | "maida aadha kilo, nabbe ke bhav se" | `add_line_item` (`price_override`) | Row uses ₹90/kg; catalogue unchanged | | |
| 14 | Correction | "quantity 1 kilo karo" | `edit_last_line_item` | Last row updated to 1 kg | | |
| 15 | Correction | "wo hata do" | `edit_last_line_item` (`delete_row`) | Last row removed | | |
| 16 | Ambiguous item | "namak aadha kilo" | `add_line_item` → pending card | Banner shown; nothing inserted until Confirm | | |
| 17 | Pack register (owner phrase) | "test gota sarso ko database me add karo, Rs. 25 ka 250g" | `register_catalog_item` | Save/Cancel card: **₹100/kg (₹25 per 250g)**; NOT saved until Save | | |
| 18 | Pack register (floor rounding) | "test jeera daal do, 10 rupaye ka 150 gram" | `register_catalog_item` | Card shows **₹66.66/kg** (NOT ₹66.67) | | |
| 19 | Pack register (paav) | "test dal jod do, 30 rupaye paav" | `register_catalog_item` | Card shows **₹120/kg** | | |
| 20 | Pack register (piece) | "test toffee register karo, 5 ka 2 piece" | `register_catalog_item` | Card shows **₹2.5/piece** | | |
| 21 | Pack register (volume) | "test tel add karo, 85 rupaye 500 ml" | `register_catalog_item` | Card shows **₹170/litre** | | |
| 22 | Register (per unit) | "test urad dal ko add karo 120 rupya kilo" | `register_catalog_item` | Card shows **₹120/kg** | | |
| 23 | Register Cancel | Tap Cancel on card from #17 | `dismiss_pending_catalog` | Card disappears; item NOT in catalogue | | |
| 24 | Register Duplicate | Repeat #22 after saving once | `register_catalog_item` | Error: already exists at ₹120/kg, say 'rate … karo' | | |
| 25 | Rate change (direct) | "test urad dal ka rate 130 karo" | `update_catalog_price` | Card shows **₹120 → ₹130/kg**; NOT saved until Save | | |
| 26 | Rate change (pack price) | "test urad dal ka rate 30 rupaye paav karo" | `update_catalog_price` | Card shows **₹120/kg (₹30 rupaye per paav)** | | |
| 27 | Unknown item (bill) | "xyzabcdef ek packet" | `add_line_item` → `not_found` | Plain error; nothing created in catalogue | | |
| 28 | Bill control | "naya bill" | `start_new_bill` | New bill token created | | |
| 29 | Bill control | "bill complete" | `close_bill` | Active bill finalized | | |
| 30 | Noise / short tap | Tap quickly (<300 ms) or emit silence/noise | `mic_cancel` / `no_tool_call` | Clear hint message; no wrong row or price | | |
