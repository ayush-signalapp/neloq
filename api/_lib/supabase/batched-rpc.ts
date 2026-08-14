import type { SupabaseClient } from '@supabase/supabase-js';

const BATCH_SIZE = 500;

/**
 * Call a Supabase RPC function in batches to avoid PostgREST max_rows truncation.
 *
 * Splits `ids` into chunks of BATCH_SIZE, calls the RPC for each chunk,
 * and merges results. Partial failures are collected but don't abort the batch.
 */
export async function batchedRpc<T>(
  supabase: SupabaseClient,
  fnName: string,
  params: Record<string, unknown>,
  arrayParam: string,
  ids: string[]
): Promise<{ data: T[]; errors: string[] }> {
  const allRows: T[] = [];
  const errors: string[] = [];

  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = ids.slice(i, i + BATCH_SIZE);
    const { data, error } = await supabase.rpc(fnName, {
      ...params,
      [arrayParam]: batch,
    });

    if (error) {
      errors.push(`${fnName} batch ${i / BATCH_SIZE}: ${error.message}`);
      continue;
    }

    if (data) allRows.push(...(data as T[]));
  }

  return { data: allRows, errors };
}
