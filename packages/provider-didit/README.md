# @blueolive/sentinel-provider-didit

Didit adapter for Sentinel's provider-neutral `IKYC` interface. It verifies a business representative's identity: ID document, liveness and face match.

> **Disclaimer:** Didit is used as an **example** provider only. Didit is not affiliated with, sponsored by or endorsed by Sentinel or Blue Olive LLC. Check Didit's own terms, pricing and data-protection obligations before production use.

```bash
npm install @blueolive/sentinel-core @blueolive/sentinel-provider-didit
```

```ts
import { KycVerificationFlow, InMemoryEvidenceStore, InMemoryVerificationSessionStore } from '@blueolive/sentinel-core';
import { DiditProvider } from '@blueolive/sentinel-provider-didit';

const provider = new DiditProvider({
  apiKey: process.env.DIDIT_API_KEY!,             // server-side only
  workflowId: process.env.DIDIT_WORKFLOW_ID!,     // workflow with ID document + liveness + face match
  webhookSecret: process.env.DIDIT_WEBHOOK_SECRET!,
});
const kyc = new KycVerificationFlow({
  provider,
  sessions: new InMemoryVerificationSessionStore(),
  evidence: new InMemoryEvidenceStore(),
  linkBaseUrl: 'https://app.example.com/verify',
});
```

## What it does

- **Sessions:** creates sessions (`POST /v3/session/`) and fetches and normalizes decisions (`GET /v3/session/{id}/decision/`).
- **Webhooks:**
  - Checks HMAC-SHA256 over the exact raw body (`X-Signature`, with `X-Signature-Previous` during secret rotation), compared in constant time.
  - Rejects webhooks whose signed `timestamp` is more than 5 minutes off.
- **Data deletion:** asks Didit to erase session data (`DELETE /v3/session/{id}/delete/`).
- **Simulator:** `@blueolive/sentinel-provider-didit/testing` exports `MockDidit`, a simulator built from Didit's public documentation, for offline tests and demos. Passing against the simulator does not prove compatibility with the real service.

The adapter was validated against the real Didit **sandbox**:
- session creation and decisions;
- real signed webhooks;
- duplicate, tampered and replayed deliveries.

Live mode has not been tested.

## License

Apache License 2.0. Copyright 2026 Blue Olive LLC. See `LICENSE` and `NOTICE`. Requires `@blueolive/sentinel-core` (peer dependency) and Node.js 20 or later.
