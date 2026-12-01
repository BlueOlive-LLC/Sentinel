import { InMemoryEvidenceStore, InMemoryVerificationSessionStore } from '@sentinel/core';
import { evidenceStoreContract, sessionStoreContract } from './contracts.js';

evidenceStoreContract('InMemoryEvidenceStore', async () => new InMemoryEvidenceStore());
sessionStoreContract('InMemoryVerificationSessionStore', async () => new InMemoryVerificationSessionStore());
