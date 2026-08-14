/* eslint-disable no-console */
import { Command } from 'commander';
import { InngestApiClient } from '../lib/api-client.js';
import type { Config } from '../lib/config.js';
import type { EventInfo } from '../lib/api-client.js';
import {
  output,
  printDetails,
  success,
  fatal,
  shortTime,
  colorStatus,
  printTable,
  type OutputFormat,
} from '../lib/formatters.js';
import chalk from 'chalk';

export function registerEventsCommand(program: Command, getConfig: () => Config): void {
  const events = program
    .command('events')
    .description('Send events and inspect event-triggered runs');

  events
    .command('list')
    .description('List recent events')
    .option('-n, --limit <number>', 'Number of events to fetch', '25')
    .option('--internal', 'Include internal inngest/* events')
    .option('--json', 'Output as JSON')
    .action(async (opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';
      const config = getConfig();
      const client = new InngestApiClient(config);

      const limit = parseInt(opts.limit, 10);
      const result = await client.listEvents(Math.min(limit, 100));

      if (!result.ok) {
        fatal(`Failed to fetch events (${result.status}): ${JSON.stringify(result.data)}`);
      }

      let events: EventInfo[] = result.data?.data ?? [];

      // Filter out internal events unless --internal is passed
      if (!opts.internal) {
        events = events.filter((e) => !e.name.startsWith('inngest/'));
      }

      if (format === 'json') {
        output(events, 'json');
        return;
      }

      if (events.length === 0) {
        console.log(chalk.dim('\n  No events found.\n'));
        return;
      }

      printTable(
        ['Event ID', 'Name', 'Received', 'Size'],
        events.map((e) => [
          e.internal_id?.slice(0, 16) + '...' || e.id.slice(0, 16) + '...',
          e.name.length > 45 ? e.name.slice(0, 42) + '...' : e.name,
          shortTime(e.received_at),
          e.event_size != null ? `${e.event_size} B` : '—',
        ]),
        { title: `\n  Recent Events (${events.length})` }
      );
    });

  events
    .command('send <eventName>')
    .description('Send an event to Inngest')
    .requiredOption('-d, --data <json>', 'Event data as JSON string')
    .option('--json', 'Output as JSON')
    .action(async (eventName: string, opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';
      const config = getConfig();
      const client = new InngestApiClient(config);

      let data: Record<string, unknown>;
      try {
        data = JSON.parse(opts.data);
      } catch {
        fatal(`Invalid JSON data: ${opts.data}`);
      }

      const result = await client.sendEvent(eventName, data);

      if (!result.ok) {
        fatal(`Failed to send event (${result.status}): ${JSON.stringify(result.data)}`);
      }

      if (format === 'json') {
        output(result.data, 'json');
        return;
      }

      success(`Event "${eventName}" sent successfully`);
      printDetails([
        { label: 'Event IDs', value: result.data.ids?.join(', ') },
        { label: 'Status', value: String(result.data.status) },
      ]);
      console.log();
    });

  events
    .command('inspect <eventId>')
    .description('Get event details and its triggered runs')
    .option('--json', 'Output as JSON')
    .action(async (eventId: string, opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';
      const config = getConfig();
      const client = new InngestApiClient(config);

      const [eventResult, runsResult] = await Promise.all([
        client.getEvent(eventId),
        client.getEventRuns(eventId),
      ]);

      if (format === 'json') {
        output({ event: eventResult.data, runs: runsResult.data }, 'json');
        return;
      }

      if (!eventResult.ok) {
        fatal(`Failed to fetch event (${eventResult.status})`);
      }

      console.log(chalk.bold('\n  Event Details'));
      // The REST API wraps events in { data: { ... }, metadata: { ... } }
      const raw = eventResult.data as Record<string, unknown>;
      const eventData = (raw.data ?? raw) as Record<string, unknown>;
      const eventPayload = eventData.data as Record<string, unknown> | undefined;

      printDetails([
        { label: 'Event ID', value: eventId },
        { label: 'Name', value: String(eventData.name ?? '—') },
        { label: 'Source', value: String(eventData.source ?? '—') },
        { label: 'Received', value: shortTime(eventData.received_at as string) },
        { label: 'Timestamp', value: shortTime(eventData.ts as string) },
      ]);

      // Show event payload if present
      if (eventPayload && Object.keys(eventPayload).length > 0) {
        console.log(chalk.bold('\n  Event Data'));
        console.log(chalk.dim(JSON.stringify(eventPayload, null, 2)));
      }

      if (runsResult.ok && runsResult.data?.data?.length > 0) {
        const runs = runsResult.data.data;
        printTable(
          ['Run ID', 'Function', 'Status', 'Started', 'Duration'],
          runs.map((r) => {
            // Try to resolve function alias from our registry
            // Note: the function_id from event runs is a UUID, not the slug
            const fnDisplay =
              r.function_id.length > 30 ? r.function_id.slice(0, 12) + '...' : r.function_id;

            // Calculate duration
            let duration = '—';
            if (r.run_started_at && r.ended_at) {
              const ms = new Date(r.ended_at).getTime() - new Date(r.run_started_at).getTime();
              duration = ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
            }

            return [
              r.run_id.slice(0, 18) + '...',
              fnDisplay,
              colorStatus(r.status),
              shortTime(r.run_started_at),
              duration,
            ];
          }),
          { title: '\n  Triggered Runs' }
        );

        // Show output for each run (especially useful for failures)
        for (const r of runs) {
          if (r.output) {
            const statusLabel =
              r.status === 'Failed'
                ? chalk.red.bold(`✗ ${r.status}`)
                : chalk.green.bold(`✓ ${r.status}`);
            console.log(`\n  ${statusLabel} — Run ${r.run_id.slice(0, 18)}...`);
            const outputStr = JSON.stringify(r.output, null, 2);
            for (const line of outputStr.split('\n')) {
              console.log(chalk.dim(`    ${line}`));
            }
          }
        }
      } else {
        console.log(chalk.dim('\n  No runs triggered by this event.\n'));
      }
    });
}
