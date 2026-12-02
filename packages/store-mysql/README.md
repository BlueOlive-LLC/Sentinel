# @blueolive/sentinel-store-mysql

MySQL / MariaDB storage for Sentinel. It implements `IEvidenceStore` and `IVerificationSessionStore` from `@blueolive/sentinel-core`.

```bash
npm install @blueolive/sentinel-core @blueolive/sentinel-store-mysql mysql2
```

```ts
import mysql from 'mysql2/promise';
import { migrate, installImmutabilityTriggers, MySqlEvidenceStore, MySqlVerificationSessionStore } from '@blueolive/sentinel-store-mysql';

const pool = mysql.createPool({ uri: process.env.DATABASE_URL });
await migrate(pool);                       // creates sentinel_* tables if missing
await installImmutabilityTriggers(pool);   // optional: block UPDATE/DELETE on evidence in the database
const evidence = new MySqlEvidenceStore(pool);
const sessions = new MySqlVerificationSessionStore(pool);
```

## Behavior

- **Evidence records** are append-only: the code never updates or deletes them.
  - Each row stores a SHA-256 of its JSON, checked on every read (`EvidenceIntegrityError` if the row was altered).
  - Optional triggers enforce append-only in the database itself. They need the TRIGGER privilege.
- **Verification sessions** use optimistic locking. Only a hash of each verification-link token is stored.
- **Processed webhook event ids** are stored for de-duplication.
- **Table prefix** is configurable: `{ tablePrefix: 'myapp_kyc_' }`.

Tested locally on MariaDB 10.4 and MySQL 8.0.40 (including the optional triggers with binary logging enabled).

## License

Apache License 2.0. Copyright 2026 Blue Olive LLC. See `LICENSE` and `NOTICE`. Requires `@blueolive/sentinel-core` and `mysql2` (peer dependencies) and Node.js 20 or later.
