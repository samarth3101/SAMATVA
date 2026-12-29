# Hosted Sarvam verification · 27 December 2026

At the time of this test the evaluator used simulated assistance. The [current evaluator](https://samatva-market.vercel.app/) also offers opt-in live Sarvam 105B enquiry drafts. One temporary authenticated account tested the deployed API routes with synthetic inputs. Merchant extraction was limited to a dedicated shop. No orders or inventory changes were confirmed.

| Capability | What the live check showed |
| --- | --- |
| Bulbul v3 | A Marathi notebook request produced an 82,834-byte WAV. |
| Saaras v4 | Transcribing that WAV preserved the quantity 30 but rendered “वह्या” as “वया”. The transcript needs human review. |
| Sarvam 105B | A three-notebook request returned duplicate lines, a carton the buyer did not request, and echoed instructions. After adding catalogue, quantity and evidence checks, a deployed replay of the saved result asked the buyer to choose a single unit or a carton. This check reused the original response. |
| Document AI Extract | Marathi order PO-025 and English invoice ST-118 each yielded two rows totaling ₹2,400. The tea changed from six 250 g packs to twelve 125 g packs. Both documents listed twelve 1 L oil bottles. |
| Mayura | The English question “When will my order arrive?” produced Marathi text. |
| Transliteration | The search term “pune” produced “पुणे”. |

## Spending and access

The database recorded seven successful submissions across six capabilities, six document status polls and two result reads. The [slot plan](../lib/provider-manifest.ts) reserved ₹5 in total. Its estimates add up to ₹2.828 at the planned input limits. These are application accounting figures. The provider did not return an actual charge in the ledger.

Each slot allowed a single submission. Replaying the interpretation used zero further submissions. An extra request returned `SLOT_CONSUMED`. Missing authentication, legacy anonymous routes, oversized messages and malformed audio were rejected before dispatch. A separate evaluator session had no live access.

[Server-side scope checks](../lib/provider-scope.ts) require a matching production project, account, unexpired scope, activation flags and server credentials. The database independently checks the caller, workspace, mode, model, budget and server proof. The disabled seed rows in migration 0017 are plans. The private binding used the current model identifiers from the slot plan for both language routes.

All seven slots were disabled after testing and retain their consumed state. The temporary login and shop were disabled, the database proof revoked and the temporary Vercel variables removed. The public deployment at the time of this test ran with `SAMATVA_DISABLE_SARVAM=1`. The later opt-in text campaign uses a separate quota and key binding. The test did not assess physical microphones, camera quality or language accuracy across users.
