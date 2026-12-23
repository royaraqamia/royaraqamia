export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '14.5';
  };
  public: {
    Tables: {
      agent_memories: {
        Row: {
          confidence: number;
          created_at: string;
          deleted_at: string | null;
          fact_key: string;
          id: string;
          kind: string;
          product: string | null;
          scope: string;
          source_turn_id: string | null;
          text: string;
          thread_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          confidence?: number;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          kind?: string;
          product?: string | null;
          scope?: string;
          source_turn_id?: string | null;
          text: string;
          thread_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          confidence?: number;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          kind?: string;
          product?: string | null;
          scope?: string;
          source_turn_id?: string | null;
          text?: string;
          thread_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_memory_embeddings_1024: {
        Row: {
          created_at: string;
          embedding: string;
          id: string;
          memory_id: string;
          model: string;
          source_updated_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          embedding: string;
          id?: string;
          memory_id: string;
          model: string;
          source_updated_at: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          embedding?: string;
          id?: string;
          memory_id?: string;
          model?: string;
          source_updated_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_memory_embeddings_1024_memory_id_fkey';
            columns: ['memory_id'];
            isOneToOne: true;
            referencedRelation: 'agent_embedding_pending';
            referencedColumns: ['source_id'];
          },
          {
            foreignKeyName: 'agent_memory_embeddings_1024_memory_id_fkey';
            columns: ['memory_id'];
            isOneToOne: true;
            referencedRelation: 'agent_memories';
            referencedColumns: ['id'];
          },
        ];
      };
      agent_memory_settings: {
        Row: {
          account_enabled: boolean;
          created_at: string;
          product_enabled: boolean;
          thread_enabled: boolean;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          account_enabled?: boolean;
          created_at?: string;
          product_enabled?: boolean;
          thread_enabled?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          account_enabled?: boolean;
          created_at?: string;
          product_enabled?: boolean;
          thread_enabled?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_task_runs: {
        Row: {
          error: string | null;
          finished_at: string | null;
          id: string;
          message_id: string | null;
          remote_calls: number;
          result: string | null;
          started_at: string;
          state: string;
          task_id: string;
          tokens: number;
          tool_calls: number;
          user_id: string;
        };
        Insert: {
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          message_id?: string | null;
          remote_calls?: number;
          result?: string | null;
          started_at?: string;
          state?: string;
          task_id: string;
          tokens?: number;
          tool_calls?: number;
          user_id: string;
        };
        Update: {
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          message_id?: string | null;
          remote_calls?: number;
          result?: string | null;
          started_at?: string;
          state?: string;
          task_id?: string;
          tokens?: number;
          tool_calls?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_tasks: {
        Row: {
          attempts: number;
          budget: Json;
          created_at: string;
          created_by: string;
          id: string;
          kind: string;
          last_result: string | null;
          last_run_at: string | null;
          lease_expires_at: string | null;
          lease_token: string | null;
          next_run_at: string | null;
          prompt: string;
          schedule: string;
          status: string;
          tier_ceiling: number;
          timezone: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          attempts?: number;
          budget: Json;
          created_at?: string;
          created_by?: string;
          id?: string;
          kind: string;
          last_result?: string | null;
          last_run_at?: string | null;
          lease_expires_at?: string | null;
          lease_token?: string | null;
          next_run_at?: string | null;
          prompt: string;
          schedule: string;
          status?: string;
          tier_ceiling?: number;
          timezone: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          budget?: Json;
          created_at?: string;
          created_by?: string;
          id?: string;
          kind?: string;
          last_result?: string | null;
          last_run_at?: string | null;
          lease_expires_at?: string | null;
          lease_token?: string | null;
          next_run_at?: string | null;
          prompt?: string;
          schedule?: string;
          status?: string;
          tier_ceiling?: number;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_tool_grants: {
        Row: {
          granted_at: string;
          granted_from: string;
          id: string;
          last_used_at: string | null;
          revoked_at: string | null;
          tool_id: string;
          user_id: string;
        };
        Insert: {
          granted_at?: string;
          granted_from?: string;
          id?: string;
          last_used_at?: string | null;
          revoked_at?: string | null;
          tool_id: string;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_from?: string;
          id?: string;
          last_used_at?: string | null;
          revoked_at?: string | null;
          tool_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_tool_grants_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      agent_turn_skills: {
        Row: {
          created_at: string;
          loaded: boolean;
          skill_id: string;
          turn_id: string;
        };
        Insert: {
          created_at?: string;
          loaded?: boolean;
          skill_id: string;
          turn_id: string;
        };
        Update: {
          created_at?: string;
          loaded?: boolean;
          skill_id?: string;
          turn_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_turn_skills_turn_id_fkey';
            columns: ['turn_id'];
            isOneToOne: false;
            referencedRelation: 'agent_turns';
            referencedColumns: ['id'];
          },
        ];
      };
      agent_turn_events: {
        Row: {
          created_at: string;
          kind: string;
          payload: Json;
          seq: number;
          turn_id: string;
        };
        Insert: {
          created_at?: string;
          kind: string;
          payload?: Json;
          seq?: number;
          turn_id: string;
        };
        Update: {
          created_at?: string;
          kind?: string;
          payload?: Json;
          seq?: number;
          turn_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_turn_events_turn_id_fkey';
            columns: ['turn_id'];
            isOneToOne: false;
            referencedRelation: 'agent_turns';
            referencedColumns: ['id'];
          },
        ];
      };
      agent_turns: {
        Row: {
          attempts: number;
          attachments: Json | null;
          claimed_at: string | null;
          client_id: string | null;
          conversation_id: string;
          created_at: string;
          error: string | null;
          extracted_at: string | null;
          id: string;
          member_id: string;
          origin: string;
          partial_text: string | null;
          question: string | null;
          resumes: number;
          screen: Json | null;
          settled_at: string | null;
          started_at: string | null;
          state: string;
          usage_event_id: string | null;
        };
        Insert: {
          attempts?: number;
          attachments?: Json | null;
          claimed_at?: string | null;
          client_id?: string | null;
          conversation_id: string;
          created_at?: string;
          error?: string | null;
          extracted_at?: string | null;
          id?: string;
          member_id: string;
          origin?: string;
          partial_text?: string | null;
          question?: string | null;
          resumes?: number;
          screen?: Json | null;
          started_at?: string | null;
          settled_at?: string | null;
          state?: string;
          usage_event_id?: string | null;
        };
        Update: {
          attempts?: number;
          claimed_at?: string | null;
          client_id?: string | null;
          conversation_id?: string;
          created_at?: string;
          error?: string | null;
          extracted_at?: string | null;
          id?: string;
          member_id?: string;
          origin?: string;
          partial_text?: string | null;
          question?: string | null;
          resumes?: number;
          screen?: Json | null;
          started_at?: string | null;
          settled_at?: string | null;
          state?: string;
          usage_event_id?: string | null;
        };
        Relationships: [];
      };
      analytics_events: {
        Row: {
          clicked_at: string;
          id: string;
          ip_country: string | null;
          link_code: string | null;
          referrer: string | null;
          user_agent: string | null;
        };
        Insert: {
          clicked_at?: string;
          id?: string;
          ip_country?: string | null;
          link_code?: string | null;
          referrer?: string | null;
          user_agent?: string | null;
        };
        Update: {
          clicked_at?: string;
          id?: string;
          ip_country?: string | null;
          link_code?: string | null;
          referrer?: string | null;
          user_agent?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'analytics_events_link_code_fkey';
            columns: ['link_code'];
            isOneToOne: false;
            referencedRelation: 'short_links';
            referencedColumns: ['code'];
          },
        ];
      };
      app_settings: {
        Row: {
          admin_emails: string[];
          agent_runs_paused: boolean;
          chat_agent_project_daily_turns: number;
          chat_attachment_daily_bytes: number;
          chat_attachment_file_bytes: number;
          chat_attachment_member_bytes: number;
          chat_attachment_project_bytes: number;
          id: boolean;
        };
        Insert: {
          admin_emails?: string[];
          agent_runs_paused?: boolean;
          chat_agent_project_daily_turns?: number;
          chat_attachment_daily_bytes?: number;
          chat_attachment_file_bytes?: number;
          chat_attachment_member_bytes?: number;
          chat_attachment_project_bytes?: number;
          id?: boolean;
        };
        Update: {
          admin_emails?: string[];
          agent_runs_paused?: boolean;
          chat_agent_project_daily_turns?: number;
          chat_attachment_daily_bytes?: number;
          chat_attachment_file_bytes?: number;
          chat_attachment_member_bytes?: number;
          chat_attachment_project_bytes?: number;
          id?: boolean;
        };
        Relationships: [];
      };
      assistant_identities: {
        Row: {
          assistant_key: string;
          avatar_url: string | null;
          avatar_variant: number | null;
          created_at: string;
          name: string | null;
          note: string | null;
          tone: string;
          updated_at: string;
          user_id: string;
          voice: string;
        };
        Insert: {
          assistant_key?: string;
          avatar_url?: string | null;
          avatar_variant?: number | null;
          created_at?: string;
          name?: string | null;
          note?: string | null;
          tone?: string;
          updated_at?: string;
          user_id: string;
          voice?: string;
        };
        Update: {
          assistant_key?: string;
          avatar_url?: string | null;
          avatar_variant?: number | null;
          created_at?: string;
          name?: string | null;
          note?: string | null;
          tone?: string;
          updated_at?: string;
          user_id?: string;
          voice?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'assistant_identities_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      availability_slots: {
        Row: {
          created_at: string;
          ends_at: string;
          id: string;
          starts_at: string;
        };
        Insert: {
          created_at?: string;
          ends_at: string;
          id?: string;
          starts_at: string;
        };
        Update: {
          created_at?: string;
          ends_at?: string;
          id?: string;
          starts_at?: string;
        };
        Relationships: [];
      };
      blocks: {
        Row: {
          blocked_id: string;
          blocker_id: string;
          created_at: string;
        };
        Insert: {
          blocked_id: string;
          blocker_id: string;
          created_at?: string;
        };
        Update: {
          blocked_id?: string;
          blocker_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      budgets: {
        Row: {
          amount: number;
          category_id: string | null;
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          id: string;
          month: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          category_id?: string | null;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          month: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount?: number;
          category_id?: string | null;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          month?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'budgets_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          },
        ];
      };
      categories: {
        Row: {
          client_id: string | null;
          color_hex: string;
          created_at: string;
          deleted_at: string | null;
          id: string;
          is_default: boolean;
          name: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          client_id?: string | null;
          color_hex: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          is_default?: boolean;
          name: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          client_id?: string | null;
          color_hex?: string;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          is_default?: boolean;
          name?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      certificates: {
        Row: {
          certificate_code: string;
          course_name: string;
          created_at: string;
          created_by: string | null;
          expiration_date: string | null;
          grade_or_status: string | null;
          id: string;
          issue_date: string;
          recipient_email: string | null;
          recipient_user_ids: string[];
          student_name: string;
        };
        Insert: {
          certificate_code: string;
          course_name: string;
          created_at?: string;
          created_by?: string | null;
          expiration_date?: string | null;
          grade_or_status?: string | null;
          id?: string;
          issue_date: string;
          recipient_email?: string | null;
          recipient_user_ids?: string[];
          student_name: string;
        };
        Update: {
          certificate_code?: string;
          course_name?: string;
          created_at?: string;
          created_by?: string | null;
          expiration_date?: string | null;
          grade_or_status?: string | null;
          id?: string;
          issue_date?: string;
          recipient_email?: string | null;
          recipient_user_ids?: string[];
          student_name?: string;
        };
        Relationships: [];
      };
      chat_attachment_sweep_state: {
        Row: {
          bucket: string;
          last_path: string;
          swept_at: string | null;
        };
        Insert: {
          bucket: string;
          last_path?: string;
          swept_at?: string | null;
        };
        Update: {
          bucket?: string;
          last_path?: string;
          swept_at?: string | null;
        };
        Relationships: [];
      };
      chat_attachments: {
        Row: {
          byte_size: number;
          created_at: string;
          file_name: string;
          height: number | null;
          id: string;
          message_id: string;
          mime_type: string;
          peaks: number[] | null;
          storage_path: string;
          uploader_id: string;
          width: number | null;
        };
        Insert: {
          byte_size: number;
          created_at?: string;
          file_name: string;
          height?: number | null;
          id?: string;
          message_id: string;
          mime_type: string;
          peaks?: number[] | null;
          storage_path: string;
          uploader_id: string;
          width?: number | null;
        };
        Update: {
          byte_size?: number;
          created_at?: string;
          file_name?: string;
          height?: number | null;
          id?: string;
          message_id?: string;
          mime_type?: string;
          peaks?: number[] | null;
          storage_path?: string;
          uploader_id?: string;
          width?: number | null;
        };
        Relationships: [];
      };
      composer_drafts: {
        Row: {
          attachments: Json;
          body: string;
          conversation_id: string | null;
          scope_key: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          attachments?: Json;
          body?: string;
          conversation_id?: string | null;
          scope_key: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attachments?: Json;
          body?: string;
          conversation_id?: string | null;
          scope_key?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'composer_drafts_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'chat_conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'composer_drafts_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_agent_actions: {
        Row: {
          args: Json;
          conversation_id: string;
          created_at: string;
          grant_id: string | null;
          id: string;
          message_id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          result: Json | null;
          status: string;
          tier: number | null;
          tool: string;
        };
        Insert: {
          args?: Json;
          conversation_id: string;
          created_at?: string;
          grant_id?: string | null;
          id?: string;
          message_id: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          result?: Json | null;
          status?: string;
          tier?: number | null;
          tool: string;
        };
        Update: {
          args?: Json;
          conversation_id?: string;
          created_at?: string;
          grant_id?: string | null;
          id?: string;
          message_id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          result?: Json | null;
          status?: string;
          tier?: number | null;
          tool?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'chat_agent_actions_grant_id_fkey';
            columns: ['grant_id'];
            isOneToOne: false;
            referencedRelation: 'agent_tool_grants';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_conversations: {
        Row: {
          accepted_at: string | null;
          archived_at: string | null;
          created_at: string;
          created_by: string;
          direct_key: string | null;
          id: string;
          kind: string;
          last_message_at: string | null;
          specialist_key: string | null;
          status: string;
          summary: string | null;
          summary_through_message_id: string | null;
          summary_updated_at: string | null;
          title: string | null;
          turn_phase: string | null;
          turn_phase_since: string | null;
          updated_at: string;
        };
        Insert: {
          accepted_at?: string | null;
          archived_at?: string | null;
          created_at?: string;
          created_by: string;
          direct_key?: string | null;
          id?: string;
          kind?: string;
          last_message_at?: string | null;
          specialist_key?: string | null;
          status?: string;
          summary?: string | null;
          summary_through_message_id?: string | null;
          summary_updated_at?: string | null;
          title?: string | null;
          turn_phase?: string | null;
          turn_phase_since?: string | null;
          updated_at?: string;
        };
        Update: {
          accepted_at?: string | null;
          archived_at?: string | null;
          created_at?: string;
          created_by?: string;
          direct_key?: string | null;
          id?: string;
          kind?: string;
          last_message_at?: string | null;
          specialist_key?: string | null;
          status?: string;
          summary?: string | null;
          summary_through_message_id?: string | null;
          summary_updated_at?: string | null;
          title?: string | null;
          turn_phase?: string | null;
          turn_phase_since?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'chat_conversations_summary_through_message_id_fkey';
            columns: ['summary_through_message_id'];
            isOneToOne: false;
            referencedRelation: 'chat_messages';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_messages: {
        Row: {
          body: string | null;
          client_id: string | null;
          conversation_id: string;
          created_at: string;
          deleted_at: string | null;
          edited_at: string | null;
          forwarded_from_id: string | null;
          forwarded_from_kind: string | null;
          forwarded_from_user_id: string | null;
          forwarded_specialist_key: string | null;
          has_visual: boolean;
          id: string;
          location: Json | null;
          media: Json | null;
          reply_to_id: string | null;
          sender_id: string | null;
          sender_kind: string;
          sources: Json | null;
          turn_id: string | null;
          visual_height: number | null;
          visual_svg: Json | null;
          visual_width: number | null;
        };
        Insert: {
          body?: string | null;
          client_id?: string | null;
          conversation_id: string;
          created_at?: string;
          deleted_at?: string | null;
          edited_at?: string | null;
          forwarded_from_id?: string | null;
          forwarded_from_kind?: string | null;
          forwarded_from_user_id?: string | null;
          forwarded_specialist_key?: string | null;
          id?: string;
          location?: Json | null;
          media?: Json | null;
          reply_to_id?: string | null;
          sender_id?: string | null;
          sender_kind?: string;
          sources?: Json | null;
          turn_id?: string | null;
          visual_height?: number | null;
          visual_svg?: Json | null;
          visual_width?: number | null;
        };
        Update: {
          body?: string | null;
          client_id?: string | null;
          conversation_id?: string;
          created_at?: string;
          deleted_at?: string | null;
          edited_at?: string | null;
          forwarded_from_id?: string | null;
          forwarded_from_kind?: string | null;
          forwarded_from_user_id?: string | null;
          forwarded_specialist_key?: string | null;
          id?: string;
          location?: Json | null;
          media?: Json | null;
          reply_to_id?: string | null;
          sender_id?: string | null;
          sender_kind?: string;
          sources?: Json | null;
          turn_id?: string | null;
          visual_height?: number | null;
          visual_svg?: Json | null;
          visual_width?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'chat_messages_turn_id_fkey';
            columns: ['turn_id'];
            isOneToOne: false;
            referencedRelation: 'agent_turns';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_visual_renders: {
        Row: {
          attempts: number;
          claimed_at: string | null;
          conversation_id: string;
          created_at: string;
          error: string | null;
          id: string;
          member_id: string;
          output_path: string | null;
          spec: Json;
          status: string;
          updated_at: string;
        };
        Insert: {
          attempts?: number;
          attachments?: Json | null;
          claimed_at?: string | null;
          conversation_id: string;
          created_at?: string;
          error?: string | null;
          id?: string;
          member_id: string;
          output_path?: string | null;
          spec: Json;
          status?: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          claimed_at?: string | null;
          conversation_id?: string;
          created_at?: string;
          error?: string | null;
          id?: string;
          member_id?: string;
          output_path?: string | null;
          spec?: Json;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'chat_visual_renders_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'chat_conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'chat_visual_renders_member_id_fkey';
            columns: ['member_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_participants: {
        Row: {
          conversation_id: string;
          created_at: string;
          invited_by: string | null;
          joined_at: string | null;
          last_read_at: string | null;
          role: string;
          status: string;
          user_id: string;
        };
        Insert: {
          conversation_id: string;
          created_at?: string;
          invited_by?: string | null;
          joined_at?: string | null;
          last_read_at?: string | null;
          role?: string;
          status?: string;
          user_id: string;
        };
        Update: {
          conversation_id?: string;
          created_at?: string;
          invited_by?: string | null;
          joined_at?: string | null;
          last_read_at?: string | null;
          role?: string;
          status?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      chat_reports: {
        Row: {
          conversation_id: string;
          created_at: string;
          id: string;
          reason: string;
          reported_user_id: string | null;
          reporter_id: string;
          snapshot: Json;
          status: string;
        };
        Insert: {
          conversation_id: string;
          created_at?: string;
          id?: string;
          reason: string;
          reported_user_id?: string | null;
          reporter_id: string;
          snapshot: Json;
          status?: string;
        };
        Update: {
          conversation_id?: string;
          created_at?: string;
          id?: string;
          reason?: string;
          reported_user_id?: string | null;
          reporter_id?: string;
          snapshot?: Json;
          status?: string;
        };
        Relationships: [];
      };
      coding_connect_attempts: {
        Row: {
          created_at: string;
          expires_at: string;
          state_hash: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          expires_at: string;
          state_hash: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string;
          state_hash?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      coding_installations: {
        Row: {
          account_login: string;
          account_type: string;
          created_at: string;
          id: string;
          installation_id: number;
          repository_selection: string;
          token_enc: string;
          token_expires_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          account_login: string;
          account_type?: string;
          created_at?: string;
          id?: string;
          installation_id: number;
          repository_selection?: string;
          token_enc: string;
          token_expires_at: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          account_login?: string;
          account_type?: string;
          created_at?: string;
          id?: string;
          installation_id?: number;
          repository_selection?: string;
          token_enc?: string;
          token_expires_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      coding_local_grants: {
        Row: {
          claimed_at: string | null;
          created_at: string;
          device_label: string;
          id: string;
          last_seen_at: string | null;
          pair_code_hash: string | null;
          pair_expires_at: string | null;
          revoked_at: string | null;
          token_hash: string | null;
          user_id: string;
          workspace_id: string | null;
        };
        Insert: {
          claimed_at?: string | null;
          created_at?: string;
          device_label: string;
          id?: string;
          last_seen_at?: string | null;
          pair_code_hash?: string | null;
          pair_expires_at?: string | null;
          revoked_at?: string | null;
          token_hash?: string | null;
          user_id: string;
          workspace_id?: string | null;
        };
        Update: {
          claimed_at?: string | null;
          created_at?: string;
          device_label?: string;
          id?: string;
          last_seen_at?: string | null;
          pair_code_hash?: string | null;
          pair_expires_at?: string | null;
          revoked_at?: string | null;
          token_hash?: string | null;
          user_id?: string;
          workspace_id?: string | null;
        };
        Relationships: [];
      };
      coding_steps: {
        Row: {
          cost_usd: number | null;
          created_at: string;
          diff: string | null;
          failure_code: string | null;
          id: string;
          input_tokens: number;
          kind: string;
          latency_ms: number | null;
          model: string | null;
          output_tokens: number;
          status: string;
          summary: string;
          task_id: string;
          task_repo_id: string | null;
          user_id: string;
        };
        Insert: {
          cost_usd?: number | null;
          created_at?: string;
          diff?: string | null;
          failure_code?: string | null;
          id?: string;
          input_tokens?: number;
          kind: string;
          latency_ms?: number | null;
          model?: string | null;
          output_tokens?: number;
          status: string;
          summary?: string;
          task_id: string;
          task_repo_id?: string | null;
          user_id: string;
        };
        Update: {
          cost_usd?: number | null;
          created_at?: string;
          diff?: string | null;
          failure_code?: string | null;
          id?: string;
          input_tokens?: number;
          kind?: string;
          latency_ms?: number | null;
          model?: string | null;
          output_tokens?: number;
          status?: string;
          summary?: string;
          task_id?: string;
          task_repo_id?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      coding_task_repos: {
        Row: {
          base_branch: string;
          branch: string | null;
          created_at: string;
          failure_code: string | null;
          id: string;
          pull_request_url: string | null;
          repo_name: string;
          repo_owner: string;
          status: string;
          task_id: string;
          updated_at: string;
          user_id: string;
          workspace_repo_id: string | null;
        };
        Insert: {
          base_branch: string;
          branch?: string | null;
          created_at?: string;
          failure_code?: string | null;
          id?: string;
          pull_request_url?: string | null;
          repo_name: string;
          repo_owner: string;
          status?: string;
          task_id: string;
          updated_at?: string;
          user_id: string;
          workspace_repo_id?: string | null;
        };
        Update: {
          base_branch?: string;
          branch?: string | null;
          created_at?: string;
          failure_code?: string | null;
          id?: string;
          pull_request_url?: string | null;
          repo_name?: string;
          repo_owner?: string;
          status?: string;
          task_id?: string;
          updated_at?: string;
          user_id?: string;
          workspace_repo_id?: string | null;
        };
        Relationships: [];
      };
      coding_tasks: {
        Row: {
          base_branch: string;
          branch: string | null;
          callback_token_hash: string | null;
          created_at: string;
          failure_code: string | null;
          id: string;
          input_tokens: number;
          instruction: string;
          mode: string;
          output_tokens: number;
          pull_request_url: string | null;
          runner_minutes: number;
          server_updated_at: string;
          status: string;
          summary: string;
          title: string;
          updated_at: string;
          user_id: string;
          workspace_id: string;
        };
        Insert: {
          base_branch?: string;
          branch?: string | null;
          callback_token_hash?: string | null;
          created_at?: string;
          failure_code?: string | null;
          id?: string;
          input_tokens?: number;
          instruction: string;
          mode: string;
          output_tokens?: number;
          pull_request_url?: string | null;
          runner_minutes?: number;
          server_updated_at?: string;
          status?: string;
          summary?: string;
          title: string;
          updated_at?: string;
          user_id: string;
          workspace_id: string;
        };
        Update: {
          base_branch?: string;
          branch?: string | null;
          callback_token_hash?: string | null;
          created_at?: string;
          failure_code?: string | null;
          id?: string;
          input_tokens?: number;
          instruction?: string;
          mode?: string;
          output_tokens?: number;
          pull_request_url?: string | null;
          runner_minutes?: number;
          server_updated_at?: string;
          status?: string;
          summary?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
          workspace_id?: string;
        };
        Relationships: [];
      };
      coding_workspace_repos: {
        Row: {
          created_at: string;
          default_branch: string;
          id: string;
          installation_id: number;
          repo_name: string;
          repo_owner: string;
          user_id: string;
          workspace_id: string;
        };
        Insert: {
          created_at?: string;
          default_branch?: string;
          id?: string;
          installation_id: number;
          repo_name: string;
          repo_owner: string;
          user_id: string;
          workspace_id: string;
        };
        Update: {
          created_at?: string;
          default_branch?: string;
          id?: string;
          installation_id?: number;
          repo_name?: string;
          repo_owner?: string;
          user_id?: string;
          workspace_id?: string;
        };
        Relationships: [];
      };
      coding_workspaces: {
        Row: {
          created_at: string;
          default_branch: string | null;
          device_label: string | null;
          group_name: string | null;
          id: string;
          installation_id: number | null;
          kind: string;
          repo_name: string | null;
          repo_owner: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          default_branch?: string | null;
          device_label?: string | null;
          group_name?: string | null;
          id?: string;
          installation_id?: number | null;
          kind?: string;
          repo_name?: string | null;
          repo_owner?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          default_branch?: string | null;
          device_label?: string | null;
          group_name?: string | null;
          id?: string;
          installation_id?: number | null;
          kind?: string;
          repo_name?: string | null;
          repo_owner?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      community_categories: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          slug: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          slug: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          slug?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      community_tags: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          slug: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          slug: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          slug?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      consultation_booking_slots: {
        Row: {
          booking_id: string;
          is_active: boolean;
          slot_id: string;
        };
        Insert: {
          booking_id: string;
          is_active?: boolean;
          slot_id: string;
        };
        Update: {
          booking_id?: string;
          is_active?: boolean;
          slot_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'consultation_booking_slots_booking_id_fkey';
            columns: ['booking_id'];
            isOneToOne: false;
            referencedRelation: 'consultation_bookings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'consultation_booking_slots_slot_id_fkey';
            columns: ['slot_id'];
            isOneToOne: false;
            referencedRelation: 'availability_slots';
            referencedColumns: ['id'];
          },
        ];
      };
      consultation_bookings: {
        Row: {
          confirmed_at: string | null;
          created_at: string;
          edited_at: string | null;
          email: string | null;
          full_name: string;
          id: string;
          package_id: string;
          phone_whatsapp: string;
          reference_code: string;
          rejected_reason: string | null;
          status: string;
          topic_description: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          confirmed_at?: string | null;
          created_at?: string;
          edited_at?: string | null;
          email?: string | null;
          full_name: string;
          id?: string;
          package_id: string;
          phone_whatsapp: string;
          reference_code: string;
          rejected_reason?: string | null;
          status?: string;
          topic_description: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          confirmed_at?: string | null;
          created_at?: string;
          edited_at?: string | null;
          email?: string | null;
          full_name?: string;
          id?: string;
          package_id?: string;
          phone_whatsapp?: string;
          reference_code?: string;
          rejected_reason?: string | null;
          status?: string;
          topic_description?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'consultation_bookings_package_id_fkey';
            columns: ['package_id'];
            isOneToOne: false;
            referencedRelation: 'consultation_packages';
            referencedColumns: ['id'];
          },
        ];
      };
      consultation_packages: {
        Row: {
          created_at: string;
          description: string | null;
          duration_minutes: number;
          id: string;
          is_active: boolean;
          name: string;
          price_usd: number;
          sessions_count: number;
          sort_order: number;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          duration_minutes: number;
          id?: string;
          is_active?: boolean;
          name: string;
          price_usd: number;
          sessions_count?: number;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          duration_minutes?: number;
          id?: string;
          is_active?: boolean;
          name?: string;
          price_usd?: number;
          sessions_count?: number;
          sort_order?: number;
        };
        Relationships: [];
      };
      consultation_settings: {
        Row: {
          key: string;
          updated_at: string;
          value: string;
        };
        Insert: {
          key: string;
          updated_at?: string;
          value: string;
        };
        Update: {
          key?: string;
          updated_at?: string;
          value?: string;
        };
        Relationships: [];
      };
      db_query_samples: {
        Row: {
          calls: number;
          day: string;
          dealloc: number;
          id: string;
          lens: string;
          mean_exec_ms: number;
          query: string;
          queryid: number;
          rank_no: number;
          recorded_at: string;
          rows: number;
          stats_reset: string;
          total_exec_ms: number;
        };
        Insert: {
          calls: number;
          day: string;
          dealloc: number;
          id?: string;
          lens: string;
          mean_exec_ms: number;
          query: string;
          queryid: number;
          rank_no: number;
          recorded_at?: string;
          rows: number;
          stats_reset: string;
          total_exec_ms: number;
        };
        Update: {
          calls?: number;
          day?: string;
          dealloc?: number;
          id?: string;
          lens?: string;
          mean_exec_ms?: number;
          query?: string;
          queryid?: number;
          rank_no?: number;
          recorded_at?: string;
          rows?: number;
          stats_reset?: string;
          total_exec_ms?: number;
        };
        Relationships: [];
      };
      deck_shares: {
        Row: {
          card_count: number;
          cards: Json;
          created_at: string;
          deck_id: string;
          description: string;
          id: string;
          revoked_at: string | null;
          title: string;
          token: string;
          user_id: string;
        };
        Insert: {
          card_count?: number;
          cards?: Json;
          created_at?: string;
          deck_id: string;
          description?: string;
          id?: string;
          revoked_at?: string | null;
          title: string;
          token: string;
          user_id: string;
        };
        Update: {
          card_count?: number;
          cards?: Json;
          created_at?: string;
          deck_id?: string;
          description?: string;
          id?: string;
          revoked_at?: string | null;
          title?: string;
          token?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'deck_shares_deck_id_fkey';
            columns: ['deck_id'];
            isOneToOne: false;
            referencedRelation: 'flashcard_decks';
            referencedColumns: ['id'];
          },
        ];
      };
      device_migrations: {
        Row: {
          bytes: number;
          cleanup_token_hash: string | null;
          confirmed_at: string | null;
          consumed_at: string | null;
          created_at: string;
          expires_at: string;
          id: string;
          identity: string;
          payload: Json;
          proven: boolean;
          user_id: string | null;
        };
        Insert: {
          bytes: number;
          cleanup_token_hash?: string | null;
          confirmed_at?: string | null;
          consumed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          id: string;
          identity: string;
          payload: Json;
          proven?: boolean;
          user_id?: string | null;
        };
        Update: {
          bytes?: number;
          cleanup_token_hash?: string | null;
          confirmed_at?: string | null;
          consumed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: string;
          identity?: string;
          payload?: Json;
          proven?: boolean;
          user_id?: string | null;
        };
        Relationships: [];
      };
      device_push_tokens: {
        Row: {
          created_at: string;
          id: string;
          platform: string;
          token: string;
          updated_at: string;
          user_agent: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          platform?: string;
          token: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          platform?: string;
          token?: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      expense_splits: {
        Row: {
          amount: number;
          category_id: string;
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          expense_id: string;
          id: string;
          updated_at: string;
        };
        Insert: {
          amount: number;
          category_id: string;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          expense_id: string;
          id?: string;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          category_id?: string;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          expense_id?: string;
          id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'expense_splits_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'expense_splits_expense_id_fkey';
            columns: ['expense_id'];
            isOneToOne: false;
            referencedRelation: 'expenses';
            referencedColumns: ['id'];
          },
        ];
      };
      expenses: {
        Row: {
          amount: number;
          category_id: string;
          client_id: string | null;
          created_at: string;
          currency: string | null;
          date: string;
          deleted_at: string | null;
          description: string | null;
          id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          category_id: string;
          client_id?: string | null;
          created_at?: string;
          currency?: string | null;
          date: string;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount?: number;
          category_id?: string;
          client_id?: string | null;
          created_at?: string;
          currency?: string | null;
          date?: string;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'expenses_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          },
        ];
      };
      flashcard_decks: {
        Row: {
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          description: string;
          id: string;
          server_updated_at: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          description?: string;
          id?: string;
          server_updated_at?: string;
          title?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          description?: string;
          id?: string;
          server_updated_at?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      flashcard_reviews: {
        Row: {
          card_id: string;
          client_id: string | null;
          difficulty: number | null;
          elapsed_days: number;
          id: string;
          rating: number;
          reviewed_at: string;
          scheduled_days: number;
          stability: number | null;
          state_after: string;
          state_before: string;
          user_id: string;
        };
        Insert: {
          card_id: string;
          client_id?: string | null;
          difficulty?: number | null;
          elapsed_days?: number;
          id?: string;
          rating: number;
          reviewed_at?: string;
          scheduled_days?: number;
          stability?: number | null;
          state_after: string;
          state_before: string;
          user_id: string;
        };
        Update: {
          card_id?: string;
          client_id?: string | null;
          difficulty?: number | null;
          elapsed_days?: number;
          id?: string;
          rating?: number;
          reviewed_at?: string;
          scheduled_days?: number;
          stability?: number | null;
          state_after?: string;
          state_before?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'flashcard_reviews_card_owner_fkey';
            columns: ['card_id', 'user_id'];
            isOneToOne: false;
            referencedRelation: 'flashcards';
            referencedColumns: ['id', 'user_id'];
          },
        ];
      };
      flashcards: {
        Row: {
          back: string;
          client_id: string | null;
          created_at: string;
          deck_id: string;
          deleted_at: string | null;
          difficulty: number | null;
          due_at: string | null;
          front: string;
          id: string;
          kind: string;
          lapses: number;
          last_reviewed_at: string | null;
          learning_steps: number;
          reps: number;
          scheduled_days: number;
          server_updated_at: string;
          stability: number | null;
          state: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          back?: string;
          client_id?: string | null;
          created_at?: string;
          deck_id: string;
          deleted_at?: string | null;
          difficulty?: number | null;
          due_at?: string | null;
          front?: string;
          id?: string;
          kind?: string;
          lapses?: number;
          last_reviewed_at?: string | null;
          learning_steps?: number;
          reps?: number;
          scheduled_days?: number;
          server_updated_at?: string;
          stability?: number | null;
          state?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          back?: string;
          client_id?: string | null;
          created_at?: string;
          deck_id?: string;
          deleted_at?: string | null;
          difficulty?: number | null;
          due_at?: string | null;
          front?: string;
          id?: string;
          kind?: string;
          lapses?: number;
          last_reviewed_at?: string | null;
          learning_steps?: number;
          reps?: number;
          scheduled_days?: number;
          server_updated_at?: string;
          stability?: number | null;
          state?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'flashcards_deck_owner_fkey';
            columns: ['deck_id', 'user_id'];
            isOneToOne: false;
            referencedRelation: 'flashcard_decks';
            referencedColumns: ['id', 'user_id'];
          },
        ];
      };
      follows: {
        Row: {
          created_at: string;
          followee_id: string;
          follower_id: string;
        };
        Insert: {
          created_at?: string;
          followee_id: string;
          follower_id: string;
        };
        Update: {
          created_at?: string;
          followee_id?: string;
          follower_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'follows_followee_id_fkey';
            columns: ['followee_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'follows_follower_id_fkey';
            columns: ['follower_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      habit_logs: {
        Row: {
          client_id: string | null;
          completed: boolean;
          completed_at: string | null;
          date: string;
          deleted_at: string | null;
          habit_id: string;
          id: string;
          log_kind: string;
          note: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          client_id?: string | null;
          completed?: boolean;
          completed_at?: string | null;
          date: string;
          deleted_at?: string | null;
          habit_id: string;
          id?: string;
          log_kind?: string;
          note?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          client_id?: string | null;
          completed?: boolean;
          completed_at?: string | null;
          date?: string;
          deleted_at?: string | null;
          habit_id?: string;
          id?: string;
          log_kind?: string;
          note?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'habit_logs_habit_id_fkey';
            columns: ['habit_id'];
            isOneToOne: false;
            referencedRelation: 'habits';
            referencedColumns: ['id'];
          },
        ];
      };
      habits: {
        Row: {
          archived: boolean;
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          frequency: string;
          id: string;
          name: string;
          reminder_time: string | null;
          target: number | null;
          target_period: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          archived?: boolean;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          frequency?: string;
          id?: string;
          name: string;
          reminder_time?: string | null;
          target?: number | null;
          target_period?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          archived?: boolean;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          frequency?: string;
          id?: string;
          name?: string;
          reminder_time?: string | null;
          target?: number | null;
          target_period?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      home_services: {
        Row: {
          added_at: string;
          position: number;
          service_key: string;
          user_id: string;
        };
        Insert: {
          added_at?: string;
          position: number;
          service_key: string;
          user_id: string;
        };
        Update: {
          added_at?: string;
          position?: number;
          service_key?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_oauth_auth_codes: {
        Row: {
          challenge_method: string;
          client_id: string;
          code_challenge: string;
          code_hash: string;
          created_at: string;
          expires_at: string;
          id: string;
          redirect_uri: string;
          scope: Json;
          session_enc: string | null;
          used_at: string | null;
          user_id: string;
        };
        Insert: {
          challenge_method?: string;
          client_id: string;
          code_challenge: string;
          code_hash: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          redirect_uri: string;
          scope?: Json;
          session_enc?: string | null;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          challenge_method?: string;
          client_id?: string;
          code_challenge?: string;
          code_hash?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          redirect_uri?: string;
          scope?: Json;
          session_enc?: string | null;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_catalog_servers: {
        Row: {
          api_key_header: string | null;
          api_key_prefix: string | null;
          auth_mode: string;
          blocked_at: string | null;
          blocked_reason: string | null;
          connectable: boolean | null;
          connectable_reason: string | null;
          deleted_at: string | null;
          description: string | null;
          description_ar: string | null;
          featured_rank: number | null;
          fetched_at: string;
          icon_override: string | null;
          name_ar: string | null;
          probe_auth_mode: string | null;
          probe_icon_mime: string | null;
          probe_icon_url: string | null;
          probed_at: string | null;
          published_at: string | null;
          registry_icon_mime: string | null;
          registry_icon_url: string | null;
          registry_name: string;
          registry_updated_at: string | null;
          remote_override: string | null;
          remote_url: string;
          remotes: Json;
          search_text: string | null;
          status: string;
          title: string | null;
          title_override: string | null;
          transport: string;
          verification_withdrawn_at: string | null;
          verified_at: string | null;
          version: string | null;
        };
        Insert: {
          api_key_header?: string | null;
          api_key_prefix?: string | null;
          auth_mode?: string;
          blocked_at?: string | null;
          blocked_reason?: string | null;
          connectable?: boolean | null;
          connectable_reason?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          description_ar?: string | null;
          featured_rank?: number | null;
          fetched_at?: string;
          icon_override?: string | null;
          name_ar?: string | null;
          probe_auth_mode?: string | null;
          probe_icon_mime?: string | null;
          probe_icon_url?: string | null;
          probed_at?: string | null;
          published_at?: string | null;
          registry_icon_mime?: string | null;
          registry_icon_url?: string | null;
          registry_name: string;
          registry_updated_at?: string | null;
          remote_override?: string | null;
          remote_url: string;
          remotes?: Json;
          status?: string;
          title?: string | null;
          title_override?: string | null;
          transport?: string;
          verification_withdrawn_at?: string | null;
          verified_at?: string | null;
          version?: string | null;
        };
        Update: {
          api_key_header?: string | null;
          api_key_prefix?: string | null;
          auth_mode?: string;
          blocked_at?: string | null;
          blocked_reason?: string | null;
          connectable?: boolean | null;
          connectable_reason?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          description_ar?: string | null;
          featured_rank?: number | null;
          fetched_at?: string;
          icon_override?: string | null;
          name_ar?: string | null;
          probe_auth_mode?: string | null;
          probe_icon_mime?: string | null;
          probe_icon_url?: string | null;
          probed_at?: string | null;
          published_at?: string | null;
          registry_icon_mime?: string | null;
          registry_icon_url?: string | null;
          registry_name?: string;
          registry_updated_at?: string | null;
          remote_override?: string | null;
          remote_url?: string;
          remotes?: Json;
          status?: string;
          title?: string | null;
          title_override?: string | null;
          transport?: string;
          verification_withdrawn_at?: string | null;
          verified_at?: string | null;
          version?: string | null;
        };
        Relationships: [];
      };
      mcp_catalog_probe_queue: {
        Row: {
          attempts: number;
          created_at: string;
          last_outcome: string | null;
          last_probed_at: string | null;
          last_skip_reason: string | null;
          lease_expires_at: string | null;
          lease_token: string | null;
          next_probe_at: string;
          registry_name: string;
          state: string;
          updated_at: string;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          last_outcome?: string | null;
          last_probed_at?: string | null;
          last_skip_reason?: string | null;
          lease_expires_at?: string | null;
          lease_token?: string | null;
          next_probe_at?: string;
          registry_name: string;
          state?: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          last_outcome?: string | null;
          last_probed_at?: string | null;
          last_skip_reason?: string | null;
          lease_expires_at?: string | null;
          lease_token?: string | null;
          next_probe_at?: string;
          registry_name?: string;
          state?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      mcp_catalog_probe_queue_daily: {
        Row: {
          arrivals: number;
          backlog: number;
          captured_at: string;
          day: string;
          drained: number;
          oldest_eligible_at: string | null;
          store_visible: number;
          unverified: number;
        };
        Insert: {
          arrivals?: number;
          backlog?: number;
          captured_at?: string;
          day: string;
          drained?: number;
          oldest_eligible_at?: string | null;
          store_visible?: number;
          unverified?: number;
        };
        Update: {
          arrivals?: number;
          backlog?: number;
          captured_at?: string;
          day?: string;
          drained?: number;
          oldest_eligible_at?: string | null;
          store_visible?: number;
          unverified?: number;
        };
        Relationships: [];
      };
      mcp_catalog_sync_state: {
        Row: {
          cursor: string | null;
          id: string;
          last_error: string | null;
          last_run_at: string | null;
          last_run_completed: boolean;
          last_run_pages: number | null;
          last_run_rows: number;
          pass_completed_at: string | null;
          pass_rows: number;
          pass_started_at: string | null;
        };
        Insert: {
          cursor?: string | null;
          id: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_run_completed?: boolean;
          last_run_pages?: number | null;
          last_run_rows?: number;
          pass_completed_at?: string | null;
          pass_rows?: number;
          pass_started_at?: string | null;
        };
        Update: {
          cursor?: string | null;
          id?: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_run_completed?: boolean;
          last_run_pages?: number | null;
          last_run_rows?: number;
          pass_completed_at?: string | null;
          pass_rows?: number;
          pass_started_at?: string | null;
        };
        Relationships: [];
      };
      mcp_catalog_sync_seen: {
        Row: {
          registry_name: string;
          seen_at: string;
        };
        Insert: {
          registry_name: string;
          seen_at?: string;
        };
        Update: {
          registry_name?: string;
          seen_at?: string;
        };
        Relationships: [];
      };
      mcp_catalog_verification_events: {
        Row: {
          action: string;
          actor: string;
          created_at: string;
          evidence: Json;
          id: number;
          registry_name: string;
          source: string;
        };
        Insert: {
          action: string;
          actor: string;
          created_at?: string;
          evidence?: Json;
          id?: never;
          registry_name: string;
          source: string;
        };
        Update: {
          action?: string;
          actor?: string;
          created_at?: string;
          evidence?: Json;
          id?: never;
          registry_name?: string;
          source?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'mcp_catalog_verification_events_registry_name_fkey';
            columns: ['registry_name'];
            isOneToOne: false;
            referencedRelation: 'mcp_catalog_servers';
            referencedColumns: ['registry_name'];
          },
        ];
      };
      mcp_connect_attempts: {
        Row: {
          code_verifier_enc: string;
          created_at: string;
          expires_at: string;
          redirect_uri: string;
          registry_name: string;
          server_url: string;
          state_hash: string;
          user_id: string;
        };
        Insert: {
          code_verifier_enc: string;
          created_at?: string;
          expires_at: string;
          redirect_uri: string;
          registry_name: string;
          server_url: string;
          state_hash: string;
          user_id: string;
        };
        Update: {
          code_verifier_enc?: string;
          created_at?: string;
          expires_at?: string;
          redirect_uri?: string;
          registry_name?: string;
          server_url?: string;
          state_hash?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_connection_credentials: {
        Row: {
          access_token_enc: string | null;
          api_key_enc: string | null;
          api_key_header: string | null;
          api_key_prefix: string | null;
          authorization_server: string | null;
          client_id: string | null;
          client_secret_enc: string | null;
          connection_id: string;
          expires_at: string | null;
          issued_at: string;
          metadata: Json | null;
          refresh_claimed_at: string | null;
          refresh_token_enc: string | null;
          registration_kind: string | null;
          scope: string | null;
          token_endpoint: string | null;
        };
        Insert: {
          access_token_enc?: string | null;
          api_key_enc?: string | null;
          api_key_header?: string | null;
          api_key_prefix?: string | null;
          authorization_server?: string | null;
          client_id?: string | null;
          client_secret_enc?: string | null;
          connection_id: string;
          expires_at?: string | null;
          issued_at?: string;
          metadata?: Json | null;
          refresh_claimed_at?: string | null;
          refresh_token_enc?: string | null;
          registration_kind?: string | null;
          scope?: string | null;
          token_endpoint?: string | null;
        };
        Update: {
          access_token_enc?: string | null;
          api_key_enc?: string | null;
          api_key_header?: string | null;
          api_key_prefix?: string | null;
          authorization_server?: string | null;
          client_id?: string | null;
          client_secret_enc?: string | null;
          connection_id?: string;
          expires_at?: string | null;
          issued_at?: string;
          metadata?: Json | null;
          refresh_claimed_at?: string | null;
          refresh_token_enc?: string | null;
          registration_kind?: string | null;
          scope?: string | null;
          token_endpoint?: string | null;
        };
        Relationships: [];
      };
      mcp_connection_tool_embeddings_1024: {
        Row: {
          connection_id: string;
          created_at: string;
          embedding: string;
          model: string;
          source_hash: string;
          tool_name: string;
          updated_at: string;
        };
        Insert: {
          connection_id: string;
          created_at?: string;
          embedding: string;
          model: string;
          source_hash: string;
          tool_name: string;
          updated_at?: string;
        };
        Update: {
          connection_id?: string;
          created_at?: string;
          embedding?: string;
          model?: string;
          source_hash?: string;
          tool_name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'mcp_connection_tool_embeddings_1024_tool';
            columns: ['connection_id', 'tool_name'];
            isOneToOne: false;
            referencedRelation: 'mcp_connection_tools';
            referencedColumns: ['connection_id', 'tool_name'];
          },
        ];
      };
      mcp_connection_tools: {
        Row: {
          connection_id: string;
          description: string | null;
          enabled: boolean;
          input_schema: Json | null;
          last_seen_at: string;
          read_only: boolean;
          tool_name: string;
        };
        Insert: {
          connection_id: string;
          description?: string | null;
          enabled?: boolean;
          input_schema?: Json | null;
          last_seen_at?: string;
          read_only?: boolean;
          tool_name: string;
        };
        Update: {
          connection_id?: string;
          description?: string | null;
          enabled?: boolean;
          input_schema?: Json | null;
          last_seen_at?: string;
          read_only?: boolean;
          tool_name?: string;
        };
        Relationships: [];
      };
      mcp_connections: {
        Row: {
          auth_mode: string;
          connected_at: string;
          display_name: string | null;
          enabled: boolean;
          id: string;
          last_error: string | null;
          last_synced_at: string | null;
          last_used_at: string | null;
          permission_level: string;
          registry_name: string;
          server_url: string;
          status: string;
          tool_count: number;
          user_id: string;
        };
        Insert: {
          auth_mode?: string;
          connected_at?: string;
          display_name?: string | null;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          last_used_at?: string | null;
          permission_level?: string;
          registry_name: string;
          server_url: string;
          status?: string;
          tool_count?: number;
          user_id: string;
        };
        Update: {
          auth_mode?: string;
          connected_at?: string;
          display_name?: string | null;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          last_used_at?: string | null;
          permission_level?: string;
          registry_name?: string;
          server_url?: string;
          status?: string;
          tool_count?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_oauth_client_registrations: {
        Row: {
          authorization_server: string;
          client_id: string;
          client_secret_enc: string | null;
          id: string;
          redirect_uri: string;
          registered_at: string;
          registration_kind: string;
          scope: string;
        };
        Insert: {
          authorization_server: string;
          client_id: string;
          client_secret_enc?: string | null;
          id?: string;
          redirect_uri: string;
          registered_at?: string;
          registration_kind?: string;
          scope?: string;
        };
        Update: {
          authorization_server?: string;
          client_id?: string;
          client_secret_enc?: string | null;
          id?: string;
          redirect_uri?: string;
          registered_at?: string;
          registration_kind?: string;
          scope?: string;
        };
        Relationships: [];
      };
      mcp_oauth_clients: {
        Row: {
          client_id: string;
          client_name: string | null;
          client_secret_hash: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          redirect_uris: Json;
          registration_token_hash: string | null;
          scopes: Json;
        };
        Insert: {
          client_id: string;
          client_name?: string | null;
          client_secret_hash?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          redirect_uris?: Json;
          registration_token_hash?: string | null;
          scopes?: Json;
        };
        Update: {
          client_id?: string;
          client_name?: string | null;
          client_secret_hash?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          redirect_uris?: Json;
          registration_token_hash?: string | null;
          scopes?: Json;
        };
        Relationships: [];
      };
      mcp_oauth_tokens: {
        Row: {
          client_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          kind: string;
          last_used_at: string | null;
          refresh_token_hash: string | null;
          revoked_at: string | null;
          scope: Json;
          session_enc: string | null;
          token_hash: string;
          user_id: string;
        };
        Insert: {
          client_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          kind: string;
          last_used_at?: string | null;
          refresh_token_hash?: string | null;
          revoked_at?: string | null;
          scope?: Json;
          session_enc?: string | null;
          token_hash: string;
          user_id: string;
        };
        Update: {
          client_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          kind?: string;
          last_used_at?: string | null;
          refresh_token_hash?: string | null;
          revoked_at?: string | null;
          scope?: Json;
          session_enc?: string | null;
          token_hash?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      news_digests: {
        Row: {
          created_at: string;
          digest_date: string;
          id: string;
          lede: string;
          model: string;
          published_at: string;
          run_url: string | null;
          story_count: number;
          title: string;
        };
        Insert: {
          created_at?: string;
          digest_date: string;
          id?: string;
          lede: string;
          model: string;
          published_at?: string;
          run_url?: string | null;
          story_count?: number;
          title: string;
        };
        Update: {
          created_at?: string;
          digest_date?: string;
          id?: string;
          lede?: string;
          model?: string;
          published_at?: string;
          run_url?: string | null;
          story_count?: number;
          title?: string;
        };
        Relationships: [];
      };
      news_personal_digest_turns: {
        Row: {
          attempts: number;
          claimed_at: string;
          completed_at: string | null;
          digest_date: string;
          id: string;
          last_error: string | null;
          state: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          attempts?: number;
          claimed_at?: string;
          completed_at?: string | null;
          digest_date: string;
          id?: string;
          last_error?: string | null;
          state?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          claimed_at?: string;
          completed_at?: string | null;
          digest_date?: string;
          id?: string;
          last_error?: string | null;
          state?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      news_source_preferences: {
        Row: {
          last_personal_digest_at: string | null;
          personal_enabled: boolean;
          source_ids: string[];
          updated_at: string;
          user_id: string;
        };
        Insert: {
          last_personal_digest_at?: string | null;
          personal_enabled?: boolean;
          source_ids?: string[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          last_personal_digest_at?: string | null;
          personal_enabled?: boolean;
          source_ids?: string[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      news_source_requests: {
        Row: {
          attempts: number;
          created_at: string;
          failure: string | null;
          failure_detail: string | null;
          id: string;
          kind: string | null;
          name: string;
          note: string | null;
          resolved_at: string | null;
          resolved_url: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          source_id: string | null;
          status: string;
          tier: number | null;
          url: string;
          user_id: string;
          user_source_id: string | null;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          failure?: string | null;
          failure_detail?: string | null;
          id?: string;
          kind?: string | null;
          name: string;
          note?: string | null;
          resolved_at?: string | null;
          resolved_url?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          source_id?: string | null;
          status?: string;
          tier?: number | null;
          url: string;
          user_id: string;
          user_source_id?: string | null;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          failure?: string | null;
          failure_detail?: string | null;
          id?: string;
          kind?: string | null;
          name?: string;
          note?: string | null;
          resolved_at?: string | null;
          resolved_url?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          source_id?: string | null;
          status?: string;
          tier?: number | null;
          url?: string;
          user_id?: string;
          user_source_id?: string | null;
        };
        Relationships: [];
      };
      news_sources: {
        Row: {
          approved_at: string;
          approved_by: string | null;
          created_at: string;
          enabled: boolean;
          fresh_hours: number | null;
          id: string;
          kind: string;
          name: string;
          request_id: string | null;
          tier: number;
          url: string;
        };
        Insert: {
          approved_at?: string;
          approved_by?: string | null;
          created_at?: string;
          enabled?: boolean;
          fresh_hours?: number | null;
          id: string;
          kind?: string;
          name: string;
          request_id?: string | null;
          tier?: number;
          url: string;
        };
        Update: {
          approved_at?: string;
          approved_by?: string | null;
          created_at?: string;
          enabled?: boolean;
          fresh_hours?: number | null;
          id?: string;
          kind?: string;
          name?: string;
          request_id?: string | null;
          tier?: number;
          url?: string;
        };
        Relationships: [];
      };
      news_user_digests: {
        Row: {
          created_at: string;
          digest_date: string;
          id: string;
          lede: string;
          model: string;
          published_at: string;
          run_url: string | null;
          story_count: number;
          title: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          digest_date: string;
          id?: string;
          lede: string;
          model: string;
          published_at?: string;
          run_url?: string | null;
          story_count?: number;
          title: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          digest_date?: string;
          id?: string;
          lede?: string;
          model?: string;
          published_at?: string;
          run_url?: string | null;
          story_count?: number;
          title?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      news_user_sources: {
        Row: {
          created_at: string;
          failure_count: number;
          fresh_hours: number | null;
          id: string;
          kind: string;
          last_checked_at: string | null;
          last_error: string | null;
          name: string;
          request_id: string | null;
          status: string;
          tier: number;
          updated_at: string;
          url: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          failure_count?: number;
          fresh_hours?: number | null;
          id?: string;
          kind?: string;
          last_checked_at?: string | null;
          last_error?: string | null;
          name: string;
          request_id?: string | null;
          status?: string;
          tier?: number;
          updated_at?: string;
          url: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          failure_count?: number;
          fresh_hours?: number | null;
          id?: string;
          kind?: string;
          last_checked_at?: string | null;
          last_error?: string | null;
          name?: string;
          request_id?: string | null;
          status?: string;
          tier?: number;
          updated_at?: string;
          url?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      news_user_stories: {
        Row: {
          created_at: string;
          digest_id: string;
          headline_ar: string;
          id: string;
          position: number;
          source_id: string;
          source_name: string;
          source_published_at: string | null;
          source_url: string;
          summary_ar: string;
          why_it_matters_ar: string | null;
        };
        Insert: {
          created_at?: string;
          digest_id: string;
          headline_ar: string;
          id?: string;
          position: number;
          source_id: string;
          source_name: string;
          source_published_at?: string | null;
          source_url: string;
          summary_ar: string;
          why_it_matters_ar?: string | null;
        };
        Update: {
          created_at?: string;
          digest_id?: string;
          headline_ar?: string;
          id?: string;
          position?: number;
          source_id?: string;
          source_name?: string;
          source_published_at?: string | null;
          source_url?: string;
          summary_ar?: string;
          why_it_matters_ar?: string | null;
        };
        Relationships: [];
      };
      news_stories: {
        Row: {
          created_at: string;
          digest_id: string;
          headline_ar: string;
          id: string;
          position: number;
          source_id: string;
          source_name: string;
          source_published_at: string | null;
          source_url: string;
          summary_ar: string;
          why_it_matters_ar: string | null;
        };
        Insert: {
          created_at?: string;
          digest_id: string;
          headline_ar: string;
          id?: string;
          position: number;
          source_id: string;
          source_name: string;
          source_published_at?: string | null;
          source_url: string;
          summary_ar: string;
          why_it_matters_ar?: string | null;
        };
        Update: {
          created_at?: string;
          digest_id?: string;
          headline_ar?: string;
          id?: string;
          position?: number;
          source_id?: string;
          source_name?: string;
          source_published_at?: string | null;
          source_url?: string;
          summary_ar?: string;
          why_it_matters_ar?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'news_stories_digest_id_fkey';
            columns: ['digest_id'];
            isOneToOne: false;
            referencedRelation: 'news_digests';
            referencedColumns: ['id'];
          },
        ];
      };
      notes: {
        Row: {
          body: string;
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          id: string;
          server_updated_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          body?: string;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          server_updated_at?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          body?: string;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          server_updated_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          body: string | null;
          created_at: string;
          id: string;
          is_read: boolean;
          metadata: Json | null;
          read_at: string | null;
          reminder_day: string | null;
          title: string;
          type: string;
          user_id: string;
        };
        Insert: {
          body?: string | null;
          created_at?: string;
          id?: string;
          is_read?: boolean;
          metadata?: Json | null;
          read_at?: string | null;
          reminder_day?: string | null;
          title: string;
          type: string;
          user_id: string;
        };
        Update: {
          body?: string | null;
          created_at?: string;
          id?: string;
          is_read?: boolean;
          metadata?: Json | null;
          read_at?: string | null;
          reminder_day?: string | null;
          title?: string;
          type?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      otp_codes: {
        Row: {
          attempts: number;
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          max_attempts: number;
          otp_hash: string;
          salt: string;
          verified_at: string | null;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          email: string;
          expires_at: string;
          id?: string;
          max_attempts?: number;
          otp_hash: string;
          salt: string;
          verified_at?: string | null;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          max_attempts?: number;
          otp_hash?: string;
          salt?: string;
          verified_at?: string | null;
        };
        Relationships: [];
      };
      password_reset_tokens: {
        Row: {
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          salt: string;
          token_hash: string;
          used_at: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          email: string;
          expires_at: string;
          id?: string;
          salt: string;
          token_hash: string;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          salt?: string;
          token_hash?: string;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      post_categories: {
        Row: {
          category_id: string;
          post_id: string;
        };
        Insert: {
          category_id: string;
          post_id: string;
        };
        Update: {
          category_id?: string;
          post_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'post_categories_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'community_categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_categories_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
        ];
      };
      post_comments: {
        Row: {
          author_id: string;
          body: string;
          created_at: string;
          deleted_at: string | null;
          deleted_by: string | null;
          deleted_reason: string | null;
          deleted_report_id: string | null;
          edited_at: string | null;
          id: string;
          post_id: string;
        };
        Insert: {
          author_id: string;
          body: string;
          created_at?: string;
          deleted_at?: string | null;
          deleted_by?: string | null;
          deleted_reason?: string | null;
          deleted_report_id?: string | null;
          edited_at?: string | null;
          id?: string;
          post_id: string;
        };
        Update: {
          author_id?: string;
          body?: string;
          created_at?: string;
          deleted_at?: string | null;
          deleted_by?: string | null;
          deleted_reason?: string | null;
          deleted_report_id?: string | null;
          edited_at?: string | null;
          id?: string;
          post_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'post_comments_author_id_fkey';
            columns: ['author_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_comments_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'following_feed';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_comments_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
        ];
      };
      post_comment_reports: {
        Row: {
          comment_id: string;
          created_at: string;
          id: string;
          post_id: string;
          reason: string;
          reporter_id: string;
          snapshot: Json;
          status: string;
        };
        Insert: {
          comment_id: string;
          created_at?: string;
          id?: string;
          post_id: string;
          reason: string;
          reporter_id: string;
          snapshot: Json;
          status?: string;
        };
        Update: {
          comment_id?: string;
          created_at?: string;
          id?: string;
          post_id?: string;
          reason?: string;
          reporter_id?: string;
          snapshot?: Json;
          status?: string;
        };
        Relationships: [];
      };
      post_likes: {
        Row: {
          created_at: string;
          post_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          post_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          post_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'post_likes_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'following_feed';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_likes_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_likes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      post_tags: {
        Row: {
          post_id: string;
          tag_id: string;
        };
        Insert: {
          post_id: string;
          tag_id: string;
        };
        Update: {
          post_id?: string;
          tag_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'post_tags_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_tags_tag_id_fkey';
            columns: ['tag_id'];
            isOneToOne: false;
            referencedRelation: 'community_tags';
            referencedColumns: ['id'];
          },
        ];
      };
      plan_activations: {
        Row: {
          activated_at: string;
          activated_by: string | null;
          amount_cents: number;
          currency: string;
          expires_at: string;
          id: string;
          method: string;
          note: string | null;
          plan: string;
          user_id: string;
        };
        Insert: {
          activated_at?: string;
          activated_by?: string | null;
          amount_cents?: number;
          currency?: string;
          expires_at: string;
          id?: string;
          method?: string;
          note?: string | null;
          plan?: string;
          user_id: string;
        };
        Update: {
          activated_at?: string;
          activated_by?: string | null;
          amount_cents?: number;
          currency?: string;
          expires_at?: string;
          id?: string;
          method?: string;
          note?: string | null;
          plan?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'plan_activations_activated_by_fkey';
            columns: ['activated_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'plan_activations_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      plan_limits: {
        Row: {
          free_cap: number;
          key: string;
          label_ar: string;
          pro_cap: number;
          sort_order: number;
          updated_at: string;
          visitor_cap: number;
        };
        Insert: {
          free_cap: number;
          key: string;
          label_ar: string;
          pro_cap: number;
          sort_order?: number;
          updated_at?: string;
          visitor_cap?: number;
        };
        Update: {
          free_cap?: number;
          key?: string;
          label_ar?: string;
          pro_cap?: number;
          sort_order?: number;
          updated_at?: string;
          visitor_cap?: number;
        };
        Relationships: [];
      };
      plan_quotas: {
        Row: {
          free_cap: number;
          key: string;
          label_ar: string;
          pro_cap: number;
          sort_order: number;
          updated_at: string;
          visitor_cap: number;
        };
        Insert: {
          free_cap: number;
          key: string;
          label_ar: string;
          pro_cap: number;
          sort_order?: number;
          updated_at?: string;
          visitor_cap: number;
        };
        Update: {
          free_cap?: number;
          key?: string;
          label_ar?: string;
          pro_cap?: number;
          sort_order?: number;
          updated_at?: string;
          visitor_cap?: number;
        };
        Relationships: [];
      };
      plan_settings: {
        Row: {
          currency: string;
          duration_days: number;
          id: boolean;
          price_cents: number;
          updated_at: string;
        };
        Insert: {
          currency?: string;
          duration_days?: number;
          id?: boolean;
          price_cents?: number;
          updated_at?: string;
        };
        Update: {
          currency?: string;
          duration_days?: number;
          id?: boolean;
          price_cents?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      posts: {
        Row: {
          author_id: string;
          client_id: string | null;
          community_visible: boolean;
          content: string | null;
          cover_image: string | null;
          created_at: string;
          deleted_at: string | null;
          featured: boolean;
          id: string;
          meta_desc: string | null;
          meta_title: string | null;
          publish_at: string | null;
          published_at: string | null;
          reading_time_minutes: number;
          server_updated_at: string;
          slug: string;
          source_kind: string | null;
          source_ref: string | null;
          status: Database['public']['Enums']['post_status'];
          updated_at: string;
          view_count: number;
        };
        Insert: {
          author_id: string;
          client_id?: string | null;
          community_visible?: boolean;
          content?: string | null;
          cover_image?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          featured?: boolean;
          id?: string;
          meta_desc?: string | null;
          meta_title?: string | null;
          publish_at?: string | null;
          published_at?: string | null;
          reading_time_minutes?: number;
          server_updated_at?: string;
          slug: string;
          source_kind?: string | null;
          source_ref?: string | null;
          status?: Database['public']['Enums']['post_status'];
          updated_at?: string;
          view_count?: number;
        };
        Update: {
          author_id?: string;
          client_id?: string | null;
          community_visible?: boolean;
          content?: string | null;
          cover_image?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          featured?: boolean;
          id?: string;
          meta_desc?: string | null;
          meta_title?: string | null;
          publish_at?: string | null;
          published_at?: string | null;
          reading_time_minutes?: number;
          server_updated_at?: string;
          slug?: string;
          source_kind?: string | null;
          source_ref?: string | null;
          status?: Database['public']['Enums']['post_status'];
          updated_at?: string;
          view_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'posts_author_id_fkey';
            columns: ['author_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      project_requests: {
        Row: {
          budget_range: string | null;
          client_id: string | null;
          created_at: string;
          description: string;
          edited_at: string | null;
          email: string | null;
          existing_url: string | null;
          full_name: string;
          id: string;
          notes: string | null;
          phone_whatsapp: string;
          project_type: string;
          reference_code: string;
          status: string;
          timeline: string | null;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          budget_range?: string | null;
          client_id?: string | null;
          created_at?: string;
          description: string;
          edited_at?: string | null;
          email?: string | null;
          existing_url?: string | null;
          full_name: string;
          id?: string;
          notes?: string | null;
          phone_whatsapp: string;
          project_type: string;
          reference_code: string;
          status?: string;
          timeline?: string | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          budget_range?: string | null;
          client_id?: string | null;
          created_at?: string;
          description?: string;
          edited_at?: string | null;
          email?: string | null;
          existing_url?: string | null;
          full_name?: string;
          id?: string;
          notes?: string | null;
          phone_whatsapp?: string;
          project_type?: string;
          reference_code?: string;
          status?: string;
          timeline?: string | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          p256dh: string;
          updated_at: string;
          user_agent: string | null;
          user_id: string;
        };
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          p256dh: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          p256dh?: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      quran_bookmarks: {
        Row: {
          ayah: number;
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          id: string;
          server_updated_at: string;
          surah: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          ayah: number;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          server_updated_at?: string;
          surah: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          ayah?: number;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          server_updated_at?: string;
          surah?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      quran_reading_positions: {
        Row: {
          ayah: number;
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          id: string;
          server_updated_at: string;
          surah: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          ayah: number;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          server_updated_at?: string;
          surah: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          ayah?: number;
          client_id?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          server_updated_at?: string;
          surah?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      rate_snapshots: {
        Row: {
          base_currency: string;
          created_at: string;
          fetched_at: string;
          id: string;
          metals: Json;
          official_rates: Json;
          parallel_rates: Json;
          provider_quote_date: string;
          rates: Json;
        };
        Insert: {
          base_currency?: string;
          created_at?: string;
          fetched_at?: string;
          id?: string;
          metals?: Json;
          official_rates?: Json;
          parallel_rates?: Json;
          provider_quote_date: string;
          rates?: Json;
        };
        Update: {
          base_currency?: string;
          created_at?: string;
          fetched_at?: string;
          id?: string;
          metals?: Json;
          official_rates?: Json;
          parallel_rates?: Json;
          provider_quote_date?: string;
          rates?: Json;
        };
        Relationships: [];
      };
      rate_sync_runs: {
        Row: {
          currency_count: number;
          error: string | null;
          finished_at: string | null;
          id: string;
          metal_count: number;
          provider: string;
          provider_quote_date: string | null;
          snapshot_id: string | null;
          started_at: string;
          status: string;
        };
        Insert: {
          currency_count?: number;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          metal_count?: number;
          provider?: string;
          provider_quote_date?: string | null;
          snapshot_id?: string | null;
          started_at?: string;
          status?: string;
        };
        Update: {
          currency_count?: number;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          metal_count?: number;
          provider?: string;
          provider_quote_date?: string | null;
          snapshot_id?: string | null;
          started_at?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'rate_sync_runs_snapshot_id_fkey';
            columns: ['snapshot_id'];
            isOneToOne: false;
            referencedRelation: 'rate_snapshots';
            referencedColumns: ['id'];
          },
        ];
      };
      recurring_expenses: {
        Row: {
          active: boolean;
          amount: number;
          category_id: string;
          client_id: string | null;
          created_at: string;
          day_of_month: number;
          deleted_at: string | null;
          description: string | null;
          id: string;
          start_month: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          active?: boolean;
          amount: number;
          category_id: string;
          client_id?: string | null;
          created_at?: string;
          day_of_month: number;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          start_month: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          active?: boolean;
          amount?: number;
          category_id?: string;
          client_id?: string | null;
          created_at?: string;
          day_of_month?: number;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          start_month?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'recurring_expenses_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          },
        ];
      };
      retainers: {
        Row: {
          client_id: string | null;
          company: string | null;
          created_at: string;
          current_projects: string;
          edited_at: string | null;
          email: string | null;
          full_name: string;
          id: string;
          monthly_fee_usd: number;
          needs: string;
          notes: string | null;
          paid_through: string | null;
          phone_whatsapp: string;
          preferred_start: string | null;
          reference_code: string;
          status: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          client_id?: string | null;
          company?: string | null;
          created_at?: string;
          current_projects: string;
          edited_at?: string | null;
          email?: string | null;
          full_name: string;
          id?: string;
          monthly_fee_usd?: number;
          needs: string;
          notes?: string | null;
          paid_through?: string | null;
          phone_whatsapp: string;
          preferred_start?: string | null;
          reference_code: string;
          status?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          client_id?: string | null;
          company?: string | null;
          created_at?: string;
          current_projects?: string;
          edited_at?: string | null;
          email?: string | null;
          full_name?: string;
          id?: string;
          monthly_fee_usd?: number;
          needs?: string;
          notes?: string | null;
          paid_through?: string | null;
          phone_whatsapp?: string;
          preferred_start?: string | null;
          reference_code?: string;
          status?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      scheduled_job_expectation: {
        Row: {
          expected_interval: string;
          jobid: number;
          owner: string | null;
        };
        Insert: {
          expected_interval: string;
          jobid: number;
          owner?: string | null;
        };
        Update: {
          expected_interval?: string;
          jobid?: number;
          owner?: string | null;
        };
        Relationships: [];
      };
      short_links: {
        Row: {
          client_id: string | null;
          code: string;
          created_at: string;
          deleted_at: string | null;
          expires_at: string | null;
          ip_hash: string | null;
          is_blocked: boolean;
          original_url: string;
          password_hash: string | null;
          server_updated_at: string;
          updated_at: string;
          user_id: string | null;
          visitor_key: string | null;
        };
        Insert: {
          client_id?: string | null;
          code: string;
          created_at?: string;
          deleted_at?: string | null;
          expires_at?: string | null;
          ip_hash?: string | null;
          is_blocked?: boolean;
          original_url: string;
          password_hash?: string | null;
          server_updated_at?: string;
          updated_at?: string;
          user_id?: string | null;
          visitor_key?: string | null;
        };
        Update: {
          client_id?: string | null;
          code?: string;
          created_at?: string;
          deleted_at?: string | null;
          expires_at?: string | null;
          ip_hash?: string | null;
          is_blocked?: boolean;
          original_url?: string;
          password_hash?: string | null;
          server_updated_at?: string;
          updated_at?: string;
          user_id?: string | null;
          visitor_key?: string | null;
        };
        Relationships: [];
      };
      subscription_requests: {
        Row: {
          client_id: string | null;
          created_at: string;
          full_name: string;
          id: string;
          notes: string | null;
          phone_whatsapp: string;
          plan: string;
          reference_code: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          client_id?: string | null;
          created_at?: string;
          full_name: string;
          id?: string;
          notes?: string | null;
          phone_whatsapp: string;
          plan?: string;
          reference_code: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          client_id?: string | null;
          created_at?: string;
          full_name?: string;
          id?: string;
          notes?: string | null;
          phone_whatsapp?: string;
          plan?: string;
          reference_code?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      training_applications: {
        Row: {
          client_id: string | null;
          cohort_id: string | null;
          course_slug: string;
          created_at: string;
          edited_at: string | null;
          full_name: string;
          goal: string | null;
          id: string;
          notes: string | null;
          phone_whatsapp: string;
          reference_code: string;
          status: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          client_id?: string | null;
          cohort_id?: string | null;
          course_slug: string;
          created_at?: string;
          edited_at?: string | null;
          full_name: string;
          goal?: string | null;
          id?: string;
          notes?: string | null;
          phone_whatsapp: string;
          reference_code: string;
          status?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          client_id?: string | null;
          cohort_id?: string | null;
          course_slug?: string;
          created_at?: string;
          edited_at?: string | null;
          full_name?: string;
          goal?: string | null;
          id?: string;
          notes?: string | null;
          phone_whatsapp?: string;
          reference_code?: string;
          status?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'training_applications_cohort_id_fkey';
            columns: ['cohort_id'];
            isOneToOne: false;
            referencedRelation: 'training_cohorts';
            referencedColumns: ['id'];
          },
        ];
      };
      training_cohorts: {
        Row: {
          capacity: number;
          course_slug: string;
          created_at: string;
          id: string;
          label: string;
          seats_taken: number;
          starts_at: string;
          status: string;
          updated_at: string;
        };
        Insert: {
          capacity: number;
          course_slug: string;
          created_at?: string;
          id?: string;
          label: string;
          seats_taken?: number;
          starts_at: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          capacity?: number;
          course_slug?: string;
          created_at?: string;
          id?: string;
          label?: string;
          seats_taken?: number;
          starts_at?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_plans: {
        Row: {
          expires_at: string | null;
          plan: string;
          updated_at: string;
          updated_by: string | null;
          user_id: string;
        };
        Insert: {
          expires_at?: string | null;
          plan?: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id: string;
        };
        Update: {
          expires_at?: string | null;
          plan?: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_plans_updated_by_fkey';
            columns: ['updated_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_plans_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      user_settings: {
        Row: {
          currency: string;
          date_calendar: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          currency?: string;
          date_calendar?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          currency?: string;
          date_calendar?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      users: {
        Row: {
          agent_tasks_paused: boolean;
          avatar_url: string | null;
          bio: string | null;
          created_at: string;
          email: string;
          gender: 'feminine' | 'masculine' | null;
          id: string;
          is_admin: boolean;
          is_hidden: boolean;
          last_seen_at: string | null;
          name: string | null;
          timezone: string;
          username: string;
          verified: boolean;
        };
        Insert: {
          agent_tasks_paused?: boolean;
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          email: string;
          gender?: 'feminine' | 'masculine' | null;
          id: string;
          is_admin?: boolean;
          is_hidden?: boolean;
          last_seen_at?: string | null;
          name?: string | null;
          timezone?: string;
          username: string;
          verified?: boolean;
        };
        Update: {
          agent_tasks_paused?: boolean;
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          email?: string;
          gender?: 'feminine' | 'masculine' | null;
          id?: string;
          is_admin?: boolean;
          is_hidden?: boolean;
          last_seen_at?: string | null;
          name?: string | null;
          timezone?: string;
          username?: string;
          verified?: boolean;
        };
        Relationships: [];
      };
      usage_limits: {
        Row: {
          free_cap: number;
          key: string;
          label_ar: string;
          pro_cap: number;
          secondary_free_cap: number | null;
          secondary_pro_cap: number | null;
          secondary_visitor_cap: number | null;
          secondary_window: string | null;
          sort_order: number;
          updated_at: string;
          visitor_cap: number;
          window: string;
        };
        Insert: {
          free_cap: number;
          key: string;
          label_ar: string;
          pro_cap: number;
          secondary_free_cap?: number | null;
          secondary_pro_cap?: number | null;
          secondary_visitor_cap?: number | null;
          secondary_window?: string | null;
          sort_order?: number;
          updated_at?: string;
          visitor_cap: number;
          window: string;
        };
        Update: {
          free_cap?: number;
          key?: string;
          label_ar?: string;
          pro_cap?: number;
          secondary_free_cap?: number | null;
          secondary_pro_cap?: number | null;
          secondary_visitor_cap?: number | null;
          secondary_window?: string | null;
          sort_order?: number;
          updated_at?: string;
          visitor_cap?: number;
          window?: string;
        };
        Relationships: [];
      };
      plan_turn_topups: {
        Row: {
          amount_cents: number;
          consumed: number;
          created_at: string;
          id: string;
          method: string;
          note: string | null;
          provider_event_id: string | null;
          turns: number;
          user_id: string;
        };
        Insert: {
          amount_cents: number;
          consumed?: number;
          created_at?: string;
          id?: string;
          method: string;
          note?: string | null;
          provider_event_id?: string | null;
          turns: number;
          user_id: string;
        };
        Update: {
          amount_cents?: number;
          consumed?: number;
          created_at?: string;
          id?: string;
          method?: string;
          note?: string | null;
          provider_event_id?: string | null;
          turns?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'plan_turn_topups_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      usage_events: {
        Row: {
          action_key: string;
          client_event_id: string | null;
          created_at: string;
          dedupe_key: string | null;
          id: string;
          ip_hash: string | null;
          topup: boolean;
          user_id: string | null;
          visitor_key: string | null;
        };
        Insert: {
          action_key: string;
          client_event_id?: string | null;
          created_at?: string;
          dedupe_key?: string | null;
          id?: string;
          ip_hash?: string | null;
          topup?: boolean;
          user_id?: string | null;
          visitor_key?: string | null;
        };
        Update: {
          action_key?: string;
          client_event_id?: string | null;
          created_at?: string;
          dedupe_key?: string | null;
          id?: string;
          ip_hash?: string | null;
          topup?: boolean;
          user_id?: string | null;
          visitor_key?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'usage_events_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      origin_samples: {
        Row: {
          day: string;
          errors_5xx: number;
          hour: number;
          id: string;
          memory_mb: number | null;
          p50_ms: number;
          p95_ms: number;
          recorded_at: string;
          requests: number;
          rps: number;
          window_seconds: number;
        };
        Insert: {
          day: string;
          errors_5xx: number;
          hour?: number;
          id?: string;
          memory_mb?: number | null;
          p50_ms: number;
          p95_ms: number;
          recorded_at?: string;
          requests: number;
          rps: number;
          window_seconds: number;
        };
        Update: {
          day?: string;
          errors_5xx?: number;
          hour?: number;
          id?: string;
          memory_mb?: number | null;
          p50_ms?: number;
          p95_ms?: number;
          recorded_at?: string;
          requests?: number;
          rps?: number;
          window_seconds?: number;
        };
        Relationships: [];
      };
      perf_samples: {
        Row: {
          cache_age_ms: number | null;
          cache_bytes: number | null;
          cache_entries: number | null;
          cache_hit: boolean | null;
          cls: number | null;
          cold: boolean | null;
          content_ms: number | null;
          id: string;
          inp_ms: number | null;
          kind: string;
          lcp_ms: number | null;
          local_origin: boolean | null;
          paint_ms: number | null;
          phase_boot_ms: number | null;
          phase_chunk_ms: number | null;
          phase_commit_ms: number | null;
          phase_load_ms: number | null;
          phase_store_ms: number | null;
          phase_webview_ms: number | null;
          platform: string | null;
          recorded_at: string;
          shell_ms: number | null;
          ttfb_ms: number | null;
          worker_start: number | null;
        };
        Insert: {
          cache_age_ms?: number | null;
          cache_bytes?: number | null;
          cache_entries?: number | null;
          cache_hit?: boolean | null;
          cls?: number | null;
          cold?: boolean | null;
          content_ms?: number | null;
          id?: string;
          inp_ms?: number | null;
          kind: string;
          lcp_ms?: number | null;
          local_origin?: boolean | null;
          paint_ms?: number | null;
          phase_boot_ms?: number | null;
          phase_chunk_ms?: number | null;
          phase_commit_ms?: number | null;
          phase_load_ms?: number | null;
          phase_store_ms?: number | null;
          phase_webview_ms?: number | null;
          platform?: string | null;
          recorded_at?: string;
          shell_ms?: number | null;
          ttfb_ms?: number | null;
          worker_start?: number | null;
        };
        Update: {
          cache_age_ms?: number | null;
          cache_bytes?: number | null;
          cache_entries?: number | null;
          cache_hit?: boolean | null;
          cls?: number | null;
          cold?: boolean | null;
          content_ms?: number | null;
          id?: string;
          inp_ms?: number | null;
          kind?: string;
          lcp_ms?: number | null;
          local_origin?: boolean | null;
          paint_ms?: number | null;
          phase_boot_ms?: number | null;
          phase_chunk_ms?: number | null;
          phase_commit_ms?: number | null;
          phase_load_ms?: number | null;
          phase_store_ms?: number | null;
          phase_webview_ms?: number | null;
          platform?: string | null;
          recorded_at?: string;
          shell_ms?: number | null;
          ttfb_ms?: number | null;
          worker_start?: number | null;
        };
        Relationships: [];
      };
      telegram_links: {
        Row: {
          chat_id: number;
          deliver_reminders: boolean;
          linked_at: string;
          telegram_user_id: number;
          user_id: string;
          username: string | null;
        };
        Insert: {
          chat_id: number;
          deliver_reminders?: boolean;
          linked_at?: string;
          telegram_user_id: number;
          user_id: string;
          username?: string | null;
        };
        Update: {
          chat_id?: number;
          deliver_reminders?: boolean;
          linked_at?: string;
          telegram_user_id?: number;
          user_id?: string;
          username?: string | null;
        };
        Relationships: [];
      };
      telegram_link_codes: {
        Row: {
          code_hash: string;
          consumed_at: string | null;
          created_at: string;
          expires_at: string;
          id: string;
          user_id: string;
        };
        Insert: {
          code_hash: string;
          consumed_at?: string | null;
          created_at?: string;
          expires_at: string;
          id?: string;
          user_id: string;
        };
        Update: {
          code_hash?: string;
          consumed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      telegram_updates: {
        Row: {
          answer_sent_at: string | null;
          body: string;
          chat_id: number;
          claimed_at: string | null;
          file_id: string | null;
          media_duration: number | null;
          media_kind: string | null;
          media_mime: string | null;
          message_id: number | null;
          processed_at: string | null;
          received_at: string;
          telegram_user_id: number;
          turn_id: string | null;
          update_id: number;
          username: string | null;
        };
        Insert: {
          answer_sent_at?: string | null;
          body: string;
          chat_id: number;
          claimed_at?: string | null;
          file_id?: string | null;
          media_duration?: number | null;
          media_kind?: string | null;
          media_mime?: string | null;
          message_id?: number | null;
          processed_at?: string | null;
          received_at?: string;
          telegram_user_id: number;
          turn_id?: string | null;
          update_id: number;
          username?: string | null;
        };
        Update: {
          answer_sent_at?: string | null;
          body?: string;
          chat_id?: number;
          claimed_at?: string | null;
          file_id?: string | null;
          media_duration?: number | null;
          media_kind?: string | null;
          media_mime?: string | null;
          message_id?: number | null;
          processed_at?: string | null;
          received_at?: string;
          telegram_user_id?: number;
          turn_id?: string | null;
          update_id?: number;
          username?: string | null;
        };
        Relationships: [];
      };
      telegram_member_callbacks: {
        Row: {
          callback_id: string;
          chat_id: number;
          claimed_at: string | null;
          data: string;
          message_id: number | null;
          processed_at: string | null;
          received_at: string;
          telegram_user_id: number;
        };
        Insert: {
          callback_id: string;
          chat_id: number;
          claimed_at?: string | null;
          data: string;
          message_id?: number | null;
          processed_at?: string | null;
          received_at?: string;
          telegram_user_id: number;
        };
        Update: {
          callback_id?: string;
          chat_id?: number;
          claimed_at?: string | null;
          data?: string;
          message_id?: number | null;
          processed_at?: string | null;
          received_at?: string;
          telegram_user_id?: number;
        };
        Relationships: [];
      };
      telegram_outbox: {
        Row: {
          attempts: number;
          body: string;
          chat_id: number;
          created_at: string;
          id: number;
          media: Json | null;
          next_attempt_at: string;
          reply_markup: Json | null;
          sent_at: string | null;
          status: string;
          telegram_message_id: number | null;
        };
        Insert: {
          attempts?: number;
          body: string;
          chat_id: number;
          created_at?: string;
          id?: number;
          media?: Json | null;
          next_attempt_at?: string;
          reply_markup?: Json | null;
          sent_at?: string | null;
          status?: string;
          telegram_message_id?: number | null;
        };
        Update: {
          attempts?: number;
          body?: string;
          chat_id?: number;
          created_at?: string;
          id?: number;
          media?: Json | null;
          next_attempt_at?: string;
          reply_markup?: Json | null;
          sent_at?: string | null;
          status?: string;
          telegram_message_id?: number | null;
        };
        Relationships: [];
      };
    };
    Views: {
      agent_embedding_pending: {
        Row: {
          body: string | null;
          source_id: string | null;
          source_kind: string | null;
          source_updated_at: string | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      agent_skill_outcomes: {
        Row: {
          answered_turns: number | null;
          declined_turns: number | null;
          failed_turns: number | null;
          loaded_turns: number | null;
          retried_turns: number | null;
          skill_id: string | null;
        };
        Relationships: [];
      };
      following_feed: {
        Row: {
          author_id: string;
          community_visible: boolean;
          content: string | null;
          cover_image: string | null;
          created_at: string;
          deleted_at: string | null;
          featured: boolean;
          id: string;
          meta_desc: string | null;
          meta_title: string | null;
          publish_at: string | null;
          published_at: string | null;
          reading_time_minutes: number;
          slug: string;
          status: Database['public']['Enums']['post_status'];
          updated_at: string;
          view_count: number;
        };
        Relationships: [];
      };
      news_personal_digest_queue: {
        Row: {
          attempts: number | null;
          claimed_at: string | null;
          completed_at: string | null;
          last_error: string | null;
          queue_rank: number | null;
          source_ids: string[] | null;
          state: string | null;
          updated_at: string | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      scan_history: {
        Row: {
          created_at: string;
          format: string;
          id: string;
          kind: string;
          label: string | null;
          last_seen_at: string;
          seen_count: number;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          format: string;
          id?: string;
          kind: string;
          label?: string | null;
          last_seen_at?: string;
          seen_count?: number;
          user_id: string;
        };
        Update: {
          created_at?: string;
          format?: string;
          id?: string;
          kind?: string;
          label?: string | null;
          last_seen_at?: string;
          seen_count?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_catalog_latest_verifications: {
        Row: {
          action: string;
          actor: string;
          created_at: string;
          evidence: Json;
          registry_name: string;
          source: string;
        };
        Relationships: [];
      };
      scheduled_job_health: {
        Row: {
          failures_7d: number;
          jobid: number;
          jobname: string | null;
          last_failure: string | null;
          last_success: string | null;
          schedule: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      claim_telegram_member_callback: {
        Args: Record<string, never>;
        Returns: {
          callback_id: string;
          chat_id: number;
          claimed_at: string | null;
          data: string;
          message_id: number | null;
          processed_at: string | null;
          received_at: string;
          telegram_user_id: number;
        }[];
      };
      claim_telegram_outbox: {
        Args: { p_limit?: number };
        Returns: {
          attempts: number;
          body: string;
          chat_id: number;
          created_at: string;
          id: number;
          media: Json | null;
          next_attempt_at: string;
          reply_markup: Json | null;
          sent_at: string | null;
          status: string;
          telegram_message_id: number | null;
        }[];
      };
      claim_telegram_update: {
        Args: Record<string, never>;
        Returns: {
          answer_sent_at: string | null;
          body: string;
          chat_id: number;
          claimed_at: string | null;
          file_id: string | null;
          media_duration: number | null;
          media_kind: string | null;
          media_mime: string | null;
          message_id: number | null;
          processed_at: string | null;
          received_at: string;
          telegram_user_id: number;
          turn_id: string | null;
          update_id: number;
          username: string | null;
        }[];
      };
      wake_telegram_door: {
        Args: Record<string, never>;
        Returns: undefined;
      };
      forward_chat_message: {
        Args: {
          p_source_message_id: string;
          p_conversation_id: string;
          p_media?: Json;
        };
        Returns: Json;
      };
      import_flashcard_deck: {
        Args: {
          p_cards: Json;
          p_deck_id: string;
          p_title: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      save_deck_share: {
        Args: {
          p_deck_id: string;
          p_token: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      deck_share_preview: {
        Args: {
          p_token: string;
        };
        Returns: Json;
      };
      copy_deck_share: {
        Args: {
          p_token: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      record_flashcard_review: {
        Args: {
          p_card_id: string;
          p_difficulty: number;
          p_due_at: string;
          p_elapsed_days: number;
          p_lapses: number;
          p_last_reviewed_at: string;
          p_learning_steps: number;
          p_rating: number;
          p_reps: number;
          p_reviewed_at: string;
          p_review_id: string;
          p_scheduled_days: number;
          p_stability: number;
          p_state_after: string;
          p_state_before: string;
          p_user_id: string;
        };
        Returns: boolean;
      };
      agent_memory_find_duplicate: {
        Args: {
          p_kind: string;
          p_product: string | null;
          p_scope: string;
          p_text: string;
          p_thread_id: string | null;
          p_user_id: string;
        };
        Returns: Json;
      };
      agent_action_audit_page: {
        Args: {
          p_before?: string | null;
          p_before_id?: string | null;
          p_limit?: number;
          p_outcome?: string | null;
          p_product?: string | null;
          p_tool_products?: Json;
          p_user_id: string;
        };
        Returns: {
          args: Json;
          conversation_id: string;
          created_at: string;
          grant_id: string | null;
          id: string;
          message_id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          result: Json | null;
          status: string;
          tier: number | null;
          tool: string;
        }[];
      };
      agent_memory_forget: {
        Args: { p_memory_id: string };
        Returns: boolean;
      };
      agent_memory_make_room: {
        Args: { p_incoming?: number; p_user_id: string };
        Returns: number;
      };
      agent_memory_page: {
        Args: {
          p_before?: string | null;
          p_before_id?: string | null;
          p_limit?: number;
          p_user_id: string;
        };
        Returns: {
          confidence: number;
          created_at: string;
          deleted_at: string | null;
          fact_key: string;
          id: string;
          kind: string;
          product: string | null;
          scope: string;
          source_turn_id: string | null;
          text: string;
          thread_id: string | null;
          updated_at: string;
          user_id: string;
        }[];
      };
      agent_memory_forget_thread: {
        Args: { p_thread_id: string };
        Returns: number;
      };
      agent_memory_nearest_1024: {
        Args: {
          p_limit?: number;
          p_product?: string | null;
          p_query: string;
          p_thread_id?: string | null;
          p_user_id: string;
        };
        Returns: {
          memory_id: string;
          similarity: number;
          text: string;
          updated_at: string;
        }[];
      };
      agent_task_backlog: {
        Args: { p_kinds?: string[] | null };
        Returns: { due_count: number; oldest_due_at: string | null }[];
      };
      agent_task_budget_used: {
        Args: { p_user_id?: string | null };
        Returns: { remote_calls: number; tokens: number; tool_calls: number }[];
      };
      create_agent_task: {
        Args: {
          p_kind: string;
          p_next_run_at: string;
          p_prompt: string;
          p_schedule: string;
          p_timezone: string;
        };
        Returns: string;
      };
      claim_agent_tasks: {
        Args: { p_kinds?: string[] | null; p_lease_seconds?: number; p_limit?: number };
        Returns: {
          attempts: number;
          budget: Json;
          created_at: string;
          created_by: string;
          id: string;
          kind: string;
          last_result: string | null;
          last_run_at: string | null;
          lease_expires_at: string | null;
          lease_token: string | null;
          next_run_at: string | null;
          prompt: string;
          schedule: string;
          status: string;
          tier_ceiling: number;
          timezone: string;
          updated_at: string;
          user_id: string;
        }[];
      };
      claim_mcp_catalog_probe_batch: {
        Args: { p_lease_seconds?: number; p_limit?: number };
        Returns: {
          api_key_header: string | null;
          api_key_prefix: string | null;
          attempts: number;
          auth_mode: string;
          blocked_at: string | null;
          blocked_reason: string | null;
          connectable: boolean | null;
          connectable_reason: string | null;
          description: string | null;
          description_ar: string | null;
          featured_rank: number | null;
          fetched_at: string;
          icon_override: string | null;
          lease_token: string;
          name_ar: string | null;
          probe_auth_mode: string | null;
          probe_icon_mime: string | null;
          probe_icon_url: string | null;
          probed_at: string | null;
          published_at: string | null;
          registry_icon_mime: string | null;
          registry_icon_url: string | null;
          registry_name: string;
          remote_override: string | null;
          remote_url: string;
          status: string;
          title: string | null;
          title_override: string | null;
          verified_at: string | null;
          version: string | null;
        }[];
      };
      list_mcp_catalog_probe_ready: {
        Args: { p_limit?: number };
        Returns: {
          api_key_header: string | null;
          api_key_prefix: string | null;
          auth_mode: string;
          blocked_at: string | null;
          blocked_reason: string | null;
          connectable: boolean | null;
          connectable_reason: string | null;
          description: string | null;
          description_ar: string | null;
          featured_rank: number | null;
          fetched_at: string;
          icon_override: string | null;
          name_ar: string | null;
          probe_auth_mode: string | null;
          probe_icon_mime: string | null;
          probe_icon_url: string | null;
          probed_at: string | null;
          published_at: string | null;
          registry_icon_mime: string | null;
          registry_icon_url: string | null;
          registry_name: string;
          remote_override: string | null;
          remote_url: string;
          status: string;
          title: string | null;
          title_override: string | null;
          verified_at: string | null;
          version: string | null;
        }[];
      };
      mcp_catalog_probe_queue_metrics: {
        Args: never;
        Returns: {
          arrivals_7d: number;
          arrivals_per_day: number;
          drained_7d: number;
          drained_per_day: number;
          due_count: number;
          last_drained_at: string | null;
          oldest_eligible_at: string | null;
          store_visible: number;
          trend: Json;
          unverified: number;
        }[];
      };
      settle_mcp_catalog_probe_batch: {
        Args: { p_results: Json };
        Returns: number;
      };
      touch_last_seen: { Args: never; Returns: undefined };
      touch_mcp_catalog_probe_queue: {
        Args: {
          p_next_probe_at?: string | null;
          p_outcome?: string | null;
          p_registry_name: string;
          p_state: string;
        };
        Returns: undefined;
      };
      reap_agent_tasks: {
        Args: Record<string, never>;
        Returns: number;
      };
      agent_turns_due: {
        Args: { p_limit?: number };
        Returns: { id: string }[];
      };
      agent_turn_queue_stats: {
        Args: Record<string, never>;
        Returns: {
          queued: number;
          running: number;
          oldest_wait_ms: number;
          oldest_run_ms: number;
        }[];
      };
      visual_renders_due: {
        Args: { p_limit?: number };
        Returns: { id: string }[];
      };
      claim_visual_render: {
        Args: { p_id: string };
        Returns: {
          attempts: number;
          claimed_at: string | null;
          conversation_id: string;
          created_at: string;
          error: string | null;
          id: string;
          member_id: string;
          output_path: string | null;
          spec: Json;
          status: string;
          updated_at: string;
        }[];
      };
      mcp_catalog_retire_unseen: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      mcp_catalog_sweep_retired: {
        Args: { p_retain_days?: number };
        Returns: number;
      };
      mcp_tool_nearest_1024: {
        Args: {
          p_connection_ids: string[];
          p_limit?: number;
          p_query: string;
        };
        Returns: {
          connection_id: string;
          similarity: number;
          tool_name: string;
        }[];
      };
      record_scan_history: {
        Args: { p_format: string; p_kind: string; p_label: string | null };
        Returns: {
          created_at: string;
          format: string;
          id: string;
          kind: string;
          label: string | null;
          last_seen_at: string;
          seen_count: number;
          user_id: string;
        };
      };
      claim_queued_agent_turn: {
        Args: { p_excluded_members?: string[] };
        Returns: {
          attempts: number;
          attachments: Json | null;
          claimed_at: string | null;
          client_id: string | null;
          conversation_id: string;
          created_at: string;
          error: string | null;
          extracted_at: string | null;
          id: string;
          member_id: string;
          partial_text: string | null;
          question: string | null;
          resumes: number;
          screen: Json | null;
          settled_at: string | null;
          started_at: string | null;
          state: string;
        }[];
      };
      prune_agent_turn_events: {
        Args: Record<string, never>;
        Returns: number;
      };
      read_agent_turn_tail: {
        Args: { p_after_seq?: number; p_limit?: number; p_turn_id: string };
        Returns: {
          events: Json;
          turn_state: string | null;
        }[];
      };
      claim_agent_turn: {
        Args: { p_turn_id: string };
        Returns: {
          attempts: number;
          claimed_at: string | null;
          conversation_id: string;
          created_at: string;
          error: string | null;
          id: string;
          member_id: string;
          partial_text: string | null;
          question: string | null;
          resumes: number;
          settled_at: string | null;
          state: string;
          attachments: Json | null;
          screen: Json | null;
          client_id: string | null;
          started_at: string | null;
        }[];
      };
      chat_agent_allowance: {
        Args: { p_user_id: string };
        Returns: {
          plan: string;
          member_used: number;
          member_cap: number;
          project_used: number;
          project_limit: number;
          resets_at: string;
        }[];
      };
      chat_attachment_allowance: {
        Args: Record<string, never>;
        Returns: {
          file_bytes: number;
          today_used_bytes: number;
          today_limit_bytes: number;
          total_used_bytes: number;
          total_limit_bytes: number;
          project_used_bytes: number;
          project_limit_bytes: number;
        }[];
      };
      chat_attachment_bytes_used: {
        Args: Record<string, never>;
        Returns: number;
      };
      chat_attachment_sweep_page: {
        Args: { p_after: string; p_limit: number };
        Returns: {
          name: string;
          size_bytes: number;
          updated_at: string | null;
        }[];
      };
      chat_attachment_sweep_stats: {
        Args: Record<string, never>;
        Returns: {
          bucket_bytes: number;
          bucket_objects: number;
          row_bytes: number;
          row_objects: number;
        }[];
      };
      chat_direct_peer: {
        Args: { p_conversation_id: string };
        Returns: string | null;
      };
      chat_drafts_sweep_expired: {
        Args: { p_limit: number; p_older_than: string };
        Returns: number;
      };
      chat_thread_sweep_empty: {
        Args: { p_limit: number; p_older_than: string };
        Returns: {
          deleted: number;
        }[];
      };
      chat_unread_count: {
        Args: Record<string, never>;
        Returns: number;
      };
      chat_unread_totals: {
        Args: Record<string, never>;
        Returns: {
          messages: number;
          conversations: number;
        }[];
      };
      list_chat_threads: {
        Args: {
          p_limit?: number;
          p_before?: string | null;
          p_before_id?: string | null;
        };
        Returns: {
          counterpart_id: string | null;
          created_at: string;
          id: string;
          kind: string;
          last_message_at: string | null;
          last_message_attachment_mime_types: string[] | null;
          last_message_body: string | null;
          last_message_created_at: string | null;
          last_message_has_attachments: boolean;
          last_message_has_location: boolean;
          last_message_has_visual: boolean;
          last_message_sender_kind: string | null;
          my_draft_attachment_mime_types: string[] | null;
          my_draft_body: string | null;
          my_last_read_at: string | null;
          my_role: string;
          my_status: string;
          open_actions: number;
          status: string;
          title: string | null;
          unread_count: number;
        }[];
      };
      save_chat_draft: {
        Args: {
          p_attachments?: Json | null;
          p_body?: string | null;
          p_conversation_id?: string | null;
          p_scope_key: string;
        };
        Returns: {
          attachments: Json;
          body: string;
          conversation_id: string | null;
          updated_at: string;
        }[];
      };
      list_archived_chat_threads: {
        Args: { p_limit?: number };
        Returns: {
          counterpart_id: string | null;
          created_at: string;
          id: string;
          kind: string;
          last_message_at: string | null;
          last_message_attachment_mime_types: string[] | null;
          last_message_body: string | null;
          last_message_created_at: string | null;
          last_message_has_attachments: boolean;
          last_message_has_location: boolean;
          last_message_has_visual: boolean;
          last_message_sender_kind: string | null;
          my_last_read_at: string | null;
          my_role: string;
          my_status: string;
          open_actions: number;
          status: string;
          title: string | null;
          unread_count: number;
        }[];
      };
      report_chat_conversation: {
        Args: {
          p_conversation_id: string;
          p_reason: string;
          p_reported_user_id?: string | null;
        };
        Returns: string;
      };
      activate_plan: {
        Args: {
          p_activated_by: string;
          p_amount_cents?: number;
          p_days?: number | null;
          p_method?: string;
          p_note?: string | null;
          p_user_id: string;
        };
        Returns: Json;
      };
      accept_news_private_source: {
        Args: { p_kind: string; p_request_id: string; p_resolved_url: string };
        Returns: {
          attempts: number;
          created_at: string;
          failure: string | null;
          failure_detail: string | null;
          id: string;
          kind: string | null;
          name: string;
          note: string | null;
          resolved_at: string | null;
          resolved_url: string | null;
          reviewed_at: string | null;
          source_id: string | null;
          status: string;
          tier: number | null;
          url: string;
          user_source_id: string | null;
        }[];
      };
      approve_news_source_request: {
        Args: {
          p_destination?: string;
          p_kind?: string;
          p_note: string | null;
          p_request_id: string;
          p_reviewed_by: string;
          p_source_id: string;
          p_source_name: string;
          p_source_url: string;
          p_tier: number;
        };
        Returns: {
          attempts: number;
          created_at: string;
          failure: string | null;
          failure_detail: string | null;
          id: string;
          kind: string | null;
          name: string;
          note: string | null;
          resolved_at: string | null;
          resolved_url: string | null;
          reviewed_at: string | null;
          source_id: string | null;
          status: string;
          tier: number | null;
          url: string;
          user_source_id: string | null;
        }[];
      };
      bulk_publish_posts: {
        Args: { p_post_ids: string[]; p_publish: boolean };
        Returns: string[];
      };
      create_and_publish_post: {
        Args: {
          p_content: string | null;
          p_cover_image: string | null;
          p_meta_desc: string | null;
          p_meta_title: string | null;
          p_reading_time_minutes: number;
          p_slug: string;
        };
        Returns: { id: string; slug: string }[];
      };
      create_consultation_booking: {
        Args: {
          p_email?: string;
          p_full_name?: string;
          p_package_id?: string;
          p_phone_whatsapp?: string;
          p_reference_code?: string;
          p_slot_ids?: string[];
          p_topic_description?: string;
          p_user_id?: string;
        };
        Returns: string;
      };
      enroll_application: {
        Args: { p_application_id: string; p_cohort_id: string };
        Returns: string;
      };
      follow_counts: {
        Args: { p_user_ids: string[] };
        Returns: {
          followers: number;
          following: number;
          user_id: string;
        }[];
      };
      follow_edge: {
        Args: { p_follow: boolean; p_follower_id: string; p_username: string };
        Returns: {
          outcome: string;
          target_followers: number;
          target_following: number;
          target_id: string | null;
          viewer_name: string | null;
          viewer_username: string | null;
          wrote: boolean;
        }[];
      };
      generate_certificate_code: { Args: never; Returns: string };
      get_auth_user_by_email: {
        Args: { p_email: string };
        Returns: {
          email: string;
          email_confirmed_at: string;
          id: string;
        }[];
      };
      get_category_breakdown: {
        Args: {
          p_categories?: string[];
          p_end: string;
          p_start: string;
          p_user_id: string;
        };
        Returns: {
          category_id: string;
          color_hex: string;
          name: string;
          total: number;
        }[];
      };
      get_chat_thread: {
        Args: { p_conversation_id: string };
        Returns: {
          archived_at: string | null;
          counterpart_id: string | null;
          created_at: string;
          id: string;
          kind: string;
          last_message_at: string | null;
          last_message_attachment_mime_types: string[] | null;
          last_message_body: string | null;
          last_message_created_at: string | null;
          last_message_has_attachments: boolean;
          last_message_has_location: boolean;
          last_message_has_visual: boolean;
          last_message_sender_kind: string | null;
          my_last_read_at: string | null;
          my_role: string;
          my_status: string;
          open_actions: number;
          specialist_key: string | null;
          status: string;
          title: string | null;
          turn_phase: string | null;
          unread_count: number;
        }[];
      };
      get_daily_totals: {
        Args: {
          p_categories?: string[];
          p_end: string;
          p_start: string;
          p_user_id: string;
        };
        Returns: {
          date: string;
          total: number;
        }[];
      };
      get_owned_item_states: { Args: { p_user_id: string }; Returns: Json };
      get_total_expenses: {
        Args: {
          p_categories?: string[];
          p_end: string;
          p_start: string;
          p_user_id: string;
        };
        Returns: number;
      };
      get_usage_counters: { Args: { p_user_id: string }; Returns: Json };
      increment_otp_attempts: { Args: { row_id: string }; Returns: number };
      increment_post_view_count: {
        Args: { p_post_id: string };
        Returns: undefined;
      };
      is_admin: { Args: never; Returns: boolean };
      list_available_consultation_slots: {
        Args: { p_now: string };
        Returns: {
          ends_at: string;
          slot_id: string;
          starts_at: string;
        }[];
      };
      list_user_usage: {
        Args: {
          p_page?: number;
          p_page_size?: number;
          p_search?: string | null;
        };
        Returns: Json;
      };
      materialize_due_recurring_expenses: { Args: never; Returns: boolean };
      news_card_cap: { Args: { p_user_id: string }; Returns: number };
      notification_unread_count: { Args: { p_user_id: string }; Returns: number };
      post_comment_create: {
        Args: { p_author_id: string; p_body: string; p_post_id: string };
        Returns: {
          comment_count: number;
          created_at: string;
          id: string;
        }[];
      };
      post_comment_write_gate: {
        Args: { p_author_id: string; p_post_id: string };
        Returns: string;
      };
      post_comment_delete: {
        Args: { p_actor_id: string; p_comment_id: string; p_report_id?: string | null };
        Returns: {
          comment_count: number;
          post_id: string;
        }[];
      };
      post_comment_update: {
        Args: { p_author_id: string; p_body: string; p_comment_id: string };
        Returns: {
          body: string;
          edited_at: string;
          id: string;
        }[];
      };
      post_comment_report: {
        Args: { p_comment_id: string; p_reason: string; p_reporter_id: string };
        Returns: { created_at: string; id: string }[];
      };
      post_comment_reports_decide: {
        Args: { p_report_id: string; p_status: string };
        Returns: { id: string; status: string }[];
      };
      post_comments_page: {
        Args: {
          p_cursor_at: string | null;
          p_cursor_id: string | null;
          p_limit: number;
          p_post_id: string;
          p_viewer_id: string | null;
        };
        Returns: {
          author_id: string;
          body: string;
          created_at: string;
          edited_at: string | null;
          id: string;
        }[];
      };
      post_engagement_counts: {
        Args: { p_post_ids: string[] };
        Returns: {
          comment_count: number;
          like_count: number;
          post_id: string;
        }[];
      };
      post_image_allowance: {
        Args: Record<string, never>;
        Returns: {
          member_used_bytes: number;
          member_limit_bytes: number;
          project_used_bytes: number;
          project_limit_bytes: number;
        }[];
      };
      post_like: {
        Args: { p_like: boolean; p_post_id: string; p_user_id: string };
        Returns: {
          like_count: number;
          liked: boolean;
        }[];
      };
      publish_post: {
        Args: { p_fields?: Json; p_post_id: string };
        Returns: string;
      };
      recompute_admin_flags: {
        Args: { p_emails: string[] };
        Returns: undefined;
      };
      grant_turn_topup: {
        Args: {
          p_amount_cents: number;
          p_method: string;
          p_note?: string | null;
          p_provider_event_id?: string | null;
          p_turns: number;
          p_user_id: string;
        };
        Returns: string;
      };
      consume_turn_topup: {
        Args: { p_user_id: string };
        Returns: boolean;
      };
      restore_turn_topup: {
        Args: { p_user_id: string };
        Returns: boolean;
      };
      turn_topup_balance: {
        Args: { p_user_id: string };
        Returns: number;
      };
      record_usage: {
        Args: {
          p_action_key: string;
          p_client_event_id?: string | null;
          p_dedupe_key?: string | null;
          p_ip_hash?: string | null;
          p_user_id: string | null;
          p_visitor_key?: string | null;
        };
        Returns: Json;
      };
      release_application: {
        Args: { p_application_id: string; p_status: string };
        Returns: string;
      };
      request_chat_conversation: {
        Args: { p_conversation_id: string };
        Returns: boolean;
      };
      reschedule_consultation_booking: {
        Args: {
          p_booking_id: string;
          p_package_id: string;
          p_slot_ids: string[];
          p_user_id: string;
        };
        Returns: undefined;
      };
      resolve_active_direct_peers: {
        Args: { p_peer_ids: string[]; p_viewer_id: string };
        Returns: {
          conversation_id: string;
          peer_id: string;
        }[];
      };
      restore_habits: {
        Args: { p_backup: Json };
        Returns: undefined;
      };
      restore_post: {
        Args: { p_snapshot: Json };
        Returns: string;
      };
      schedule_post: {
        Args: { p_post_id: string; p_publish_at: string };
        Returns: string;
      };
      db_query_cost_delta: {
        Args: { p_day_a: string; p_day_b: string; p_query: string };
        Returns: {
          calls_a: number;
          calls_b: number;
          day_a: string;
          day_b: string;
          dealloc_a: number;
          dealloc_b: number;
          delta_ms: number | null;
          is_new: boolean;
          lens: string;
          mean_a_ms: number;
          mean_b_ms: number;
          query: string;
          queryid: number;
          reset_between: boolean;
          stats_reset_a: string;
          stats_reset_b: string;
          window_calls: number;
          window_mean_ms: number;
          window_total_ms: number;
        }[];
      };
      scheduled_job_health_rows: {
        Args: never;
        Returns: {
          expected_interval_seconds: number | null;
          failures_7d: number;
          jobid: number;
          jobname: string | null;
          last_failure: string | null;
          last_success: string | null;
          owner: string | null;
          schedule: string | null;
        }[];
      };
      send_daily_habit_reminders: { Args: never; Returns: undefined };
      send_recovery_nudges: { Args: never; Returns: undefined };
      set_chat_message_transcript: {
        Args: { p_body: string; p_message_id: string; p_user_id: string };
        Returns: boolean;
      };
      set_chat_thread_archived: {
        Args: { p_archived: boolean; p_conversation_id: string };
        Returns: boolean;
      };
      set_post_featured: {
        Args: { p_featured: boolean; p_post_id: string };
        Returns: string;
      };
      show_limit: { Args: never; Returns: number };
      show_trgm: { Args: { '': string }; Returns: string[] };
      slugify_username: { Args: { raw: string }; Returns: string };
      release_usage: {
        Args: { p_event_id: string; p_user_id: string | null };
        Returns: boolean;
      };
      sweep_expired_mcp_connect_attempts: { Args: never; Returns: undefined };
      sweep_expired_mcp_oauth_auth_codes: { Args: never; Returns: undefined };
      sweep_expired_mcp_oauth_tokens: { Args: never; Returns: undefined };
      sweep_notifications: { Args: never; Returns: undefined };
      sweep_stale_push_subscriptions: { Args: never; Returns: undefined };
      transliterate_arabic: { Args: { raw: string }; Returns: string };
      unpublish_post: { Args: { p_post_id: string }; Returns: string };
      upsert_category: {
        Args: {
          p_client_id: string;
          p_color_hex: string;
          p_id: string;
          p_name: string;
          p_updated_at: string;
          p_user_id: string;
        };
        Returns: {
          client_id: string | null;
          color_hex: string;
          created_at: string;
          deleted_at: string | null;
          id: string;
          is_default: boolean;
          name: string;
          updated_at: string;
          user_id: string | null;
        }[];
      };
      upsert_expense: {
        Args: {
          p_amount: number;
          p_category_id: string;
          p_client_id: string;
          p_currency: string | null;
          p_date: string;
          p_description: string | null;
          p_id: string;
          p_updated_at: string;
          p_user_id: string;
        };
        Returns: {
          amount: number;
          category_id: string;
          client_id: string | null;
          created_at: string;
          currency: string | null;
          date: string;
          deleted_at: string | null;
          description: string | null;
          id: string;
          updated_at: string;
          user_id: string;
        }[];
      };
      upsert_habit: {
        Args: {
          p_archived: boolean;
          p_client_id: string;
          p_frequency: string;
          p_id: string;
          p_name: string;
          p_reminder_time: string | null;
          p_target: number | null;
          p_target_period: string | null;
          p_updated_at: string;
          p_user_id: string;
        };
        Returns: {
          archived: boolean;
          client_id: string | null;
          created_at: string;
          deleted_at: string | null;
          frequency: string;
          id: string;
          name: string;
          reminder_time: string | null;
          target: number | null;
          target_period: string | null;
          updated_at: string;
          user_id: string;
        }[];
      };
      upsert_post: {
        Args: {
          p_author_id: string;
          p_client_id: string;
          p_content: string | null;
          p_cover_image: string | null;
          p_id: string;
          p_meta_desc: string | null;
          p_meta_title: string | null;
          p_reading_time_minutes: number;
          p_slug: string;
          p_updated_at: string;
        };
        Returns: {
          author_id: string;
          client_id: string | null;
          community_visible: boolean;
          content: string | null;
          cover_image: string | null;
          created_at: string;
          deleted_at: string | null;
          featured: boolean;
          id: string;
          meta_desc: string | null;
          meta_title: string | null;
          publish_at: string | null;
          published_at: string | null;
          reading_time_minutes: number;
          slug: string;
          status: Database['public']['Enums']['post_status'];
          updated_at: string;
          view_count: number;
        }[];
      };
      upsert_recurring_expense: {
        Args: {
          p_active: boolean;
          p_amount: number;
          p_category_id: string;
          p_client_id: string;
          p_day_of_month: number;
          p_description: string | null;
          p_id: string;
          p_start_month: string;
          p_updated_at: string;
          p_user_id: string;
        };
        Returns: {
          active: boolean;
          amount: number;
          category_id: string;
          client_id: string | null;
          created_at: string;
          day_of_month: number;
          deleted_at: string | null;
          description: string | null;
          id: string;
          start_month: string;
          updated_at: string;
          user_id: string;
        }[];
      };
      upsert_short_link: {
        Args: {
          p_client_id: string;
          p_code: string;
          p_created_at: string;
          p_deleted_at: string | null;
          p_expires_at: string | null;
          p_is_blocked: boolean;
          p_original_url: string;
          p_password_hash: string | null;
          p_updated_at: string;
          p_user_id: string;
        };
        Returns: {
          client_id: string | null;
          code: string;
          created_at: string;
          deleted_at: string | null;
          expires_at: string | null;
          is_blocked: boolean;
          original_url: string;
          password_hash: string | null;
          updated_at: string;
          user_id: string | null;
        }[];
      };
      tombstone_chat_message: {
        Args: { p_message_id: string };
        Returns: boolean;
      };
      withdraw_chat_request: {
        Args: { p_conversation_id: string };
        Returns: undefined;
      };
    };
    Enums: {
      post_status: 'draft' | 'published' | 'scheduled';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      post_status: ['draft', 'published', 'scheduled'],
    },
  },
} as const;
