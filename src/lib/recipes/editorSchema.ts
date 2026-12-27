import { z } from "zod";
export const recipeImportFields = z.object({
  sourceUrl: z.string().regex(/^https:\/\/www\.kikkoman\.co\.jp\/homecook\/search\/recipe\/\d{8,12}\/$/),
  sourceServingsText: z.string().max(80),
  importConfirmed: z.literal("yes"),
});
export const recipeEditorFields = z.object({
  name: z.string().trim().min(1).max(80), side: z.string().trim().max(120),
  cookMinutes: z.number().int().min(1).max(240), servings: z.number().int().min(1).max(20),
  proteinSource: z.enum(["fish","meat","soy","egg","noodle"]),
  ingredients: z.string().trim().min(1).max(4000), morning: z.string().max(4000), steps: z.string().trim().min(1).max(4000),
  energyKcal: z.number().min(0).max(5000).optional(), proteinG: z.number().min(0).max(500).optional(), fatG: z.number().min(0).max(500).optional(), carbsG: z.number().min(0).max(1000).optional(), fiberG: z.number().min(0).max(200).optional(), saltG: z.number().min(0).max(100).optional(), vegetablesG: z.number().min(0).max(2000).optional(),
  importMethod: z.literal("photo").optional(),
  sourceUrl: recipeImportFields.shape.sourceUrl.optional(),
  sourceServingsText: recipeImportFields.shape.sourceServingsText.optional(),
  importConfirmed: recipeImportFields.shape.importConfirmed.optional(),
}).strict()
  .refine(fields => !fields.sourceUrl || (fields.importConfirmed === "yes" && fields.sourceServingsText !== undefined), { message: "取り込み内容を確認してください。" })
  .refine(fields => fields.importMethod !== "photo" || (fields.sourceUrl === undefined && fields.sourceServingsText === undefined && fields.importConfirmed === undefined), { message: "写真とURLの取り込み情報を同時には保存できません。" });
export const recipeSharingSchema = z.object({
  visibility: z.enum(["household", "community"]), version: z.number().int().min(0), confirmed: z.boolean(), rightsConfirmed: z.boolean().optional(),
}).strict().refine(value => value.visibility !== "community" || (value.confirmed && value.rightsConfirmed !== false), { message: "公開内容を確認してください。" });
export const recipeEditorRequest = z.object({ id: z.string().uuid(), requestId: z.string().uuid(), revision: z.string().regex(/^[0-9a-f]{32}$/).nullable(), fields: recipeEditorFields, sharing: recipeSharingSchema.optional() }).strict();
