export const paidPlanIds = ["individual_monthly", "individual_yearly", "family_monthly", "family_yearly"] as const;
export type PaidBillingPlanId = (typeof paidPlanIds)[number];
export type BillingPlanId = "free" | PaidBillingPlanId;

export type BillingPlan = {
  id: BillingPlanId;
  name: string;
  priceLabel: string;
  description: string;
  stripePriceEnv?: "STRIPE_PRICE_INDIVIDUAL_MONTHLY" | "STRIPE_PRICE_INDIVIDUAL_YEARLY" | "STRIPE_PRICE_FAMILY_MONTHLY" | "STRIPE_PRICE_FAMILY_YEARLY";
  features: string[];
  highlighted?: boolean;
};

export const billingPlans: BillingPlan[] = [
  {
    id: "free",
    name: "無料",
    priceLabel: "0円",
    description: "登録から30日間、献立・買い物・家族共有を試せます",
    features: ["写真からのレシピ取り込み：初回3回（ログイン必要）", "登録不要のメニュー・材料・作り方", "お気に入り・わが家のメニュー保存", "登録から30日間、献立・買い物・家族共有を無料体験", "カード登録不要・体験終了だけで課金されません"],
  },
  {
    id: "individual_monthly",
    name: "個人プラン",
    priceLabel: "月300円",
    description: "ひとりで献立と買い物を続けるプラン",
    stripePriceEnv: "STRIPE_PRICE_INDIVIDUAL_MONTHLY",
    features: ["本人の週間・月間献立と買い物リストの継続利用", "本人の複数端末で同期", "写真からのレシピ取り込み：月30回"],
  },
  {
    id: "individual_yearly",
    name: "個人プラン 年払い",
    priceLabel: "年3,000円",
    description: "月換算250円、月払いより2か月分お得",
    stripePriceEnv: "STRIPE_PRICE_INDIVIDUAL_YEARLY",
    features: ["個人プラン月払いの全機能", "2か月分お得"],
  },
  {
    id: "family_monthly",
    name: "家族プラン",
    priceLabel: "月480円",
    description: "無料体験後も献立と買い物をまとめて準備するプラン",
    stripePriceEnv: "STRIPE_PRICE_FAMILY_MONTHLY",
    highlighted: true,
    features: ["週間・月間献立と買い物リストの継続利用", "写真からのレシピ取り込み：家族全体で月30回", "家族の招待と継続共有", "家族間のチェック同期", "1契約で家族全員が利用可能"],
  },
  {
    id: "family_yearly",
    name: "家族プラン 年払い",
    priceLabel: "年4,800円",
    description: "2か月分お得に、家庭の定番運用として使うプラン",
    stripePriceEnv: "STRIPE_PRICE_FAMILY_YEARLY",
    features: ["月払いの全機能", "2か月分お得", "1契約で家族全員が利用可能"],
  },
];

export function isIndividualPlan(planId?: string | null): boolean {
  return planId === "individual_monthly" || planId === "individual_yearly";
}

export function isFamilyPlan(planId?: string | null): boolean {
  return planId === "family_monthly" || planId === "family_yearly";
}

export function getPaidPlan(planId: BillingPlanId): BillingPlan {
  const plan = billingPlans.find((item) => item.id === planId);
  if (!plan || !plan.stripePriceEnv) {
    throw new Error("Paid billing plan is required");
  }
  return plan;
}
