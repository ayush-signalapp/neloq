/**
 * Iris Agent Inngest Functions Index
 *
 * Export all Iris agent functions for registration.
 *
 * Architecture:
 * - irisInitialSync: Orchestrator that emits events for parallel processing
 * - irisAnalyzeLead: Worker that processes individual leads (fan-out pattern)
 * - irisDailySync: Daily incremental sync for new activities
 *
 * Note: Activity handler has been removed in favor of batch processing.
 * The nightly data sync fetches incremental data, then triggers
 * the iris/daily-analysis event which this module handles.
 */

export { irisInitialSync } from './initial-sync.js';
export { irisInitialSyncFinalize } from './initial-sync-finalize.js';
export { irisInitialSyncPostProcess } from './initial-sync-post-process.js';
export { irisAnalyzeLead } from './analyze-lead.js';
export { irisDailySync } from './daily-sync.js';
