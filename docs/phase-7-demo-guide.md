# SAMATVA · Phase 7 Demo Guide & Usability Sheet

> **Offline rehearsal mode only.** All AI provider slots remain disabled (`enabled: false`) and `SAMATVA_DISABLE_SARVAM=1` stays enforced. Label the sample transcript clearly during rehearsal. Never treat a rehearsal as live speech accuracy, billing, or field evidence.

## 90-second walkthrough

| Time | What the viewer sees | What to emphasize |
| --- | --- | --- |
| **0–15 s** | One Marathi request (“मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे.”) becomes two independently editable lines. | Tap **Speak → Try sample transcript** during offline rehearsal. Point out **What was heard / What SAMATVA understood / What will happen on confirmation**, zero “SKU” jargon, and explicit date confirmation on Saturday IST. |
| **15–30 s** | Buyer chooses Kiran Stationery for 30 notebooks and Pune Bindery Studio for binding separately. Kiran sees **18 on hand · 12 short** and privately asks Deccan Paper Co. for 12. | Emphasize privacy: the buyer never sees supplier names or wholesale rates; the supplier never sees buyer identity or retail pricing. |
| **30–45 s** | Deccan quotes “two packs of six at ₹30 each, ₹50 delivery”. If bare “each” is ambiguous, SAMATVA asks **per unit (₹410)** vs **per pack (₹110)**. Kiran approves the ₹410 PO. | Approving the PO does **not** increment stock (stays at **18**). |
| **45–60 s** | Kiran confirms **12** physically received (invoice `DP-P7-001`). Stock moves from **18 → 30**, enabling the **₹1,350** retail pickup offer (`30 × ₹45`). | Buyer receives the offer live without refreshing the browser. |
| **60–75 s** | Buyer accepts the **₹1,350** pickup offer explicitly. Pune Bindery quotes independently and the buyer declines binding without affecting the notebook order. | Open **Activity** to show both outcomes tracked separately. |
| **75–90 s** | Switch to the separate **₹2,400** grocery example (`PO-025` Marathi vs `ST-118` English). Reveal the tea pack substitution (`6 × 250 g` vs `12 × 125 g`) and the **₹300** oil shortage (10/12 received → 9 after sale → 14 arriving on `ST-119`: 12 billed `₹1,800` + 2 replacements → **23** on hand). | Show single-page pilot boundary (`≤ 12` rows, never truncated) and separate owner-authorized views. |

## Usability observation sheet (leave blank until observed with real participants)

| Role | Session ID | Time to first correct request | Corrections required | Understood next action? (Y/N + notes) | Any incorrect commitment? (Y/N + notes) | Device / Network |
| --- | --- | --- | --- | --- | --- | --- |
| Buyer / customer | | | | | | |
| Shopkeeper / retailer | | | | | | |
| Supplier / distributor | | | | | | |
| Service provider | | | | | | |

*Unverified until field-tested: live Saaras/105B/Bulbul/Doc-AI accuracy, real vendor billing debits, Indus grant terms, taxes, mobile Safari/Android WebView audio hardware behavior, and multi-day real-world network conditions.*
