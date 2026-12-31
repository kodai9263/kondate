export const maxRecipePhotoCount = 10;
export const maxRecipePhotoUploadBytes = 2 * 1024 * 1024;

export type RecipePhotoDraft = {
  name: string;
  ingredients: string;
  steps: string;
  servings: number | null;
  cookMinutes: number | null;
  proteinSource: "fish" | "meat" | "soy" | "egg" | "noodle" | null;
  warnings: string[];
};
