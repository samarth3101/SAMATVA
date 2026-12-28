# SAMATVA Phase 8 walkthrough

## A two-minute evaluator demo

1. Open [SAMATVA](https://samatva-market.vercel.app/login) and choose **Continue as evaluator**. Use fictional information.
2. Open **Ask Sam → Voice → Try sample conversation**. Add size and binding, then **Use draft**. The script simulates both turns without a microphone. Edit the draft before sending it for review. Confirm that the product and binding service stay separate. Leave the actual enquiries unsent.
3. Open **Buy products** and use the camera to select a clear printed label. Choose the printed language and **Read on device**. Correct any recognition mistakes before searching. A photograph never sets a price.
4. Go to **Grow business → Create promotion**. Select Hindi or Marathi, edit the invitation and download subtitles. Optionally preview a short MP4 you own. Switching languages loads a new template. This is a local caption editor. It does not translate the speech in the clip.

## Business walkthrough with local fixtures

Follow the [four-role guide](phase-7-demo-guide.md) to create a restock request. Business data requires membership. Local accounts are unavailable on the public site.

- Open the request as the supplier. Choose **Dictate quote → Try sample transcript**. Two packs of six at ₹30 each plus ₹50 delivery comes to ₹110 per pack basis or ₹410 per unit basis. Choose the intended basis and review the form. No quote is sent until you submit.
- For a shortage, add a delivery note before sharing the claim. The **Dictate note** editor also works on held-stock audit notes and supplier replies. Review any proposed text. Quantities, dates and stock changes still need a human decision.
- Open **Business brief** as the owner or manager. Check open requests, current quotes, pending orders and outstanding replacement units. For shops, the weekly report compares recent open enquiries with available stock and lists up to five shortfalls. It does not forecast sales.

## Read-only connector

In **Business brief → Connect Cowork**, create a key only if you intend to share the displayed aggregates and product labels. Use the displayed HTTPS endpoint with a client supporting streamable HTTP POST and a private bearer header. Keep the key out of URLs, screenshots, logs and prompts. The client must support this authentication method. The key is displayed once. Issuing a replacement revokes the old key.

The MCP tools are `daily_brief`, `procurement` and `weekly_demand`. Each accepts an empty arguments object. The server selects the workspace from the credential and checks membership on each call. Keys expire in seven days. Choose **Revoke access** to end access immediately. The client cannot send messages or update business records. Protocol checks use a local client. An actual Indus Cowork session and scheduled delivery have not been verified.

## Test and spending boundaries

Public AI remains simulated. [Previous hosted verification](sarvam-verification.md) covers a different set of calls. Keep the existing ₹5 aggregate limit closed. Migration 0020 adds seven disabled slots with no budget increase. Migration 0021 adds the scoped report and stores only hashed connector credentials.

| Capability | Working without paid calls | Gated path tested with fixtures |
| --- | --- | --- |
| Visual shopping | On-device Tesseract OCR in English, Hindi and Marathi | GLM-5.3 Flash list or label |
| Request checks | Local ambiguity and exclusion checks | Prism clarification suggestion |
| Dictate | Editable samples and deterministic quote calculations | Reviewed WAV clip up to 12 seconds |
| Voice Agent | Scripted clarification and editable draft | Browser SDK and server-issued session handoff |
| Content Studio | Six caption templates and SRT export | Single-speaker MP4, up to 4 MB and six seconds, one preset-voice dub |

The voice path requires an assigned server-side agent with a provider-enforced one-minute cap and no transaction tools. It collects user turns for review. No live account setup, external agent tool access or completed paid call is implied. Dubbing requires an approved preset voice and explicit clip consent. Voice cloning is disabled. The short-lived export receipt is bound to the user, workspace and target language. Nothing is published automatically.

Run from the repository with Docker, Chromium, Node 26 and the dependencies installed.

```sh
npm run typecheck
SAMATVA_DISABLE_SARVAM=1 npm test
npm run security:scan
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase7-acceptance.mjs
```

The acceptance runner builds a disposable database, verifies an upgrade and restore, and runs desktop and mobile browser checks. The provider tests inject synthetic responses. A successful run is not proof of a live provider call.
