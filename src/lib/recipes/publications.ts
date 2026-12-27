import { z } from "zod";

export const publicationPreviewSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{32}$/),
  content: z.object({
    name: z.string(), side:z.string().optional(), category: z.string(), servings: z.number(), minutes: z.number(),
    proteinSource: z.string().nullable(), scalable: z.boolean().nullable(),
    steps: z.array(z.object({ phase: z.enum(["seasoning", "morning", "evening"]), position: z.number(), text: z.string() })),
  }),
});
export type PublicationPreview = z.infer<typeof publicationPreviewSchema>;

export function publicationError(message: string) {
  if (message.includes("publication_rights_required")) return "一般公開する権利・許可があることを確認してください。";
  if (message.includes("publication_not_eligible")) return "この料理は現在公開できません。公開先とレシピの状態を確認してください。";
  if (message.includes("publication_changed")) return "確認後に内容または公開状態が変わりました。ページを更新し、もう一度内容を確認してください。";
  if (message.includes("publication_not_original")) return "この操作では公開できません。取り込みレシピは家族用の画面で公開する権利を確認してください。アレンジ・保留中の料理は家族用のまま利用できます。";
  if (message.includes("publication_incomplete")) return "料理名・人数・時間・材料・作り方を家族用の編集画面でそろえてください。";
  if (message.includes("publication_held")) return "この公開メニューは確認のため保留中です。ここから保留は解除できません。";
  if (message.includes("recipes_official_name_idx")) return "同じ名前の公開メニューがあります。家族用の料理名を区別できる名前に変更してください。";
  return "操作できませんでした。ページを更新し、もう一度お試しください。";
}
