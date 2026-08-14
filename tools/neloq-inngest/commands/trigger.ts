/* eslint-disable no-console */
import { Command } from 'commander';
import { InngestApiClient } from '../lib/api-client.js';
import type { Config } from '../lib/config.js';
import { resolveFunction, getTriggerableFunctions } from '../lib/neloq-functions.js';
import {
  output,
  printDetails,
  printTable,
  success,
  fatal,
  info,
  type OutputFormat,
} from '../lib/formatters.js';
import chalk from 'chalk';

export function registerTriggerCommand(program: Command, getConfig: () => Config): void {
  program
    .command('trigger [alias]')
    .description('Trigger a Neloq workflow by alias (e.g., iris-daily, nightly-sync)')
    .requiredOption('-w, --workspace <id>', 'Workspace ID to scope the event to')
    .option('--extra <json>', 'Additional event data as JSON (merged with workspaceId)')
    .option('--json', 'Output as JSON')
    .action(async (alias: string | undefined, opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';

      // No alias → show triggerable functions (no credentials needed)
      if (!alias) {
        const triggerable = getTriggerableFunctions();

        if (format === 'json') {
          output(
            triggerable.map((f) => ({
              alias: f.alias,
              event: f.triggerEvent,
              description: f.description,
              requiredData: f.requiredData || ['workspaceId'],
            })),
            'json'
          );
          return;
        }

        printTable(
          ['Alias', 'Event', 'Description'],
          triggerable.map((f) => [chalk.cyan(f.alias), f.triggerEvent!, f.description]),
          { title: 'Triggerable Functions' }
        );
        console.log(chalk.dim('\n  Usage: neloq-inngest trigger <alias> --workspace <id>\n'));
        return;
      }

      // Resolve the function
      const fn = resolveFunction(alias);
      if (!fn) {
        fatal(
          `Unknown function: "${alias}". Run "trigger" (no args) to see all triggerable functions.`
        );
      }
      if (!fn.triggerEvent) {
        fatal(`Function "${fn.alias}" is not directly triggerable (it's an internal worker).`);
      }

      // Build event data
      const eventData: Record<string, unknown> = {
        workspaceId: opts.workspace,
      };

      // Merge extra data if provided
      if (opts.extra) {
        try {
          const extra = JSON.parse(opts.extra);
          Object.assign(eventData, extra);
        } catch {
          fatal(`Invalid JSON in --extra: ${opts.extra}`);
        }
      }

      // Validate required fields
      if (fn.requiredData) {
        for (const field of fn.requiredData) {
          if (!(field in eventData)) {
            fatal(
              `Function "${fn.alias}" requires "${field}" in event data. ` +
                `Pass it via --extra '{"${field}": "value"}'`
            );
          }
        }
      }

      // Send the event (credentials needed here)
      const config = getConfig();
      const client = new InngestApiClient(config);
      const result = await client.sendEvent(fn.triggerEvent, eventData);

      if (!result.ok) {
        fatal(`Failed to trigger "${fn.alias}" (${result.status}): ${JSON.stringify(result.data)}`);
      }

      const eventId = result.data.ids?.[0];

      if (format === 'json') {
        output(
          {
            triggered: fn.alias,
            event: fn.triggerEvent,
            eventId,
            data: eventData,
          },
          'json'
        );
        return;
      }

      success(`Triggered "${fn.alias}" successfully`);
      console.log();
      printDetails([
        { label: 'Function', value: `${chalk.cyan(fn.alias)} → ${fn.triggerEvent}` },
        { label: 'Workspace', value: opts.workspace },
        { label: 'Event ID', value: eventId },
      ]);
      console.log();
      info(`Track runs: neloq-inngest runs list --event ${eventId}`);
      console.log();
    });
}
