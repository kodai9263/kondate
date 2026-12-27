export type ProteinSource = "fish" | "meat" | "soy" | "egg" | "noodle";

export type Nutrition = {
  energyKcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  fiberG: number;
  saltG: number;
  vegetablesG: number;
};

export type NutritionRecipe = {
  id: string;
  detailIdentifier?: string;
  recipeIdentity?: {sourceId?:string;catalogId?:string;sourceUrl?:string;stepsText?:string};
  name: string;
  side: string;
  cookMinutes: number;
  totalMinutes?: number;
  timeUnconfirmed?: boolean;
  recipeNotes?: string[];
  servingsBase?: number;
  proteinSource: ProteinSource;
  imageUrl: string;
  nutrition: Nutrition | null;
  ingredientsText?: string;
  eveningSteps?: string[];
  seasonMonths?: number[];
  archived?: boolean;
  contentUnavailable?: boolean;
  isCustom?: boolean;
  isCommunity?: boolean;
};

export type SideDish = {
  id: string;
  name: string;
  ingredientsText: string;
  steps: string[];
  standardKey?: string;
  servingsBase?: number;
};

export type SideMode = "default" | "none" | "custom";

export type SideSelection = {
  mode: SideMode;
  sideDishId: string | null;
};

export type PlannedDinner = {
  date: string;
  recipe: NutritionRecipe;
  locked: boolean;
  skipped?: boolean;
  sideMode?: SideMode;
  sideDish?: SideDish | null;
};

export type NutritionSummary = {
  average: Nutrition | null;
  score: number | null;
  message: string;
};
