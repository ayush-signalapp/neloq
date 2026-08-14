/* eslint-disable no-console */
import { Command } from 'commander';
import { InngestApiClient } from '../lib/api-client.js';
import type { Config } from '../lib/config.js';
import type { FunctionFinishedEvent } from '../lib/api-client.js';
import { resolveFunction, NELOQ_FUNCTIONS } from '../lib/neloq-functions.js';
import {
  output,
  printTable,
  printDetails,
  colorStatus,
  shortTime,
  fatal,
  info,
  type OutputFormat,
} from '../lib/formatters.js';
import chalk from 'chalk';

export function registerRunsCommand(program: Command, getConfig: () => Config): void {
  const runs = program.command('runs').description('List and inspect function runs');

  runs
    .command('list')
    .description('List recent function runs')
    .option('--status <status>', 'Filter by status (Running, Completed, Failed, Cancelled)')
    .option('--fn <alias>', 'Filter by function alias or ID')
    .option('--event <eventId>', 'List runs for a specific event')
    .option('--hours <n>', 'Look back N hours (default: 24)', '24')
    .option('--limit <n>', 'Max results (default: 20)', '20')
    .option('--json', 'Output as JSON')
    .action(async (opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';
      const config = getConfig();
      const client = new InngestApiClient(config);

      // If filtering by event, use that endpoint directly
      if (opts.event) {
        const result = await client.getEventRuns(opts.event);
        if (!result.ok) {
          fatal(`Failed to fetch runs for event ${opts.event} (${result.status})`);
        }

        let runs = result.data?.data ?? [];

        // Apply client-side filters
        if (opts.status) {
          runs = runs.filter((r) => r.status === opts.status);
        }
        if (opts.fn) {
          const resolved = resolveFunction(opts.fn);
          if (resolved) {
            runs = runs.filter((r) => r.function_id.includes(resolved.functionId));
          }
        }

        const limit = parseInt(opts.limit);
        runs = runs.slice(0, limit);

        if (format === 'json') {
          output({ runs, total: runs.length }, 'json');
          return;
        }

        if (runs.length === 0) {
          info('No runs found matching your filters.\n');
          return;
        }

        printRunsTable(runs);
        return;
      }

      // Without an event ID, we can't easily list all runs via the public API.
      if (format === 'json') {
        output(
          {
            error:
              'The Inngest public API requires an event ID to list runs. Use --event <id> or check the Inngest dashboard.',
            hint: 'Send an event with "events send" and use the returned event ID to track runs.',
            dashboard: 'https://app.inngest.com',
          },
          'json'
        );
        return;
      }

      console.log(chalk.bold('\n  Runs Lookup'));
      console.log();
      info('The Inngest public API requires an event ID to list runs.');
      info('To track runs:');
      console.log();
      console.log(chalk.cyan('  1. Send an event and note the event ID:'));
      console.log(
        chalk.dim(
          '     neloq-inngest events send "iris/daily-analysis" -d \'{"workspaceId":"..."}\''
        )
      );
      console.log();
      console.log(chalk.cyan('  2. List runs for that event:'));
      console.log(chalk.dim('     neloq-inngest runs list --event <event-id>'));
      console.log();
      console.log(chalk.cyan('  3. Or use the trigger command (returns event ID automatically):'));
      console.log(chalk.dim('     neloq-inngest trigger iris-daily --workspace <id>'));
      console.log();
      info(`Dashboard: ${chalk.underline('https://app.inngest.com')}`);
      console.log();
    });

  runs
    .command('failed')
    .description('List recent failed function runs (from event buffer)')
    .option('--fn <alias>', 'Filter by function alias or ID')
    .option('--json', 'Output as JSON')
    .action(async (opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';
      const config = getConfig();
      const client = new InngestApiClient(config);

      const result = await client.listFunctionFinishedEvents(100);
      if (!result.ok) {
        fatal(`Failed to fetch function.finished events (${result.status})`);
      }

      let events: FunctionFinishedEvent[] = (result.data?.data ?? []).filter(
        (e) => e.data?._inngest?.status === 'Failed'
      );

      // Filter by function alias/ID
      if (opts.fn) {
        const resolved = resolveFunction(opts.fn);
        if (resolved) {
          events = events.filter((e) => e.data?.function_id?.includes(resolved.functionId));
        } else {
          events = events.filter((e) => e.data?.function_id?.includes(opts.fn));
        }
      }

      if (format === 'json') {
        output(
          events.map((e) => ({
            run_id: e.data.run_id,
            function_id: e.data.function_id,
            status: 'Failed',
            received_at: e.received_at,
            result: e.data.result,
            trigger_event: e.data.event?.name,
          })),
          'json'
        );
        return;
      }

      if (events.length === 0) {
        console.log(
          chalk.dim(
            '\n  No failed runs in the recent event buffer (~last hour).\n' +
              '  For older failures, check the Inngest dashboard: https://app.inngest.com\n'
          )
        );
        return;
      }

      printTable(
        ['Run ID', 'Function', 'Time', 'Error'],
        events.map((e) => {
          const fnSlug = e.data.function_id ?? '—';
          const alias = NELOQ_FUNCTIONS.find((f) => fnSlug.includes(f.functionId))?.alias;
          const fnDisplay = alias ? chalk.cyan(alias) : fnSlug;
          const errorMsg = extractErrorMessage(e.data.result);

          return [
            e.data.run_id?.slice(0, 18) + '...' || '—',
            fnDisplay,
            shortTime(e.received_at),
            errorMsg.length > 60 ? errorMsg.slice(0, 57) + '...' : errorMsg,
          ];
        }),
        { title: `\n  Failed Runs (${events.length})` }
      );

      // Print detailed error for each failure
      if (events.length <= 5) {
        for (const e of events) {
          const fnSlug = e.data.function_id ?? 'unknown';
          const alias = NELOQ_FUNCTIONS.find((f) => fnSlug.includes(f.functionId))?.alias;
          console.log(chalk.red.bold(`\n  ✗ ${alias ?? fnSlug}`));
          console.log(chalk.dim(`    Run: ${e.data.run_id}`));
          console.log(chalk.dim(`    Time: ${shortTime(e.received_at)}`));
          console.log(chalk.dim(`    Trigger: ${e.data.event?.name ?? '—'}`));
          if (e.data.result) {
            console.log(chalk.white('    Output:'));
            const lines = JSON.stringify(e.data.result, null, 2).split('\n');
            for (const line of lines) {
              console.log(chalk.dim(`      ${line}`));
            }
          }
        }
      }
      console.log();
    });

  runs
    .command('inspect <runId>')
    .description('Get detailed information about a specific run')
    .option(
      '--event <eventId>',
      'Event ID (auto-detected from function.finished events if omitted)'
    )
    .option('--json', 'Output as JSON')
    .action(async (runId: string, opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';
      const config = getConfig();
      const client = new InngestApiClient(config);

      // If no event ID provided, try to find it from the run ID
      if (!opts.event) {
        // First try direct run lookup to get the event_id
        const directResult = await client.getRun(runId);
        if (directResult.ok && directResult.data?.data?.event_id) {
          opts.event = directResult.data.data.event_id;
          info(`Auto-resolved event ID: ${opts.event}`);
        } else {
          // Fall back to scanning function.finished events
          const finishedResult = await client.listFunctionFinishedEvents(100);
          if (finishedResult.ok) {
            const match = finishedResult.data?.data?.find(
              (e) => e.data?.run_id === runId || e.data?.run_id?.startsWith(runId)
            );
            if (match) {
              // We have the full data from function.finished — display directly
              const e = match;
              const fnSlug = e.data.function_id ?? 'unknown';
              const alias = NELOQ_FUNCTIONS.find((f) => fnSlug.includes(f.functionId))?.alias;

              if (format === 'json') {
                output(
                  {
                    run_id: e.data.run_id,
                    function_id: fnSlug,
                    alias,
                    status: e.data._inngest.status,
                    received_at: e.received_at,
                    trigger_event: e.data.event?.name,
                    result: e.data.result,
                  },
                  'json'
                );
                return;
              }

              console.log(chalk.bold('\n  Run Details (from function.finished event)'));
              console.log();
              printDetails([
                { label: 'Run ID', value: e.data.run_id },
                { label: 'Function', value: fnSlug },
                { label: 'Alias', value: alias ?? chalk.dim('unknown') },
                { label: 'Status', value: colorStatus(e.data._inngest.status) },
                { label: 'Completed', value: shortTime(e.received_at) },
                { label: 'Trigger', value: e.data.event?.name ?? '—' },
              ]);

              if (e.data.result) {
                console.log(chalk.bold('\n  Output'));
                console.log(chalk.dim(JSON.stringify(e.data.result, null, 2)));
              }
              console.log();
              return;
            }
          }

          fatal(
            'Could not auto-detect event ID for this run.\n' +
              '  The run may have fallen out of the event buffer.\n' +
              `  Use: ${chalk.cyan(`runs inspect ${runId} --event <eventId>`)}`
          );
        }
      }

      const result = await client.getEventRuns(opts.event!);

      if (!result.ok) {
        fatal(`Failed to fetch runs (${result.status})`);
      }

      const run = result.data?.data?.find((r) => r.run_id === runId || r.run_id.startsWith(runId));
      if (!run) {
        fatal(`Run "${runId}" not found in event ${opts.event}`);
      }

      if (format === 'json') {
        output(run, 'json');
        return;
      }

      // Resolve function alias
      const fnAlias = NELOQ_FUNCTIONS.find((f) => run.function_id.includes(f.functionId))?.alias;

      console.log(chalk.bold('\n  Run Details'));
      console.log();
      printDetails([
        { label: 'Run ID', value: run.run_id },
        { label: 'Function', value: run.function_id },
        { label: 'Alias', value: fnAlias ?? chalk.dim('unknown') },
        { label: 'Status', value: colorStatus(run.status) },
        { label: 'Event ID', value: run.event_id },
        { label: 'Started', value: shortTime(run.run_started_at) },
        { label: 'Ended', value: shortTime(run.ended_at) },
        { label: 'Version', value: String(run.function_version) },
      ]);

      if (run.output) {
        console.log(chalk.bold('\n  Output'));
        console.log(chalk.dim(JSON.stringify(run.output, null, 2)));
      }
      console.log();
    });
}

function extractErrorMessage(result: Record<string, unknown> | null): string {
  if (!result) return chalk.dim('no output');

  // Try common error field patterns
  for (const key of ['error', 'message', 'errorMessage', 'msg', 'reason']) {
    if (typeof result[key] === 'string') {
      return chalk.red(result[key] as string);
    }
  }

  // Nested error object
  if (result.error && typeof result.error === 'object') {
    const err = result.error as Record<string, unknown>;
    return chalk.red(String(err.message ?? err.name ?? JSON.stringify(err)));
  }

  // Fallback: stringify
  return chalk.dim(JSON.stringify(result).slice(0, 80));
}

function printRunsTable(
  runs: Array<{
    run_id: string;
    function_id: string;
    status: string;
    run_started_at: string;
    ended_at: string | null;
  }>
): void {
  printTable(
    ['Run ID', 'Function', 'Status', 'Started', 'Ended'],
    runs.map((r) => {
      // Try to find a friendly alias
      const alias = NELOQ_FUNCTIONS.find((f) => r.function_id.includes(f.functionId))?.alias;
      const fnDisplay = alias ? chalk.cyan(alias) : r.function_id;

      return [
        r.run_id.slice(0, 18) + '...',
        fnDisplay,
        colorStatus(r.status),
        shortTime(r.run_started_at),
        shortTime(r.ended_at),
      ];
    }),
    { title: '\n  Function Runs' }
  );
  console.log();
}
