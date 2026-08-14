/* eslint-disable no-console */
import { Command } from 'commander';
import { NELOQ_FUNCTIONS, resolveFunction, type FunctionCategory } from '../lib/neloq-functions.js';
import { printTable, printDetails, output, type OutputFormat } from '../lib/formatters.js';
import chalk from 'chalk';

const CATEGORY_LABELS: Record<FunctionCategory, string> = {
  agents: 'AI Agents',
  sync: 'CRM Sync',
  dispatch: 'Dispatch Layer',
  outcome: 'Outcome Tracking',
  notification: 'Notifications',
  metadata: 'Metadata & Config',
};

const CATEGORY_ORDER: FunctionCategory[] = [
  'agents',
  'sync',
  'dispatch',
  'outcome',
  'notification',
  'metadata',
];

export function registerFunctionsCommand(program: Command): void {
  const fn = program
    .command('functions')
    .alias('fn')
    .description('List and inspect Neloq Inngest functions');

  fn.command('list')
    .description('List all registered Inngest functions')
    .option(
      '--category <cat>',
      'Filter by category (agents, sync, dispatch, outcome, notification, metadata)'
    )
    .option('--triggerable', 'Show only functions that can be triggered via CLI')
    .option('--json', 'Output as JSON')
    .action((opts) => {
      const format: OutputFormat = opts.json ? 'json' : 'table';

      let functions = [...NELOQ_FUNCTIONS];

      if (opts.category) {
        functions = functions.filter((f) => f.category === opts.category);
      }
      if (opts.triggerable) {
        functions = functions.filter((f) => f.triggerEvent);
      }

      if (format === 'json') {
        output(functions, 'json');
        return;
      }

      // Group by category
      for (const cat of CATEGORY_ORDER) {
        const group = functions.filter((f) => f.category === cat);
        if (group.length === 0) continue;

        printTable(
          ['Alias', 'Function ID', 'Trigger', 'Description'],
          group.map((f) => [
            chalk.cyan(f.alias),
            f.functionId,
            f.trigger.length > 35 ? f.trigger.slice(0, 32) + '...' : f.trigger,
            f.description,
          ]),
          { title: CATEGORY_LABELS[cat] }
        );
      }

      console.log(
        chalk.dim(
          `\n  ${functions.length} functions total. Use --triggerable to see only trigger-able ones.\n`
        )
      );
    });

  fn.command('show <alias>')
    .description('Show details for a specific function')
    .option('--json', 'Output as JSON')
    .action((alias, opts) => {
      const fn = resolveFunction(alias);
      if (!fn) {
        console.error(chalk.red(`Unknown function: "${alias}". Run "functions list" to see all.`));
        process.exit(1);
      }

      if (opts.json) {
        output(fn, 'json');
        return;
      }

      console.log();
      printDetails([
        { label: 'Alias', value: chalk.cyan(fn.alias) },
        { label: 'Function ID', value: fn.functionId },
        { label: 'Category', value: CATEGORY_LABELS[fn.category] },
        { label: 'Trigger', value: fn.trigger },
        { label: 'Description', value: fn.description },
        {
          label: 'Triggerable',
          value: fn.triggerEvent
            ? chalk.green(`Yes → ${fn.triggerEvent}`)
            : chalk.dim('No (internal only)'),
        },
        {
          label: 'Required Data',
          value: fn.requiredData?.join(', ') || 'workspaceId only',
        },
      ]);
      console.log();
    });
}
