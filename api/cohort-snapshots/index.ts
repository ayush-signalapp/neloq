import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

function getQueryParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * GET /api/cohort-snapshots
 *
 * Fetch cohort snapshot data for the Trigger Run wizard.
 *
 * Query Parameters:
 * - entity_type: 'deal' | 'lead' (required)
 * - y_axis: 'stages' | 'values' | 'employee_count' (required)
 * - x_axis: 'created_date' | 'last_interaction' (required)
 * - group_by: 'months' | 'quarters' | 'years' (required)
 * - date_range: '3' | '4' | '5' | '6' | '7' | '8' | '10' | '12' (required)
 * - pipeline_id?: string (optional, for deals only)
 *
 * Response:
 * {
 *   counts: CohortCount[],
 *   preview_records: PreviewRecordsMap,
 *   segment_metadata: SegmentMetadata,
 *   value_percentiles?: ValuePercentiles,
 *   snapshot_date: string,
 *   generation_status: string
 * }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;

    // Parse query parameters
    const entity_type = getQueryParam(req.query.entity_type);
    const y_axis = getQueryParam(req.query.y_axis);
    const x_axis = getQueryParam(req.query.x_axis);
    const group_by = getQueryParam(req.query.group_by);
    const date_range = getQueryParam(req.query.date_range);
    const pipeline_id = getQueryParam(req.query.pipeline_id);

    // Validate required parameters
    if (!entity_type || !y_axis || !x_axis || !group_by || !date_range) {
      return res.status(400).json({
        error: 'Missing required parameters',
        required: ['entity_type', 'y_axis', 'x_axis', 'group_by', 'date_range'],
      });
    }

    // Validate entity_type
    if (entity_type !== 'deal' && entity_type !== 'lead') {
      return res.status(400).json({ error: 'entity_type must be "deal" or "lead"' });
    }

    // Validate y_axis
    const validYAxis = ['stages', 'values', 'employee_count'];
    if (!validYAxis.includes(y_axis)) {
      return res.status(400).json({ error: `y_axis must be one of: ${validYAxis.join(', ')}` });
    }

    // Validate x_axis
    const validXAxis = ['created_date', 'last_interaction'];
    if (!validXAxis.includes(x_axis)) {
      return res.status(400).json({ error: `x_axis must be one of: ${validXAxis.join(', ')}` });
    }

    // Validate group_by
    const validGroupBy = ['months', 'quarters', 'years'];
    if (!validGroupBy.includes(group_by)) {
      return res.status(400).json({ error: `group_by must be one of: ${validGroupBy.join(', ')}` });
    }

    // Validate date_range
    const validDateRange = ['3', '4', '5', '6', '7', '8', '10', '12'];
    if (!validDateRange.includes(date_range)) {
      return res
        .status(400)
        .json({ error: `date_range must be one of: ${validDateRange.join(', ')}` });
    }

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    // Build query
    let query = supabase
      .from('cohort_snapshots')
      .select(
        'id, counts, preview_records, segment_metadata, value_percentiles, snapshot_date, generation_status'
      )
      .eq('workspace_id', workspaceId)
      .eq('entity_type', entity_type)
      .eq('y_axis', y_axis)
      .eq('x_axis', x_axis)
      .eq('group_by', group_by)
      .eq('date_range', date_range);

    // Handle pipeline_id for deals
    if (entity_type === 'deal') {
      const pipelineValue = pipeline_id || 'all';
      query = query.eq('pipeline_id', pipelineValue);
    } else {
      query = query.is('pipeline_id', null);
    }

    // Only return the latest active (non-superseded) snapshot
    query = query
      .filter('is_superseded', 'eq', 'false')
      .order('snapshot_date', { ascending: false })
      .limit(1);

    const { data, error } = await query.single();

    if (error) {
      // If no snapshot exists, return empty data with pending status
      if (error.code === 'PGRST116') {
        return res.status(200).json({
          id: null,
          counts: [],
          preview_records: {},
          segment_metadata: { segments: [] },
          value_percentiles: null,
          snapshot_date: null,
          generation_status: 'not_generated',
          message: 'No snapshot found. Trigger snapshot generation first.',
        });
      }

      console.error('Error fetching cohort snapshot:', error);
      return res.status(500).json({ error: 'Failed to fetch cohort snapshot' });
    }

    return res.status(200).json({
      id: data.id,
      counts: data.counts,
      preview_records: data.preview_records,
      segment_metadata: data.segment_metadata,
      value_percentiles: data.value_percentiles,
      snapshot_date: data.snapshot_date,
      generation_status: data.generation_status,
    });
  } catch (error) {
    console.error('Unexpected error:', error);
    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
    });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
