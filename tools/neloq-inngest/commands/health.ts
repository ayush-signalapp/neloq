/* eslint-disable no-console */
import { Command } from 'commander';
import { output, printTable, info, type OutputFormat } from '../lib/formatters.js';
import chalk from 'chalk';

/**
 * Health command — provides function health overview.
 *
 * The Inngest public REST API doesn't expose aggregated health metrics.
 * This command provides guidance on checking health via the dashboard
 * and Sentry integration.
 */
export function registerHealthCommand(program: Command): void {
  program
    .command('health')
    .description('Check function health and error rates')
    .option('--fn <alias>', 'Check health for a specific function')
    .option('--hours <n>', 'Look back N hours (default: 24)', '24')
    .option('--json', 'Output as JSON')
    .action(async (opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';

      if (format === 'json') {
        output(
          {
            note: 'Health metrics require Inngest dashboard or Sentry integration',
            dashboard: 'https://app.inngest.com',
            sentry: 'Inngest errors are auto-captured via Sentry middleware',
            suggestion:
              'Use "neloq-inngest runs list --event <id>" to check individual run outcomes',
          },
          'json'
        );
        return;
      }

      console.log(chalk.bold('\n  Function Health'));
      console.log();
      info('The Inngest public API does not expose aggregated health metrics.');
      info('Here are alternative ways to check function health:');
      console.log();

      printTable(
        ['Method', 'How'],
        [
          [
            chalk.cyan('Inngest Dashboard'),
            `${chalk.underline('https://app.inngest.com')} → Functions tab → Error rates`,
          ],
          [
            chalk.cyan('Sentry'),
            'All Inngest errors auto-captured via middleware (tag: inngest_function)',
          ],
          [chalk.cyan('Per-event tracking'), 'neloq-inngest runs list --event <event-id>'],
          [
            chalk.cyan('Trigger + inspect'),
            'neloq-inngest trigger <fn> --workspace <id>, then track the event',
          ],
        ],
        { title: '  Health Check Options' }
      );

      console.log();
      info('Sentry query: tag:inngest_function is:unresolved (shows all Inngest failures)');
      console.log();
    });
}
