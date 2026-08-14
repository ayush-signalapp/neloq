/* eslint-disable no-console */
import { Command } from 'commander';
import { InngestApiClient } from '../lib/api-client.js';
import type { Config } from '../lib/config.js';
import { resolveFunction } from '../lib/neloq-functions.js';
import {
  output,
  printDetails,
  success,
  fatal,
  warn,
  type OutputFormat,
} from '../lib/formatters.js';
import chalk from 'chalk';

export function registerCancelCommand(program: Command, getConfig: () => Config): void {
  program
    .command('cancel')
    .description('Cancel function runs (single or bulk)')
    .option('--fn <alias>', 'Function alias or ID to cancel (required for bulk)')
    .option('--hours <n>', 'Cancel runs from last N hours (default: 24)', '24')
    .option('--after <iso>', 'Cancel runs started after this ISO timestamp')
    .option('--before <iso>', 'Cancel runs started before this ISO timestamp')
    .option(
      '--if <expr>',
      'CEL expression to conditionally cancel (e.g., event.data.workspaceId == "abc")'
    )
    .option('--dry-run', 'Preview what would be cancelled without actually cancelling')
    .option('--yes', 'Skip confirmation prompt')
    .option('--json', 'Output as JSON')
    .action(async (opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';

      if (!opts.fn) {
        fatal('--fn <alias> is required. Specify which function to cancel runs for.');
      }

      const resolved = resolveFunction(opts.fn);
      if (!resolved) {
        fatal(`Unknown function: "${opts.fn}". Run "functions list" to see all.`);
      }

      const config = getConfig();

      // Build time range
      const now = new Date();
      const hours = parseInt(opts.hours);
      const startedAfter =
        opts.after || new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
      const startedBefore = opts.before || now.toISOString();

      const cancellationParams = {
        app_id: config.appId,
        function_id: `${config.appId}-${resolved.functionId}`,
        started_after: startedAfter,
        started_before: startedBefore,
        ...(opts.if ? { if: opts.if } : {}),
      };

      if (opts.dryRun) {
        if (format === 'json') {
          output({ dryRun: true, params: cancellationParams }, 'json');
          return;
        }

        console.log(chalk.bold('\n  Dry Run — Would cancel:'));
        console.log();
        printDetails([
          { label: 'Function', value: `${chalk.cyan(resolved.alias)} (${resolved.functionId})` },
          { label: 'Time Range', value: `${startedAfter} → ${startedBefore}` },
          { label: 'Condition', value: opts.if || 'none' },
        ]);
        console.log();
        warn('No runs were actually cancelled (--dry-run).\n');
        return;
      }

      if (!opts.yes) {
        console.log(chalk.bold('\n  About to cancel runs:'));
        console.log();
        printDetails([
          { label: 'Function', value: `${chalk.cyan(resolved.alias)} (${resolved.functionId})` },
          { label: 'Time Range', value: `${startedAfter} → ${startedBefore}` },
          { label: 'Condition', value: opts.if || 'all runs in range' },
        ]);
        console.log();
        warn('Use --yes to skip this confirmation, or --dry-run to preview.');
        console.log();
        return;
      }

      const client = new InngestApiClient(config);
      const result = await client.bulkCancel(cancellationParams);

      if (!result.ok) {
        fatal(`Cancellation failed (${result.status}): ${JSON.stringify(result.data)}`);
      }

      if (format === 'json') {
        output(result.data, 'json');
        return;
      }

      success('Bulk cancellation submitted');
      printDetails([
        { label: 'Cancellation ID', value: result.data.id },
        { label: 'Function', value: result.data.function_id },
        {
          label: 'Time Range',
          value: `${result.data.started_after} → ${result.data.started_before}`,
        },
      ]);
      console.log();
    });
}
