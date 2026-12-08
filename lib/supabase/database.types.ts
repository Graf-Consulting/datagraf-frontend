// Gerado a partir do schema do Supabase (projeto datagraf). Não editar à mão.
// Para regenerar: npx supabase gen types typescript --project-id <ref> --schema public > lib/supabase/database.types.ts

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17";
  };
  public: {
    Tables: {
      audit_log: {
        Row: {
          acao: string;
          actor_id: string | null;
          after: Json | null;
          before: Json | null;
          created_at: string;
          id: number;
          nota: string | null;
          target_user_id: string | null;
        };
        Insert: {
          acao: string;
          actor_id?: string | null;
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          id?: never;
          nota?: string | null;
          target_user_id?: string | null;
        };
        Update: {
          acao?: string;
          actor_id?: string | null;
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          id?: never;
          nota?: string | null;
          target_user_id?: string | null;
        };
        Relationships: [];
      };
      plans: {
        Row: {
          ativo: boolean;
          id: string;
          limits: Json;
          nome: string;
          slug: string;
          updated_at: string;
        };
        Insert: {
          ativo?: boolean;
          id?: string;
          limits?: Json;
          nome: string;
          slug: string;
          updated_at?: string;
        };
        Update: {
          ativo?: boolean;
          id?: string;
          limits?: Json;
          nome?: string;
          slug?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_config: {
        Row: {
          key: string;
          updated_at: string;
          value: Json;
        };
        Insert: {
          key: string;
          updated_at?: string;
          value: Json;
        };
        Update: {
          key?: string;
          updated_at?: string;
          value?: Json;
        };
        Relationships: [];
      };
      quota_periods: {
        Row: {
          anchor_date: string;
          closed_at: string | null;
          created_at: string;
          id: string;
          limits_snapshot: Json;
          period_end: string;
          period_start: string;
          plan_id: string;
          seq: number;
          usage_summary: Json | null;
          user_id: string;
        };
        Insert: {
          anchor_date: string;
          closed_at?: string | null;
          created_at?: string;
          id?: string;
          limits_snapshot: Json;
          period_end: string;
          period_start: string;
          plan_id: string;
          seq: number;
          usage_summary?: Json | null;
          user_id: string;
        };
        Update: {
          anchor_date?: string;
          closed_at?: string | null;
          created_at?: string;
          id?: string;
          limits_snapshot?: Json;
          period_end?: string;
          period_start?: string;
          plan_id?: string;
          seq?: number;
          usage_summary?: Json | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quota_periods_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
        ];
      };
      usage_counters: {
        Row: {
          chave: string;
          limite: number;
          quota_period_id: string;
          usadas: number;
          user_id: string;
        };
        Insert: {
          chave: string;
          limite: number;
          quota_period_id: string;
          usadas?: number;
          user_id: string;
        };
        Update: {
          chave?: string;
          limite?: number;
          quota_period_id?: string;
          usadas?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "usage_counters_quota_period_id_fkey";
            columns: ["quota_period_id"];
            isOneToOne: false;
            referencedRelation: "quota_periods";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "usage_counters_quota_period_id_fkey";
            columns: ["quota_period_id"];
            isOneToOne: false;
            referencedRelation: "usage_by_period";
            referencedColumns: ["quota_period_id"];
          },
        ];
      };
      usage_events: {
        Row: {
          acao: string;
          chave: string | null;
          confirmed_at: string | null;
          expires_at: string;
          id: string;
          idempotency_key: string;
          modo: string | null;
          org_id: string | null;
          quantidade: number;
          quota_period_id: string | null;
          refund_reason: string | null;
          refunded_at: string | null;
          reserved_at: string;
          role_snapshot: Database["public"]["Enums"]["app_role"];
          status: Database["public"]["Enums"]["usage_status"];
          user_id: string;
        };
        Insert: {
          acao: string;
          chave?: string | null;
          confirmed_at?: string | null;
          expires_at: string;
          id?: string;
          idempotency_key: string;
          modo?: string | null;
          org_id?: string | null;
          quantidade: number;
          quota_period_id?: string | null;
          refund_reason?: string | null;
          refunded_at?: string | null;
          reserved_at?: string;
          role_snapshot: Database["public"]["Enums"]["app_role"];
          status?: Database["public"]["Enums"]["usage_status"];
          user_id: string;
        };
        Update: {
          acao?: string;
          chave?: string | null;
          confirmed_at?: string | null;
          expires_at?: string;
          id?: string;
          idempotency_key?: string;
          modo?: string | null;
          org_id?: string | null;
          quantidade?: number;
          quota_period_id?: string | null;
          refund_reason?: string | null;
          refunded_at?: string | null;
          reserved_at?: string;
          role_snapshot?: Database["public"]["Enums"]["app_role"];
          status?: Database["public"]["Enums"]["usage_status"];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "usage_events_quota_period_id_fkey";
            columns: ["quota_period_id"];
            isOneToOne: false;
            referencedRelation: "quota_periods";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "usage_events_quota_period_id_fkey";
            columns: ["quota_period_id"];
            isOneToOne: false;
            referencedRelation: "usage_by_period";
            referencedColumns: ["quota_period_id"];
          },
        ];
      };
      usage_rejections: {
        Row: {
          acao: string | null;
          created_at: string;
          http_status: number;
          id: number;
          modo: string | null;
          motivo: string;
          user_id: string | null;
        };
        Insert: {
          acao?: string | null;
          created_at?: string;
          http_status: number;
          id?: never;
          modo?: string | null;
          motivo: string;
          user_id?: string | null;
        };
        Update: {
          acao?: string | null;
          created_at?: string;
          http_status?: number;
          id?: never;
          modo?: string | null;
          motivo?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      user_quotas: {
        Row: {
          anchor_date: string;
          contract_end_date: string | null;
          overrides: Json;
          plan_id: string;
          released_at: string;
          released_by: string | null;
          user_id: string;
        };
        Insert: {
          anchor_date: string;
          contract_end_date?: string | null;
          overrides?: Json;
          plan_id: string;
          released_at?: string;
          released_by?: string | null;
          user_id: string;
        };
        Update: {
          anchor_date?: string;
          contract_end_date?: string | null;
          overrides?: Json;
          plan_id?: string;
          released_at?: string;
          released_by?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_quotas_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
        ];
      };
      user_roles: {
        Row: {
          created_at: string;
          role: Database["public"]["Enums"]["app_role"];
          status: Database["public"]["Enums"]["user_status"];
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          role: Database["public"]["Enums"]["app_role"];
          status?: Database["public"]["Enums"]["user_status"];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          role?: Database["public"]["Enums"]["app_role"];
          status?: Database["public"]["Enums"]["user_status"];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      usage_by_period: {
        Row: {
          chave: string | null;
          closed_at: string | null;
          limite: number | null;
          nao_usado: number | null;
          pct_uso: number | null;
          period_end: string | null;
          period_start: string | null;
          plan_slug: string | null;
          quota_period_id: string | null;
          seq: number | null;
          usadas: number | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      usage_daily: {
        Row: {
          acao: string | null;
          confirmadas: number | null;
          dia: string | null;
          estornadas: number | null;
          modo: string | null;
          reservadas: number | null;
          role_snapshot: Database["public"]["Enums"]["app_role"] | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      usage_health: {
        Row: {
          dia: string | null;
          estornos_ttl: number | null;
          rejeicoes_403: number | null;
          rejeicoes_429: number | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      admin_ban_user: {
        Args: { p_nota?: string; p_target: string };
        Returns: Json;
      };
      admin_get_config: { Args: never; Returns: Json };
      admin_get_user: { Args: { p_target: string }; Returns: Json };
      admin_list_audit: {
        Args: {
          p_acao?: string;
          p_actor?: string;
          p_cursor?: number;
          p_from?: string;
          p_limit?: number;
          p_target?: string;
          p_to?: string;
        };
        Returns: Json;
      };
      admin_list_plans: { Args: never; Returns: Json };
      admin_list_usage_events: {
        Args: {
          p_acao?: string;
          p_cursor?: string;
          p_from?: string;
          p_limit?: number;
          p_status?: Database["public"]["Enums"]["usage_status"];
          p_target?: string;
          p_to?: string;
        };
        Returns: Json;
      };
      admin_list_users: {
        Args: {
          p_busca?: string;
          p_limit?: number;
          p_offset?: number;
          p_plan_slug?: string;
          p_role?: Database["public"]["Enums"]["app_role"];
          p_status?: Database["public"]["Enums"]["user_status"];
        };
        Returns: Json;
      };
      admin_release_plan: {
        Args: {
          p_contract_end_date?: string;
          p_overrides?: Json;
          p_plan_slug: string;
          p_target: string;
        };
        Returns: Json;
      };
      admin_revoke_sessions: { Args: { p_target: string }; Returns: Json };
      admin_set_config: { Args: { p_key: string; p_nota?: string; p_value: Json }; Returns: Json };
      // p_date aceita null (limpa a data), embora o gerador marque string
      admin_set_contract_end_date: {
        Args: { p_date: string | null; p_nota?: string; p_target: string };
        Returns: Json;
      };
      admin_set_override: {
        Args: { p_overrides: Json; p_target: string };
        Returns: Json;
      };
      admin_set_role: {
        Args: {
          p_nota?: string;
          p_role: Database["public"]["Enums"]["app_role"];
          p_target: string;
        };
        Returns: Json;
      };
      admin_unban_user: { Args: { p_nota?: string; p_target: string }; Returns: Json };
      admin_update_plan_limits: {
        Args: { p_limits: Json; p_plan_slug: string };
        Returns: Json;
      };
      admin_usage_overview: { Args: { p_from: string; p_to: string }; Returns: Json };
      confirm_usage: { Args: { p_event_id: string }; Returns: Json };
      custom_access_token_hook: { Args: { event: Json }; Returns: Json };
      my_effective_limits: { Args: never; Returns: Json };
      refund_usage: {
        Args: { p_event_id: string; p_motivo: string };
        Returns: Json;
      };
      reserve_usage: {
        Args: {
          p_acao: string;
          p_idempotency_key: string;
          p_linhas?: number;
          p_modo: string;
          p_quantidade: number;
          p_user_id: string;
        };
        Returns: Json;
      };
      resolve_effective_limits: { Args: { p_user_id: string }; Returns: Json };
      simulator_config: { Args: never; Returns: Json };
    };
    Enums: {
      app_role: "cliente" | "analista" | "admin";
      usage_status: "reservado" | "confirmado" | "estornado";
      user_status: "ativo" | "desativado";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export type AppRole = Database["public"]["Enums"]["app_role"];
export type UserStatus = Database["public"]["Enums"]["user_status"];
export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];
