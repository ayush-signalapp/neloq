export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      access_requests: {
        Row: {
          created_at: string | null
          current_crm: string | null
          email: string
          id: string
          name: string
          open_to_call: boolean | null
          status: string | null
        }
        Insert: {
          created_at?: string | null
          current_crm?: string | null
          email: string
          id?: string
          name: string
          open_to_call?: boolean | null
          status?: string | null
        }
        Update: {
          created_at?: string | null
          current_crm?: string | null
          email?: string
          id?: string
          name?: string
          open_to_call?: boolean | null
          status?: string | null
        }
        Relationships: []
      }
      active_agent_rules: {
        Row: {
          activity_count: number | null
          activity_operator: string | null
          activity_scope: string | null
          activity_type_filters: string[] | null
          activity_window_basis: string | null
          activity_window_unit: string | null
          activity_window_value: number | null
          agent_id: string | null
          check_future_task: boolean | null
          created_at: string | null
          id: string
          overdue_task_unit: string | null
          overdue_task_value: number | null
          pipeline_id: string | null
          rule_type: string
          target_status_or_stage: string
          time_in_stage_unit: string | null
          time_in_stage_value: number | null
          updated_at: string | null
          workspace_id: string | null
        }
        Insert: {
          activity_count?: number | null
          activity_operator?: string | null
          activity_scope?: string | null
          activity_type_filters?: string[] | null
          activity_window_basis?: string | null
          activity_window_unit?: string | null
          activity_window_value?: number | null
          agent_id?: string | null
          check_future_task?: boolean | null
          created_at?: string | null
          id?: string
          overdue_task_unit?: string | null
          overdue_task_value?: number | null
          pipeline_id?: string | null
          rule_type: string
          target_status_or_stage: string
          time_in_stage_unit?: string | null
          time_in_stage_value?: number | null
          updated_at?: string | null
          workspace_id?: string | null
        }
        Update: {
          activity_count?: number | null
          activity_operator?: string | null
          activity_scope?: string | null
          activity_type_filters?: string[] | null
          activity_window_basis?: string | null
          activity_window_unit?: string | null
          activity_window_value?: number | null
          agent_id?: string | null
          check_future_task?: boolean | null
          created_at?: string | null
          id?: string
          overdue_task_unit?: string | null
          overdue_task_value?: number | null
          pipeline_id?: string | null
          rule_type?: string
          target_status_or_stage?: string
          time_in_stage_unit?: string | null
          time_in_stage_value?: number | null
          updated_at?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "active_agent_rules_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_configurations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "active_agent_rules_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspace_settings"
            referencedColumns: ["workspace_id"]
          },
        ]
      }
      activities: {
        Row: {
          activity_category: string
          activity_direction: string | null
          activity_notes: string | null
          activity_schema_key: string | null
          activity_timestamp: string
          activity_type_id: string | null
          analyzed_at: string | null
          deal_id: string | null
          id: string
          integration_name: string | null
          lead_id: string | null
          metadata: Json | null
          semantic_tags: Json | null
          workspace_id: string
        }
        Insert: {
          activity_category: string
          activity_direction?: string | null
          activity_notes?: string | null
          activity_schema_key?: string | null
          activity_timestamp: string
          activity_type_id?: string | null
          analyzed_at?: string | null
          deal_id?: string | null
          id?: string
          integration_name?: string | null
          lead_id?: string | null
          metadata?: Json | null
          semantic_tags?: Json | null
          workspace_id: string
        }
        Update: {
          activity_category?: string
          activity_direction?: string | null
          activity_notes?: string | null
          activity_schema_key?: string | null
          activity_timestamp?: string
          activity_type_id?: string | null
          analyzed_at?: string | null
          deal_id?: string | null
          id?: string
          integration_name?: string | null
          lead_id?: string | null
          metadata?: Json | null
          semantic_tags?: Json | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activities_activity_type_id_fkey"
            columns: ["activity_type_id"]
            isOneToOne: false
            referencedRelation: "activity_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_activity_type"
            columns: ["activity_type_id"]
            isOneToOne: false
            referencedRelation: "activity_types"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_types: {
        Row: {
          activity_category: string | null
          activity_schema_key: string
          created_at: string | null
          data_type: string | null
          id: string
          integration_name: string | null
          is_filterable: boolean
          is_human: boolean | null
          label: string
          options: Json | null
          workspace_id: string
        }
        Insert: {
          activity_category?: string | null
          activity_schema_key: string
          created_at?: string | null
          data_type?: string | null
          id?: string
          integration_name?: string | null
          is_filterable?: boolean
          is_human?: boolean | null
          label: string
          options?: Json | null
          workspace_id: string
        }
        Update: {
          activity_category?: string | null
          activity_schema_key?: string
          created_at?: string | null
          data_type?: string | null
          id?: string
          integration_name?: string | null
          is_filterable?: boolean
          is_human?: boolean | null
          label?: string
          options?: Json | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_types_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_configurations: {
        Row: {
          agent_type: string
          configuration: Json | null
          created_at: string | null
          id: string
          insight_fingerprint: string | null
          last_insight_computed_at: string | null
          pipeline_id: string | null
          signals_to_watch: Json | null
          stage_id: string | null
          top_insight_priority: string | null
          top_insight_text: string | null
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          agent_type: string
          configuration?: Json | null
          created_at?: string | null
          id?: string
          insight_fingerprint?: string | null
          last_insight_computed_at?: string | null
          pipeline_id?: string | null
          signals_to_watch?: Json | null
          stage_id?: string | null
          top_insight_priority?: string | null
          top_insight_text?: string | null
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          agent_type?: string
          configuration?: Json | null
          created_at?: string | null
          id?: string
          insight_fingerprint?: string | null
          last_insight_computed_at?: string | null
          pipeline_id?: string | null
          signals_to_watch?: Json | null
          stage_id?: string | null
          top_insight_priority?: string | null
          top_insight_text?: string | null
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_configurations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_run_entities: {
        Row: {
          agent_run_id: string
          entity_id: string
          entity_type: string
          error: string | null
          id: string
          processed_at: string | null
          started_at: string
          status: string
          updated_at: string
        }
        Insert: {
          agent_run_id: string
          entity_id: string
          entity_type: string
          error?: string | null
          id?: string
          processed_at?: string | null
          started_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          agent_run_id?: string
          entity_id?: string
          entity_type?: string
          error?: string | null
          id?: string
          processed_at?: string | null
          started_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_run_entities_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_runs: {
        Row: {
          agent_configuration_id: string
          cohort_name: string | null
          completed_at: string | null
          completed_notification_email_sent_at: string | null
          created_at: string | null
          duration_ms: number | null
          error_details: Json | null
          error_message: string | null
          failed_notification_email_sent_at: string | null
          failed_notification_team_alert_sent_at: string | null
          findings_created: number | null
          id: string
          inngest_run_id: string | null
          llm_cost_usd: number | null
          llm_token_usage: Json | null
          pipeline_id: string | null
          records_processed: number | null
          records_total: number | null
          resurrection_cohort_id: string | null
          run_type: string
          started_at: string | null
          status: string | null
          triggered_by_user_id: string | null
          workspace_id: string
        }
        Insert: {
          agent_configuration_id: string
          cohort_name?: string | null
          completed_at?: string | null
          completed_notification_email_sent_at?: string | null
          created_at?: string | null
          duration_ms?: number | null
          error_details?: Json | null
          error_message?: string | null
          failed_notification_email_sent_at?: string | null
          failed_notification_team_alert_sent_at?: string | null
          findings_created?: number | null
          id?: string
          inngest_run_id?: string | null
          llm_cost_usd?: number | null
          llm_token_usage?: Json | null
          pipeline_id?: string | null
          records_processed?: number | null
          records_total?: number | null
          resurrection_cohort_id?: string | null
          run_type: string
          started_at?: string | null
          status?: string | null
          triggered_by_user_id?: string | null
          workspace_id: string
        }
        Update: {
          agent_configuration_id?: string
          cohort_name?: string | null
          completed_at?: string | null
          completed_notification_email_sent_at?: string | null
          created_at?: string | null
          duration_ms?: number | null
          error_details?: Json | null
          error_message?: string | null
          failed_notification_email_sent_at?: string | null
          failed_notification_team_alert_sent_at?: string | null
          findings_created?: number | null
          id?: string
          inngest_run_id?: string | null
          llm_cost_usd?: number | null
          llm_token_usage?: Json | null
          pipeline_id?: string | null
          records_processed?: number | null
          records_total?: number | null
          resurrection_cohort_id?: string | null
          run_type?: string
          started_at?: string | null
          status?: string | null
          triggered_by_user_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_runs_agent_configuration_id_fkey"
            columns: ["agent_configuration_id"]
            isOneToOne: false
            referencedRelation: "agent_configurations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_resurrection_cohort_id_fkey"
            columns: ["resurrection_cohort_id"]
            isOneToOne: false
            referencedRelation: "resurrection_cohorts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_triggered_by_user_id_fkey"
            columns: ["triggered_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      cohort_recommendations: {
        Row: {
          agent_type: string
          created_at: string
          current_index: number
          id: string
          recommendation_queue: Json
          snapshot_date: string
          suggested_rule_sets: Json
          updated_at: string
          workspace_id: string
        }
        Insert: {
          agent_type: string
          created_at?: string
          current_index?: number
          id?: string
          recommendation_queue?: Json
          snapshot_date?: string
          suggested_rule_sets?: Json
          updated_at?: string
          workspace_id: string
        }
        Update: {
          agent_type?: string
          created_at?: string
          current_index?: number
          id?: string
          recommendation_queue?: Json
          snapshot_date?: string
          suggested_rule_sets?: Json
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cohort_recommendations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      cohort_snapshot_cells_temp: {
        Row: {
          created_at: string
          entity_type: string
          fetched_at: string
          granularity: string
          id: string
          job_id: string
          metadata: Json | null
          month: number | null
          period_key: string
          pipeline_id: string | null
          preview_records: Json
          quarter: number | null
          segment_id: string
          segment_label: string
          total: number
          total_value: number
          total_value_mode: string
          workspace_id: string
          x_axis: string
          y_axis: string
          year: number
        }
        Insert: {
          created_at?: string
          entity_type: string
          fetched_at: string
          granularity: string
          id?: string
          job_id: string
          metadata?: Json | null
          month?: number | null
          period_key: string
          pipeline_id?: string | null
          preview_records?: Json
          quarter?: number | null
          segment_id: string
          segment_label: string
          total: number
          total_value?: number
          total_value_mode: string
          workspace_id: string
          x_axis: string
          y_axis: string
          year: number
        }
        Update: {
          created_at?: string
          entity_type?: string
          fetched_at?: string
          granularity?: string
          id?: string
          job_id?: string
          metadata?: Json | null
          month?: number | null
          period_key?: string
          pipeline_id?: string | null
          preview_records?: Json
          quarter?: number | null
          segment_id?: string
          segment_label?: string
          total?: number
          total_value?: number
          total_value_mode?: string
          workspace_id?: string
          x_axis?: string
          y_axis?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "cohort_snapshot_cells_temp_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "cohort_snapshot_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cohort_snapshot_cells_temp_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      cohort_snapshot_jobs: {
        Row: {
          completed_at: string | null
          completed_keys: Json
          completed_permutations: number
          created_at: string
          id: string
          last_error: string | null
          retry_count: number
          started_at: string | null
          status: string
          total_permutations: number
          trigger: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          completed_at?: string | null
          completed_keys?: Json
          completed_permutations?: number
          created_at?: string
          id?: string
          last_error?: string | null
          retry_count?: number
          started_at?: string | null
          status?: string
          total_permutations?: number
          trigger: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          completed_at?: string | null
          completed_keys?: Json
          completed_permutations?: number
          created_at?: string
          id?: string
          last_error?: string | null
          retry_count?: number
          started_at?: string | null
          status?: string
          total_permutations?: number
          trigger?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cohort_snapshot_jobs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      cohort_snapshots: {
        Row: {
          counts: Json
          created_at: string
          date_range: string
          entity_type: string
          generation_error: string | null
          generation_status: string
          group_by: string
          id: string
          is_superseded: boolean
          pipeline_id: string | null
          preview_records: Json
          segment_metadata: Json
          snapshot_date: string
          updated_at: string
          value_percentiles: Json | null
          workspace_id: string
          x_axis: string
          y_axis: string
        }
        Insert: {
          counts?: Json
          created_at?: string
          date_range: string
          entity_type: string
          generation_error?: string | null
          generation_status?: string
          group_by: string
          id?: string
          is_superseded?: boolean
          pipeline_id?: string | null
          preview_records?: Json
          segment_metadata?: Json
          snapshot_date?: string
          updated_at?: string
          value_percentiles?: Json | null
          workspace_id: string
          x_axis: string
          y_axis: string
        }
        Update: {
          counts?: Json
          created_at?: string
          date_range?: string
          entity_type?: string
          generation_error?: string | null
          generation_status?: string
          group_by?: string
          id?: string
          is_superseded?: boolean
          pipeline_id?: string | null
          preview_records?: Json
          segment_metadata?: Json
          snapshot_date?: string
          updated_at?: string
          value_percentiles?: Json | null
          workspace_id?: string
          x_axis?: string
          y_axis?: string
        }
        Relationships: [
          {
            foreignKeyName: "cohort_snapshots_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_attributes: {
        Row: {
          attribute_description: string | null
          attribute_label: string
          attribute_schema_key: string
          created_at: string | null
          data_type: string
          id: string
          integration_name: string
          is_custom: boolean | null
          is_filterable: boolean | null
          is_findings_visible: boolean | null
          is_llm_context: boolean | null
          is_onboarding_visible: boolean
          onboarding_operators: Json | null
          options: Json | null
          referenced_object_type: string | null
          resource_type: string
          supported_operators: Json | null
          workspace_id: string
        }
        Insert: {
          attribute_description?: string | null
          attribute_label: string
          attribute_schema_key: string
          created_at?: string | null
          data_type: string
          id?: string
          integration_name?: string
          is_custom?: boolean | null
          is_filterable?: boolean | null
          is_findings_visible?: boolean | null
          is_llm_context?: boolean | null
          is_onboarding_visible?: boolean
          onboarding_operators?: Json | null
          options?: Json | null
          referenced_object_type?: string | null
          resource_type: string
          supported_operators?: Json | null
          workspace_id: string
        }
        Update: {
          attribute_description?: string | null
          attribute_label?: string
          attribute_schema_key?: string
          created_at?: string | null
          data_type?: string
          id?: string
          integration_name?: string
          is_custom?: boolean | null
          is_filterable?: boolean | null
          is_findings_visible?: boolean | null
          is_llm_context?: boolean | null
          is_onboarding_visible?: boolean
          onboarding_operators?: Json | null
          options?: Json | null
          referenced_object_type?: string | null
          resource_type?: string
          supported_operators?: Json | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_attributes_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_sync_state: {
        Row: {
          created_at: string | null
          entity_type: string
          id: string
          last_synced_at: string | null
          pipeline_id: string | null
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          entity_type: string
          id?: string
          last_synced_at?: string | null
          pipeline_id?: string | null
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          entity_type?: string
          id?: string
          last_synced_at?: string | null
          pipeline_id?: string | null
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_sync_state_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      deals: {
        Row: {
          amount: number | null
          amount_changed_at: string | null
          associated_contact_ids: Json | null
          close_date: string | null
          close_date_changed_at: string | null
          close_date_push_count: number | null
          created_at: string | null
          crm_id: string
          crm_record_url: string | null
          custom_properties: Json | null
          deal_name: string | null
          id: string
          is_active_sync: boolean | null
          last_activity_at: string | null
          last_human_activity_at: string | null
          last_modified_at: string | null
          next_task_at: string | null
          owner_id: string | null
          pipeline: string | null
          pipeline_changed_at: string | null
          stage: string | null
          stage_changed_at: string | null
          workspace_id: string
        }
        Insert: {
          amount?: number | null
          amount_changed_at?: string | null
          associated_contact_ids?: Json | null
          close_date?: string | null
          close_date_changed_at?: string | null
          close_date_push_count?: number | null
          created_at?: string | null
          crm_id: string
          crm_record_url?: string | null
          custom_properties?: Json | null
          deal_name?: string | null
          id?: string
          is_active_sync?: boolean | null
          last_activity_at?: string | null
          last_human_activity_at?: string | null
          last_modified_at?: string | null
          next_task_at?: string | null
          owner_id?: string | null
          pipeline?: string | null
          pipeline_changed_at?: string | null
          stage?: string | null
          stage_changed_at?: string | null
          workspace_id: string
        }
        Update: {
          amount?: number | null
          amount_changed_at?: string | null
          associated_contact_ids?: Json | null
          close_date?: string | null
          close_date_changed_at?: string | null
          close_date_push_count?: number | null
          created_at?: string | null
          crm_id?: string
          crm_record_url?: string | null
          custom_properties?: Json | null
          deal_name?: string | null
          id?: string
          is_active_sync?: boolean | null
          last_activity_at?: string | null
          last_human_activity_at?: string | null
          last_modified_at?: string | null
          next_task_at?: string | null
          owner_id?: string | null
          pipeline?: string | null
          pipeline_changed_at?: string | null
          stage?: string | null
          stage_changed_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "deals_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      decision_traces: {
        Row: {
          activities_analyzed_ids: string[] | null
          agent_run_id: string
          chain_of_thought: string | null
          confidence_calculation: Json | null
          created_at: string | null
          decision: string
          entity_id: string
          entity_snapshot: Json | null
          entity_type: string
          feedback_at: string | null
          finding_category: string | null
          finding_explanation: string | null
          finding_id: string | null
          id: string
          input_snapshot: Json
          llm_confidence_score: number | null
          narrative_summary: string | null
          rule_based_risk_type: string | null
          rule_explanation: string | null
          rules_evaluated: Json | null
          semantic_tags: Json | null
          sentiment_label: string | null
          trace_type: string | null
          triggered_rules: Json | null
          user_edits: Json | null
          user_feedback: number | null
          workspace_id: string
        }
        Insert: {
          activities_analyzed_ids?: string[] | null
          agent_run_id: string
          chain_of_thought?: string | null
          confidence_calculation?: Json | null
          created_at?: string | null
          decision: string
          entity_id: string
          entity_snapshot?: Json | null
          entity_type: string
          feedback_at?: string | null
          finding_category?: string | null
          finding_explanation?: string | null
          finding_id?: string | null
          id?: string
          input_snapshot: Json
          llm_confidence_score?: number | null
          narrative_summary?: string | null
          rule_based_risk_type?: string | null
          rule_explanation?: string | null
          rules_evaluated?: Json | null
          semantic_tags?: Json | null
          sentiment_label?: string | null
          trace_type?: string | null
          triggered_rules?: Json | null
          user_edits?: Json | null
          user_feedback?: number | null
          workspace_id: string
        }
        Update: {
          activities_analyzed_ids?: string[] | null
          agent_run_id?: string
          chain_of_thought?: string | null
          confidence_calculation?: Json | null
          created_at?: string | null
          decision?: string
          entity_id?: string
          entity_snapshot?: Json | null
          entity_type?: string
          feedback_at?: string | null
          finding_category?: string | null
          finding_explanation?: string | null
          finding_id?: string | null
          id?: string
          input_snapshot?: Json
          llm_confidence_score?: number | null
          narrative_summary?: string | null
          rule_based_risk_type?: string | null
          rule_explanation?: string | null
          rules_evaluated?: Json | null
          semantic_tags?: Json | null
          sentiment_label?: string | null
          trace_type?: string | null
          triggered_rules?: Json | null
          user_edits?: Json | null
          user_feedback?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "decision_traces_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_traces_finding_id_fkey"
            columns: ["finding_id"]
            isOneToOne: false
            referencedRelation: "findings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_traces_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_log: {
        Row: {
          context_snapshot: Json | null
          created_at: string | null
          decision_trace_id: string | null
          feedback_data: Json | null
          feedback_type: string
          finding_id: string | null
          id: string
          processed: boolean | null
          processed_at: string | null
          user_id: string | null
          workspace_id: string
        }
        Insert: {
          context_snapshot?: Json | null
          created_at?: string | null
          decision_trace_id?: string | null
          feedback_data?: Json | null
          feedback_type: string
          finding_id?: string | null
          id?: string
          processed?: boolean | null
          processed_at?: string | null
          user_id?: string | null
          workspace_id: string
        }
        Update: {
          context_snapshot?: Json | null
          created_at?: string | null
          decision_trace_id?: string | null
          feedback_data?: Json | null
          feedback_type?: string
          finding_id?: string | null
          id?: string
          processed?: boolean | null
          processed_at?: string | null
          user_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_log_decision_trace_id_fkey"
            columns: ["decision_trace_id"]
            isOneToOne: false
            referencedRelation: "decision_traces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_log_finding_id_fkey"
            columns: ["finding_id"]
            isOneToOne: false
            referencedRelation: "findings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_log_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      findings: {
        Row: {
          agent_configuration_id: string
          agent_run_id: string | null
          ai_summary: string | null
          confidence_score: number | null
          confidence_tier: string | null
          created_at: string | null
          current_signal: string | null
          current_signal_category: string | null
          deal_id: string | null
          entity_snapshot_at_flag: Json | null
          entity_type: string
          finding_type: string | null
          first_flagged_at: string | null
          flagged_month_start: string | null
          id: string
          last_flagged_at: string | null
          lead_id: string | null
          outcome: string | null
          outcome_detected_at: string | null
          owner_notified_at: string | null
          priority_tags: string[] | null
          resurrection_cohort_id: string | null
          rule_based_risk_type: string | null
          semantic_tags: Json | null
          sentiment_label: string | null
          status: string | null
          supporting_data: Json | null
          trace_count: number | null
          trace_ids: string[] | null
          updated_at: string | null
          value_at_stake: number | null
          workspace_id: string
        }
        Insert: {
          agent_configuration_id: string
          agent_run_id?: string | null
          ai_summary?: string | null
          confidence_score?: number | null
          confidence_tier?: string | null
          created_at?: string | null
          current_signal?: string | null
          current_signal_category?: string | null
          deal_id?: string | null
          entity_snapshot_at_flag?: Json | null
          entity_type: string
          finding_type?: string | null
          first_flagged_at?: string | null
          flagged_month_start?: string | null
          id?: string
          last_flagged_at?: string | null
          lead_id?: string | null
          outcome?: string | null
          outcome_detected_at?: string | null
          owner_notified_at?: string | null
          priority_tags?: string[] | null
          resurrection_cohort_id?: string | null
          rule_based_risk_type?: string | null
          semantic_tags?: Json | null
          sentiment_label?: string | null
          status?: string | null
          supporting_data?: Json | null
          trace_count?: number | null
          trace_ids?: string[] | null
          updated_at?: string | null
          value_at_stake?: number | null
          workspace_id: string
        }
        Update: {
          agent_configuration_id?: string
          agent_run_id?: string | null
          ai_summary?: string | null
          confidence_score?: number | null
          confidence_tier?: string | null
          created_at?: string | null
          current_signal?: string | null
          current_signal_category?: string | null
          deal_id?: string | null
          entity_snapshot_at_flag?: Json | null
          entity_type?: string
          finding_type?: string | null
          first_flagged_at?: string | null
          flagged_month_start?: string | null
          id?: string
          last_flagged_at?: string | null
          lead_id?: string | null
          outcome?: string | null
          outcome_detected_at?: string | null
          owner_notified_at?: string | null
          priority_tags?: string[] | null
          resurrection_cohort_id?: string | null
          rule_based_risk_type?: string | null
          semantic_tags?: Json | null
          sentiment_label?: string | null
          status?: string | null
          supporting_data?: Json | null
          trace_count?: number | null
          trace_ids?: string[] | null
          updated_at?: string | null
          value_at_stake?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "findings_agent_configuration_id_fkey"
            columns: ["agent_configuration_id"]
            isOneToOne: false
            referencedRelation: "agent_configurations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "findings_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "findings_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "findings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_findings_agent_run"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations: {
        Row: {
          access_token: string
          category: string | null
          expires_at: string | null
          id: string
          is_active: boolean
          provider: string
          refresh_token: string
          remote_id: string | null
          token_version: number
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          access_token: string
          category?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          provider: string
          refresh_token: string
          remote_id?: string | null
          token_version?: number
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          access_token?: string
          category?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          provider?: string
          refresh_token?: string
          remote_id?: string | null
          token_version?: number
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integrations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          assigned_at: string | null
          company_name: string | null
          created_at: string | null
          crm_id: string
          crm_record_url: string | null
          custom_properties: Json | null
          email: string | null
          employee_count: string | null
          first_name: string | null
          full_name: string | null
          id: string
          is_active_lead: boolean | null
          is_deal_associated: boolean | null
          last_activity_at: string | null
          last_human_activity_at: string | null
          last_marketing_activity_at: string | null
          last_modified_at: string | null
          last_name: string | null
          lifecyclestage: string | null
          next_task_at: string | null
          owner_id: string | null
          phone: string | null
          source: string | null
          stage_changed_at: string | null
          status: string | null
          workspace_id: string
        }
        Insert: {
          assigned_at?: string | null
          company_name?: string | null
          created_at?: string | null
          crm_id: string
          crm_record_url?: string | null
          custom_properties?: Json | null
          email?: string | null
          employee_count?: string | null
          first_name?: string | null
          full_name?: string | null
          id?: string
          is_active_lead?: boolean | null
          is_deal_associated?: boolean | null
          last_activity_at?: string | null
          last_human_activity_at?: string | null
          last_marketing_activity_at?: string | null
          last_modified_at?: string | null
          last_name?: string | null
          lifecyclestage?: string | null
          next_task_at?: string | null
          owner_id?: string | null
          phone?: string | null
          source?: string | null
          stage_changed_at?: string | null
          status?: string | null
          workspace_id: string
        }
        Update: {
          assigned_at?: string | null
          company_name?: string | null
          created_at?: string | null
          crm_id?: string
          crm_record_url?: string | null
          custom_properties?: Json | null
          email?: string | null
          employee_count?: string | null
          first_name?: string | null
          full_name?: string | null
          id?: string
          is_active_lead?: boolean | null
          is_deal_associated?: boolean | null
          last_activity_at?: string | null
          last_human_activity_at?: string | null
          last_marketing_activity_at?: string | null
          last_modified_at?: string | null
          last_name?: string | null
          lifecyclestage?: string | null
          next_task_at?: string | null
          owner_id?: string | null
          phone?: string | null
          source?: string | null
          stage_changed_at?: string | null
          status?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      monthly_outcome_snapshots: {
        Row: {
          agent_type: string
          created_at: string | null
          dismissed: number | null
          engaged: number | null
          flagged: number | null
          id: string
          is_current_month: boolean | null
          last_computed_at: string | null
          monitored: number | null
          month_start: string
          month_year: string
          no_activity: number | null
          notified: number | null
          pipeline_id: string | null
          pipeline_name: string | null
          progressed: number | null
          still_flagged: number | null
          total_value_flagged: number | null
          total_value_won: number | null
          updated_at: string | null
          won: number | null
          workspace_id: string
        }
        Insert: {
          agent_type: string
          created_at?: string | null
          dismissed?: number | null
          engaged?: number | null
          flagged?: number | null
          id?: string
          is_current_month?: boolean | null
          last_computed_at?: string | null
          monitored?: number | null
          month_start: string
          month_year: string
          no_activity?: number | null
          notified?: number | null
          pipeline_id?: string | null
          pipeline_name?: string | null
          progressed?: number | null
          still_flagged?: number | null
          total_value_flagged?: number | null
          total_value_won?: number | null
          updated_at?: string | null
          won?: number | null
          workspace_id: string
        }
        Update: {
          agent_type?: string
          created_at?: string | null
          dismissed?: number | null
          engaged?: number | null
          flagged?: number | null
          id?: string
          is_current_month?: boolean | null
          last_computed_at?: string | null
          monitored?: number | null
          month_start?: string
          month_year?: string
          no_activity?: number | null
          notified?: number | null
          pipeline_id?: string | null
          pipeline_name?: string | null
          progressed?: number | null
          still_flagged?: number | null
          total_value_flagged?: number | null
          total_value_won?: number | null
          updated_at?: string | null
          won?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "monthly_outcome_snapshots_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      resurrection_cohorts: {
        Row: {
          agent_run_id: string | null
          agent_type: string
          cohort_name: string
          cohort_selections: Json | null
          cohort_snapshot_ids: string[] | null
          created_at: string | null
          filter_criteria: Json
          id: string
          initial_count: number | null
          initial_total_value: number | null
          period: string
          rule_set_ids: string[] | null
          segment: string
          workspace_id: string
        }
        Insert: {
          agent_run_id?: string | null
          agent_type: string
          cohort_name: string
          cohort_selections?: Json | null
          cohort_snapshot_ids?: string[] | null
          created_at?: string | null
          filter_criteria?: Json
          id?: string
          initial_count?: number | null
          initial_total_value?: number | null
          period: string
          rule_set_ids?: string[] | null
          segment: string
          workspace_id: string
        }
        Update: {
          agent_run_id?: string | null
          agent_type?: string
          cohort_name?: string
          cohort_selections?: Json | null
          cohort_snapshot_ids?: string[] | null
          created_at?: string | null
          filter_criteria?: Json
          id?: string
          initial_count?: number | null
          initial_total_value?: number | null
          period?: string
          rule_set_ids?: string[] | null
          segment?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "resurrection_cohorts_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "resurrection_cohorts_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      resurrection_outcome_snapshots: {
        Row: {
          agent_run_id: string | null
          agent_type: string
          ai_summary_bullets: Json | null
          analyzed_count: number | null
          cohort_name: string
          created_at: string | null
          dismissed: number | null
          engaged: number | null
          id: string
          last_computed_at: string | null
          no_activity: number | null
          notified: number | null
          opportunities: number | null
          progress_percent: number | null
          reopened: number | null
          resurrection_cohort_id: string
          run_date: string
          run_month: string | null
          status: string | null
          total_value_analyzed: number | null
          total_value_won: number | null
          updated_at: string | null
          won: number | null
          workspace_id: string
        }
        Insert: {
          agent_run_id?: string | null
          agent_type: string
          ai_summary_bullets?: Json | null
          analyzed_count?: number | null
          cohort_name: string
          created_at?: string | null
          dismissed?: number | null
          engaged?: number | null
          id?: string
          last_computed_at?: string | null
          no_activity?: number | null
          notified?: number | null
          opportunities?: number | null
          progress_percent?: number | null
          reopened?: number | null
          resurrection_cohort_id: string
          run_date: string
          run_month?: string | null
          status?: string | null
          total_value_analyzed?: number | null
          total_value_won?: number | null
          updated_at?: string | null
          won?: number | null
          workspace_id: string
        }
        Update: {
          agent_run_id?: string | null
          agent_type?: string
          ai_summary_bullets?: Json | null
          analyzed_count?: number | null
          cohort_name?: string
          created_at?: string | null
          dismissed?: number | null
          engaged?: number | null
          id?: string
          last_computed_at?: string | null
          no_activity?: number | null
          notified?: number | null
          opportunities?: number | null
          progress_percent?: number | null
          reopened?: number | null
          resurrection_cohort_id?: string
          run_date?: string
          run_month?: string | null
          status?: string | null
          total_value_analyzed?: number | null
          total_value_won?: number | null
          updated_at?: string | null
          won?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "resurrection_outcome_snapshots_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "resurrection_outcome_snapshots_resurrection_cohort_id_fkey"
            columns: ["resurrection_cohort_id"]
            isOneToOne: false
            referencedRelation: "resurrection_cohorts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "resurrection_outcome_snapshots_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      resurrection_rule_sets: {
        Row: {
          agent_configuration_id: string
          config: Json
          created_at: string | null
          enabled: boolean | null
          id: string
          is_modified: boolean | null
          is_preset: boolean | null
          name: string
          preset_id: string | null
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          agent_configuration_id: string
          config: Json
          created_at?: string | null
          enabled?: boolean | null
          id?: string
          is_modified?: boolean | null
          is_preset?: boolean | null
          name: string
          preset_id?: string | null
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          agent_configuration_id?: string
          config?: Json
          created_at?: string | null
          enabled?: boolean | null
          id?: string
          is_modified?: boolean | null
          is_preset?: boolean | null
          name?: string
          preset_id?: string | null
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "resurrection_rule_sets_agent_configuration_id_fkey"
            columns: ["agent_configuration_id"]
            isOneToOne: false
            referencedRelation: "agent_configurations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "resurrection_rule_sets_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      resurrection_run_chunks: {
        Row: {
          agent_run_id: string
          chunk_index: number
          created_at: string | null
          id: string
          processed_at: string | null
          total_chunks: number
        }
        Insert: {
          agent_run_id: string
          chunk_index: number
          created_at?: string | null
          id?: string
          processed_at?: string | null
          total_chunks: number
        }
        Update: {
          agent_run_id?: string
          chunk_index?: number
          created_at?: string | null
          id?: string
          processed_at?: string | null
          total_chunks?: number
        }
        Relationships: [
          {
            foreignKeyName: "resurrection_run_chunks_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      signup_invites: {
        Row: {
          active_agent_limit: number | null
          created_at: string | null
          created_by: string | null
          email: string
          expires_at: string | null
          id: string
          invite_code: string
          resurrection_limit: number | null
          used_at: string | null
          used_by: string | null
        }
        Insert: {
          active_agent_limit?: number | null
          created_at?: string | null
          created_by?: string | null
          email: string
          expires_at?: string | null
          id?: string
          invite_code: string
          resurrection_limit?: number | null
          used_at?: string | null
          used_by?: string | null
        }
        Update: {
          active_agent_limit?: number | null
          created_at?: string | null
          created_by?: string | null
          email?: string
          expires_at?: string | null
          id?: string
          invite_code?: string
          resurrection_limit?: number | null
          used_at?: string | null
          used_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signup_invites_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          created_at: string | null
          crm_id: string
          id: string
          name: string
          parent_team_id: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          crm_id: string
          id?: string
          name: string
          parent_team_id?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          crm_id?: string
          id?: string
          name?: string
          parent_team_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "teams_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          auth_user_id: string | null
          avatar_url: string | null
          created_at: string | null
          crm_id: string | null
          daily_briefing_enabled: boolean
          daily_briefing_last_sent_at: string | null
          daily_briefing_time: string
          email: string
          full_name: string | null
          id: string
          last_active_at: string | null
          manager_id: string | null
          primary_team_id: string | null
          role: Database["public"]["Enums"]["user_role"] | null
          secondary_team_ids: string[] | null
          shadow_metadata: Json | null
          status: Database["public"]["Enums"]["user_status"] | null
          team: string | null
          team_name: string | null
          weekly_summary_enabled: boolean
          workspace_id: string
        }
        Insert: {
          auth_user_id?: string | null
          avatar_url?: string | null
          created_at?: string | null
          crm_id?: string | null
          daily_briefing_enabled?: boolean
          daily_briefing_last_sent_at?: string | null
          daily_briefing_time?: string
          email: string
          full_name?: string | null
          id?: string
          last_active_at?: string | null
          manager_id?: string | null
          primary_team_id?: string | null
          role?: Database["public"]["Enums"]["user_role"] | null
          secondary_team_ids?: string[] | null
          shadow_metadata?: Json | null
          status?: Database["public"]["Enums"]["user_status"] | null
          team?: string | null
          team_name?: string | null
          weekly_summary_enabled?: boolean
          workspace_id: string
        }
        Update: {
          auth_user_id?: string | null
          avatar_url?: string | null
          created_at?: string | null
          crm_id?: string | null
          daily_briefing_enabled?: boolean
          daily_briefing_last_sent_at?: string | null
          daily_briefing_time?: string
          email?: string
          full_name?: string | null
          id?: string
          last_active_at?: string | null
          manager_id?: string | null
          primary_team_id?: string | null
          role?: Database["public"]["Enums"]["user_role"] | null
          secondary_team_ids?: string[] | null
          shadow_metadata?: Json | null
          status?: Database["public"]["Enums"]["user_status"] | null
          team?: string | null
          team_name?: string | null
          weekly_summary_enabled?: boolean
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "users_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "users_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_field_mappings: {
        Row: {
          canonical_field: string
          column_order: number | null
          created_at: string
          crm_attribute_id: string | null
          crm_property: string
          display_label: string | null
          entity_type: string
          field_type: string
          id: string
          is_visible: boolean | null
          provider: string
          provider_property_metadata: Json | null
          updated_at: string
          workspace_id: string
        }
        Insert: {
          canonical_field: string
          column_order?: number | null
          created_at?: string
          crm_attribute_id?: string | null
          crm_property: string
          display_label?: string | null
          entity_type: string
          field_type?: string
          id?: string
          is_visible?: boolean | null
          provider?: string
          provider_property_metadata?: Json | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          canonical_field?: string
          column_order?: number | null
          created_at?: string
          crm_attribute_id?: string | null
          crm_property?: string
          display_label?: string | null
          entity_type?: string
          field_type?: string
          id?: string
          is_visible?: boolean | null
          provider?: string
          provider_property_metadata?: Json | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_field_mappings_crm_attribute_id_fkey"
            columns: ["crm_attribute_id"]
            isOneToOne: false
            referencedRelation: "crm_attributes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_field_mappings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_invites: {
        Row: {
          accepted_at: string | null
          expires_at: string
          id: string
          invite_token_hash: string
          invited_at: string | null
          invited_by: string | null
          user_id: string
          workspace_id: string
        }
        Insert: {
          accepted_at?: string | null
          expires_at: string
          id?: string
          invite_token_hash: string
          invited_at?: string | null
          invited_by?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          accepted_at?: string | null
          expires_at?: string
          id?: string
          invite_token_hash?: string
          invited_at?: string | null
          invited_by?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_invites_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_invites_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_invites_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_settings: {
        Row: {
          competitor_keywords: Json | null
          general_settings: Json | null
          initial_sync_completed_at: string | null
          initial_sync_invocation_token_hash: string | null
          initial_sync_job_id: string | null
          initial_sync_started_at: string | null
          initial_sync_status: string | null
          last_nightly_sync_at: string | null
          onboarding_cache: Json | null
          onboarding_email_sent_at: string | null
          onboarding_selections: Json | null
          onboarding_step: string | null
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          competitor_keywords?: Json | null
          general_settings?: Json | null
          initial_sync_completed_at?: string | null
          initial_sync_invocation_token_hash?: string | null
          initial_sync_job_id?: string | null
          initial_sync_started_at?: string | null
          initial_sync_status?: string | null
          last_nightly_sync_at?: string | null
          onboarding_cache?: Json | null
          onboarding_email_sent_at?: string | null
          onboarding_selections?: Json | null
          onboarding_step?: string | null
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          competitor_keywords?: Json | null
          general_settings?: Json | null
          initial_sync_completed_at?: string | null
          initial_sync_invocation_token_hash?: string | null
          initial_sync_job_id?: string | null
          initial_sync_started_at?: string | null
          initial_sync_status?: string | null
          last_nightly_sync_at?: string | null
          onboarding_cache?: Json | null
          onboarding_email_sent_at?: string | null
          onboarding_selections?: Json | null
          onboarding_step?: string | null
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_usage: {
        Row: {
          active_agent_unique_records: number | null
          created_at: string | null
          id: string
          period_end: string
          period_start: string
          resurrection_run_records: number | null
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          active_agent_unique_records?: number | null
          created_at?: string | null
          id?: string
          period_end: string
          period_start: string
          resurrection_run_records?: number | null
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          active_agent_unique_records?: number | null
          created_at?: string | null
          id?: string
          period_end?: string
          period_start?: string
          resurrection_run_records?: number | null
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_usage_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspaces: {
        Row: {
          active_agent_limit: number | null
          created_at: string | null
          currency: string
          id: string
          name: string
          record_limit: number | null
          resurrection_limit: number | null
          timezone: string | null
          utc_offset: string | null
        }
        Insert: {
          active_agent_limit?: number | null
          created_at?: string | null
          currency?: string
          id?: string
          name: string
          record_limit?: number | null
          resurrection_limit?: number | null
          timezone?: string | null
          utc_offset?: string | null
        }
        Update: {
          active_agent_limit?: number | null
          created_at?: string | null
          currency?: string
          id?: string
          name?: string
          record_limit?: number | null
          resurrection_limit?: number | null
          timezone?: string | null
          utc_offset?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      activities_with_is_human: {
        Row: {
          activity_category: string | null
          activity_direction: string | null
          activity_notes: string | null
          activity_schema_key: string | null
          activity_timestamp: string | null
          activity_type_id: string | null
          analyzed_at: string | null
          deal_id: string | null
          id: string | null
          integration_name: string | null
          is_human_computed: boolean | null
          lead_id: string | null
          metadata: Json | null
          semantic_tags: Json | null
          workspace_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "activities_activity_type_id_fkey"
            columns: ["activity_type_id"]
            isOneToOne: false
            referencedRelation: "activity_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_activity_type"
            columns: ["activity_type_id"]
            isOneToOne: false
            referencedRelation: "activity_types"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      add_deal_segment_tag: {
        Args: {
          new_tag: string
          target_crm_id: string
          target_workspace_id: string
        }
        Returns: undefined
      }
      append_array_unique: {
        Args: {
          new_tag: string
          target_crm_id: string
          target_table: string
          target_workspace_id: string
        }
        Returns: undefined
      }
      calculate_llm_cost: { Args: { token_usage: Json }; Returns: number }
      current_user_role: { Args: never; Returns: string }
      current_workspace_id: { Args: never; Returns: string }
      get_deals_by_ids: {
        Args: { p_ids: string[]; p_workspace_id: string }
        Returns: {
          amount: number
          crm_record_url: string
          deal_name: string
          id: string
          owner_id: string
          stage: string
        }[]
      }
      get_leads_by_ids: {
        Args: { p_ids: string[]; p_workspace_id: string }
        Returns: {
          company_name: string
          crm_record_url: string
          email: string
          first_name: string
          id: string
          last_name: string
          owner_id: string
          status: string
        }[]
      }
      get_my_role: {
        Args: never
        Returns: Database["public"]["Enums"]["user_role"]
      }
      get_users_by_crm_ids: {
        Args: { p_crm_ids: string[]; p_workspace_id: string }
        Returns: {
          crm_id: string
          full_name: string
          primary_team_id: string
        }[]
      }
      getting_my_workspace_id: { Args: never; Returns: string }
      increment_agent_run_progress: {
        Args: {
          p_findings: number
          p_records: number
          p_run_id: string
          p_token_usage?: Json
        }
        Returns: undefined
      }
      increment_resurrection_snapshot_counters: {
        Args: {
          p_agent_run_id: string
          p_analyzed?: number
          p_opportunities?: number
        }
        Returns: undefined
      }
      is_workspace_admin: {
        Args: { target_workspace_id: string }
        Returns: boolean
      }
      is_workspace_member: {
        Args: { target_workspace_id: string }
        Returns: boolean
      }
      jsonb_merge_token_usage: {
        Args: { existing: Json; new_usage: Json }
        Returns: Json
      }
      sum_deal_value_for_findings: {
        Args: { p_agent_configuration_id: string; p_workspace_id: string }
        Returns: number
      }
      update_agent_config_definitions: {
        Args: {
          p_agent_type: string
          p_new_definitions: Json
          p_pipeline_id: string
          p_signals: Json
          p_workspace_id: string
        }
        Returns: undefined
      }
      upsert_activities_with_coalesce: {
        Args: { p_activities: Json }
        Returns: number
      }
      upsert_activity_types: { Args: { payload: Json }; Returns: undefined }
      upsert_agent_config: {
        Args: {
          p_agent_type: string
          p_configuration: Json
          p_pipeline_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      upsert_teams: { Args: { payload: Json }; Returns: undefined }
      upsert_users: { Args: { payload: Json }; Returns: undefined }
    }
    Enums: {
      user_role: "admin" | "manager" | "rep" | "observer" | "super_admin"
      user_status: "active" | "invited" | "shadow" | "disabled"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      user_role: ["admin", "manager", "rep", "observer", "super_admin"],
      user_status: ["active", "invited", "shadow", "disabled"],
    },
  },
} as const
