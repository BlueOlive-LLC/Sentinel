import { InMemoryEvidenceStore, InMemoryVerificationSessionStore } from '@blueolive/sentinel-core';
import { evidenceStoreContract, sessionStoreContract } from './contracts.js';

evidenceStoreContract('InMemoryEvidenceStore', async () => new InMemoryEvidenceStore());
sessionStoreContract('InMemoryVerificationSessionStore', async () => new InMemoryVerificationSessionStore());
