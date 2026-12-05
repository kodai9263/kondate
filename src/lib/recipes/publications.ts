import { z } from "zod";

export const publicationPreviewSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{32}$/),
  content: z.object({
    name: z.string(), category: z.string(), servings: z.number(), minutes: z.number(),
    proteinSource: z.string().nullable(), scalable: z.boolean().nullable(),
    steps: z.array(z.object({ phase: z.enum(["seasoning", "morning", "evening"]), position: z.number(), text: z.string() })),
  }),
});
export type PublicationPreview = z.infer<typeof publicationPreviewSchema>;

export function publicationError(message: string) {
  if (message.includes("publication_changed")) return "確認後に内容または公開状態が変わりました。ページを更新し、もう一度内容を確認してください。";
  if (message.includes("publication_not_original")) return "外部の取り込み・アレンジ・保留中の料理は公開できません。家族用のまま利用できます。";
  if (message.includes("publication_incomplete")) return "料理名・人数・時間・材料・作り方を家族用の編集画面でそろえてください。";
  if (message.includes("publication_held")) return "この公開メニューは確認のため保留中です。ここから保留は解除できません。";
  if (message.includes("recipes_official_name_idx")) return "同じ名前の公開メニューがあります。家族用の料理名を区別できる名前に変更してください。";
  return "操作できませんでした。ページを更新し、もう一度お試しください。";
}
