#!/usr/bin/env npx tsx
import { Command } from 'commander';
import { loadConfig } from '../lib/config.js';
import type { Config } from '../lib/config.js';
import { registerFunctionsCommand } from '../commands/functions.js';
import { registerRunsCommand } from '../commands/runs.js';
import { registerEventsCommand } from '../commands/events.js';
import { registerCancelCommand } from '../commands/cancel.js';
import { registerTriggerCommand } from '../commands/trigger.js';
import { registerHealthCommand } from '../commands/health.js';
import { fatal, info } from '../lib/formatters.js';
import chalk from 'chalk';

const program = new Command();

program
  .name('neloq-inngest')
  .description('Neloq CLI for managing Inngest workflows')
  .version('0.1.0')
  .option(
    '--env <environment>',
    'Target environment: staging or production (default: from .env.inngest)'
  );

/**
 * Lazy config loader — reads the --env flag from the root command,
 * loads credentials from .env.inngest, and validates.
 * Only called when a command actually needs API access.
 */
function requireConfig(): Config {
  const envFlag = program.opts().env;
  try {
    const config = loadConfig(envFlag);
    // Show which environment is active (only in table mode)
    const label =
      config.env === 'production' ? chalk.red.bold('production') : chalk.yellow.bold('staging');
    info(`Environment: ${label}`);
    return config;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Invalid environment')) {
      fatal(err.message);
    }
    fatal(
      `Missing Inngest credentials.\n\n` +
        `  Create ${chalk.cyan('.env.inngest')} in the project root with:\n` +
        `    INNGEST_STAGING_SIGNING_KEY=signkey-test-...\n` +
        `    INNGEST_STAGING_EVENT_KEY=...\n` +
        `    INNGEST_PRODUCTION_SIGNING_KEY=signkey-prod-...\n` +
        `    INNGEST_PRODUCTION_EVENT_KEY=...\n\n` +
        `  Then use: ${chalk.cyan('npm run inngest -- --env staging <command>')}`
    );
  }
}

// Commands that don't need credentials
registerFunctionsCommand(program);
registerHealthCommand(program);

// Commands that need credentials (loaded lazily inside each action)
registerRunsCommand(program, requireConfig);
registerEventsCommand(program, requireConfig);
registerCancelCommand(program, requireConfig);
registerTriggerCommand(program, requireConfig);

program.parse(process.argv);
