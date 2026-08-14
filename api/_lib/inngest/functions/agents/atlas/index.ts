/**
 * Atlas Agent (Deal Guardian) - Inngest Functions Index
 *
 * Exports all Inngest functions for the Atlas agent.
 *
 * Architecture:
 * - atlasInitialSync: Orchestrator that emits events for parallel processing
 * - atlasAnalyzeDeal: Worker that processes individual deals (fan-out pattern)
 * - atlasDailySync: Daily incremental sync for new activities
 * - atlasInitialSyncTrigger: Listens for Iris completion to trigger Atlas initial sync
 * - atlasDailySyncTrigger: Listens for Iris completion to trigger Atlas daily sync
 */

export { atlasInitialSync } from './initial-sync.js';
export { atlasInitialSyncFinalize } from './initial-sync-finalize.js';
export { atlasInitialSyncPostProcess } from './initial-sync-post-process.js';
export { atlasAnalyzeDeal } from './analyze-deal.js';
export { atlasDailySync } from './daily-sync.js';
export { atlasInitialSyncTrigger, atlasDailySyncTrigger } from './trigger-on-iris-complete.js';
