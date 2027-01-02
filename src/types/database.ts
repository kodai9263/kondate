export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      recipe_publication_versions: {
        Row: {public_recipe_id:string;source_recipe_id:string|null;household_id:string|null;created_at:string};
        Insert: {public_recipe_id:string;source_recipe_id?:string|null;household_id?:string|null;created_at?:string};
        Update: {source_recipe_id?:string|null;household_id?:string|null};
        Relationships: [];
      };
      household_recipe_exclusions: {
        Row: { household_id: string; recipe_key: string; created_by: string | null; created_at: string };
        Insert: { household_id: string; recipe_key: string; created_by?: string | null; created_at?: string };
        Update: { recipe_key?: string }; Relationships: [];
      };
      recipe_steps: {
        Row: { id: string; recipe_id: string; phase: string; position: number; text: string; minutes: number | null };
        Insert: { id?: string; recipe_id: string; phase: string; position: number; text: string; minutes?: number | null };
        Update: { phase?: string; position?: number; text?: string; minutes?: number | null }; Relationships: [];
      };
      recipes: {
        Row: { id:string; household_id:string|null; name:string; category:string; servings_base:number; prep_minutes:number; cook_minutes:number; freezable:boolean; bento_ok:boolean; storage_note:string|null; tags:string[]; seasons:string[]; meta:Json; created_at:string; archived_at:string|null; image_url:string|null; protein_source:string|null };
        Insert: { name:string; id?:string; household_id?:string|null; category?:string; meta?:Json };
        Update: { archived_at?:string|null };
        Relationships: [];
      };
      households: {
        Row: {
          id: string;
          name: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          name?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          household_id: string;
          display_name: string;
          created_at: string;
        };
        Insert: {
          id: string;
          household_id: string;
          display_name: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          household_id?: string;
          display_name?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      household_settings: {
        Row: {
          household_id: string;
          adult_count: number;
          child_count: number;
          default_servings: number;
        };
        Insert: {
          household_id: string;
          adult_count?: number;
          child_count?: number;
          default_servings?: number;
        };
        Update: {
          household_id?: string;
          adult_count?: number;
          child_count?: number;
          default_servings?: number;
        };
        Relationships: [];
      };
      household_dinner_servings: {
        Row: { household_id: string; date: string; adult_count: number; child_count: number; updated_at: string };
        Insert: { household_id: string; date: string; adult_count: number; child_count: number; updated_at?: string };
        Update: { adult_count?: number; child_count?: number; updated_at?: string };
        Relationships: [];
      };
      household_subscriptions: {
        Row: {
          household_id: string;
          plan_id: string;
          status: string;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          current_period_end: string | null;
          cancel_at_period_end: boolean;
          monitor_started_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          household_id: string;
          plan_id?: string;
          status?: string;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          monitor_started_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          household_id?: string;
          plan_id?: string;
          status?: string;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          monitor_started_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      household_invites: {
        Row: {
          id: string;
          household_id: string;
          invite_token: string;
          created_by: string | null;
          accepted_by: string | null;
          expires_at: string;
          accepted_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          household_id: string;
          invite_token?: string;
          created_by?: string | null;
          accepted_by?: string | null;
          expires_at?: string;
          accepted_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          household_id?: string;
          invite_token?: string;
          created_by?: string | null;
          accepted_by?: string | null;
          expires_at?: string;
          accepted_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      shopping_completions: {
        Row: {
          id: string;
          household_id: string;
          list_id: string;
          range_start: string;
          range_end: string;
          period_mode: "today" | "week" | "custom";
          items: Json;
          contributions: Json;
          completed_by: string;
          completed_at: string;
        };
        Insert: {
          id?: string;
          household_id: string;
          list_id: string;
          range_start: string;
          range_end: string;
          period_mode: "today" | "week" | "custom";
          items: Json;
          contributions: Json;
          completed_by: string;
          completed_at?: string;
        };
        Update: {
          id?: string;
          household_id?: string;
          list_id?: string;
          range_start?: string;
          range_end?: string;
          period_mode?: "today" | "week" | "custom";
          items?: Json;
          contributions?: Json;
          completed_by?: string;
          completed_at?: string;
        };
        Relationships: [];
      };
      shopping_lists: {
        Row: {
          id: string;
          household_id: string;
          week_start: string;
          generated_at: string | null;
        };
        Insert: {
          id?: string;
          household_id: string;
          week_start: string;
          generated_at?: string | null;
        };
        Update: {
          id?: string;
          household_id?: string;
          week_start?: string;
          generated_at?: string | null;
        };
        Relationships: [];
      };
      shopping_items: {
        Row: {
          id: string;
          list_id: string;
          name: string;
          quantity: number | null;
          unit: string | null;
          category: string;
          source: "auto" | "manual";
          checked: boolean;
          dismissed: boolean;
          checked_by: string | null;
          position: number;
        };
        Insert: {
          id?: string;
          list_id: string;
          name: string;
          quantity?: number | null;
          unit?: string | null;
          category?: string;
          source?: "auto" | "manual";
          checked?: boolean;
          dismissed?: boolean;
          checked_by?: string | null;
          position?: number;
        };
        Update: {
          id?: string;
          list_id?: string;
          name?: string;
          quantity?: number | null;
          unit?: string | null;
          category?: string;
          source?: "auto" | "manual";
          checked?: boolean;
          dismissed?: boolean;
          checked_by?: string | null;
          position?: number;
        };
        Relationships: [];
      };
    };
    Views: {
      v_daily_plan: {
        Row: { plan_entry_id: string; household_id: string; date: string; meal_type: string; recipe_name: string;
          prep_minutes: number; cook_minutes: number; meta: Json; steps: Json; side_mode: string; side_dish: Json; servings_base: number };
        Relationships: [];
      };
      household_billing_access: {
        Row: {
          household_id: string; plan_id: string; status: string;
          stripe_customer_id: string | null; stripe_subscription_id: string | null;
          current_period_end: string | null; cancel_at_period_end: boolean;
          monitor_started_at: string | null; provider: "apple" | "stripe" | "none";
        };
        Relationships: [];
      };
    };
    Functions: {
      save_today_dinner_servings: { Args: { target_date: string; adults: number | null; children: number | null }; Returns: Json };
      configure_first_week: { Args: { start_input: string; adults: number; children: number; allergens: string[] }; Returns: undefined };
      publish_recipe_with_rights: { Args: { target_id: string; expected_revision: string; expected_version: number; rights_confirmed: boolean }; Returns: string };
      save_household_recipe_with_rights: { Args: { target_id: string; request_id: string; expected_revision: string | null; fields: Json; visibility: string; expected_publication_version: number; rights_confirmed: boolean }; Returns: string };
      household_recipe_sharing: { Args: { target_id: string }; Returns: Json };
      household_recipe_editor_with_sharing: { Args: { target_id: string }; Returns: Json };
      save_household_recipe_with_sharing: { Args: { target_id: string; request_id: string; expected_revision: string | null; fields: Json; visibility: string; expected_publication_version: number; original_confirmed: boolean }; Returns: string };
      household_recipe_editor: { Args: { target_id: string }; Returns: Json };
      reserve_household_recipe_import: { Args: Record<string, never>; Returns: boolean };
      save_household_recipe_editor: { Args: { target_id: string; request_id: string; expected_revision: string | null; fields: Json }; Returns: string };
      accept_household_invite: {
        Args: {
          invite_token_input: string;
        };
        Returns: string;
      };
      revoke_household_invite: {
        Args: { invite_id_input: string };
        Returns: void;
      };
      complete_planned_shopping: {
        Args: {
          target_week_start: string;
          expected_range_start: string;
          expected_range_end: string;
          expected_period_mode: string;
          auto_items: Json;
          manual_ids: string[];
        };
        Returns: Json;
      };
      dismiss_seasoning_shopping_item: {
        Args: {
          target_week_start: string;
          target_name: string;
          target_position: number;
        };
        Returns: boolean;
      };
      ensure_current_user_household: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      claim_monitor_trial_slot: {
        Args: {
          reservation_token: string;
        };
        Returns: boolean;
      };
      release_monitor_trial_slot: {
        Args: {
          reservation_token: string;
        };
        Returns: boolean;
      };
      get_monitor_campaign_status: {
        Args: Record<PropertyKey, never>;
        Returns: {
          capacity: number;
          claimed: number;
          remaining: number;
          is_open: boolean;
        }[];
      };
      reset_recipe_step_customization: {
        Args: {
          target_recipe_id: string;
        };
        Returns: boolean;
      };
      save_recipe_step_customization: {
        Args: {
          target_recipe_id: string;
          morning_steps_text: string;
          evening_steps_text: string;
        };
        Returns: string;
      };
      get_household_invite: {
        Args: {
          invite_token_input: string;
        };
        Returns: {
          household_name: string;
          expires_at: string;
          accepted_at: string | null;
        }[];
      };
      set_shopping_item_checked: {
        Args: {
          target_week_start: string;
          target_category: string;
          target_name: string;
          target_position: number;
          target_checked: boolean;
        };
        Returns: boolean;
      };
      undo_planned_shopping_completion: {
        Args: {
          target_completion_id: string;
          target_week_start: string;
          expected_range_start: string;
          expected_range_end: string;
          expected_period_mode: string;
        };
        Returns: Json;
      };
      update_planned_shopping: {
        Args: {
          target_week_start: string;
          expected_range_start: string;
          expected_range_end: string;
          expected_period_mode: string;
          operation: string;
          item: Json;
        };
        Returns: Json;
      };
      update_current_household_account: {
        Args: {
          display_name_input: string;
          household_name_input: string;
          adult_count_input: number;
          child_count_input: number;
          shopping_day_input: number;
          allergies_input: string[];
          breakfast_choices_input: string[];
        };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
