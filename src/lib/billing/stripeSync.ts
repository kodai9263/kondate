import type Stripe from "stripe";
import { buildSubscriptionUpsert } from "./subscriptionSync";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function syncStripeSubscription(stripe: Pick<Stripe, "subscriptions">, subscriptionId: string, householdHint?: string | null) {
  const householdId = householdHint ?? (await stripe.subscriptions.retrieve(subscriptionId)).metadata.household_id;
  if (!householdId) return;
  const supabase = getSupabaseAdmin();
  const { data: token, error: claimError } = await supabase.rpc("claim_household_stripe_sync", { target_household_id: householdId });
  if (claimError) throw claimError;
  // 退会済み・削除済みの世帯はDBで除外される。
  if (token === null) return;
  if (typeof token !== "string") throw new Error("stripe_sync_unavailable");

  // 世代を確保した後に取得し、イベントの配送順や並行応答順に依存しない。
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const record = buildSubscriptionUpsert(subscription);
  if (!record || record.household_id !== householdId) throw new Error("stripe_household_mismatch");
  const { data: applied, error: applyError } = await supabase.rpc("apply_household_stripe_sync", {
    sync_token_input: token, subscription_input: record,
  });
  if (applyError) throw applyError;
  if (typeof applied !== "boolean") throw new Error("stripe_sync_unavailable");
  // falseは消費済み世代・退会済み世帯・旧別契約の終了通知。世代競合はRPCエラーで再送させる。
}
