/**
 * Agent Functions Index
 *
 * Export all agent-related Inngest functions for registration.
 */

// Iris Agent (Lead Monitor) functions
// Note: Activity handler removed - using batch processing via nightly sync
// Architecture: 3-phase split — irisInitialSync → irisInitialSyncFinalize → irisInitialSyncPostProcess
export {
  irisInitialSync,
  irisInitialSyncFinalize,
  irisInitialSyncPostProcess,
  irisAnalyzeLead,
  irisDailySync,
} from './iris/index.js';

// Atlas Agent (Deal Guardian) functions
// Architecture: 3-phase split — atlasInitialSync → atlasInitialSyncFinalize → atlasInitialSyncPostProcess
// Triggers: Atlas is triggered by Iris completion events (not directly from orchestrator)
export {
  atlasInitialSync,
  atlasInitialSyncFinalize,
  atlasInitialSyncPostProcess,
  atlasAnalyzeDeal,
  atlasDailySync,
  atlasInitialSyncTrigger,
  atlasDailySyncTrigger,
} from './atlas/index.js';

// Resurrection Agents (Phoenix/Ember)
export { resurrectionOrchestrator } from './resurrection-orchestrator.js';
export { phoenixChunkProcessor } from './phoenix/index.js';
export { emberChunkProcessor } from './ember/index.js';
export { resurrectionRunNotifier } from './resurrection-run-notifier.js';

// Onboarding completion notifier
export { onboardingCompleteNotifier } from './onboarding-complete-notifier.js';

// Post-onboarding agent re-sync notifier
export { agentResyncNotifier } from './agent-resync-notifier.js';
