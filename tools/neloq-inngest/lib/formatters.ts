/* eslint-disable no-console */
import chalk from 'chalk';
import Table from 'cli-table3';

export type OutputFormat = 'table' | 'json';

/**
 * Output data in the requested format.
 * - "json": prints raw JSON to stdout (for Claude / piping)
 * - "table": prints a human-readable table
 */
export function output(data: unknown, format: OutputFormat): void {
  if (format === 'json') {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  // For table format, the caller should use the table helpers below
  // This is a fallback for when table formatting isn't implemented
  if (typeof data === 'string') {
    console.log(data);
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
}

/**
 * Print a key-value detail view (for inspect commands).
 */
export function printDetails(
  entries: Array<{ label: string; value: string | number | null | undefined }>
): void {
  const maxLabelLen = Math.max(...entries.map((e) => e.label.length));
  for (const { label, value } of entries) {
    const paddedLabel = label.padEnd(maxLabelLen);
    console.log(`  ${chalk.dim(paddedLabel)}  ${value ?? chalk.dim('—')}`);
  }
}

/**
 * Create and print a table.
 */
export function printTable(
  headers: string[],
  rows: string[][],
  options?: { title?: string }
): void {
  if (options?.title) {
    console.log(`\n${chalk.bold(options.title)}`);
  }

  const table = new Table({
    head: headers.map((h) => chalk.bold.cyan(h)),
    style: { head: [], border: [] },
    chars: {
      top: '─',
      'top-mid': '┬',
      'top-left': '┌',
      'top-right': '┐',
      bottom: '─',
      'bottom-mid': '┴',
      'bottom-left': '└',
      'bottom-right': '┘',
      left: '│',
      'left-mid': '├',
      mid: '─',
      'mid-mid': '┼',
      right: '│',
      'right-mid': '┤',
      middle: '│',
    },
  });

  for (const row of rows) {
    table.push(row);
  }

  console.log(table.toString());
}

/**
 * Color a run status string.
 */
export function colorStatus(status: string): string {
  switch (status) {
    case 'Completed':
      return chalk.green(status);
    case 'Failed':
      return chalk.red(status);
    case 'Running':
      return chalk.yellow(status);
    case 'Cancelled':
      return chalk.gray(status);
    default:
      return status;
  }
}

/**
 * Format an ISO timestamp to a short local string.
 */
export function shortTime(iso: string | null | undefined): string {
  if (!iso) return chalk.dim('—');
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/**
 * Print a success message.
 */
export function success(msg: string): void {
  console.log(chalk.green(`  ${msg}`));
}

/**
 * Print an error message and exit.
 */
export function fatal(msg: string): never {
  console.error(chalk.red(`Error: ${msg}`));
  process.exit(1);
}

/**
 * Print a warning message.
 */
export function warn(msg: string): void {
  console.warn(chalk.yellow(`Warning: ${msg}`));
}

/**
 * Print a dim info message.
 */
export function info(msg: string): void {
  console.log(chalk.dim(`  ${msg}`));
}
