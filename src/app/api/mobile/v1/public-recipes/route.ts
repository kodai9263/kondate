import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { mobileOrigin, mobileResponseHeaders, mobileJsonError } from "@/lib/mobile/request";

export const dynamic = "force-dynamic";
export function OPTIONS(request: Request) {
  const origin = mobileOrigin(request);
  if (origin === false) return mobileJsonError("invalid_origin", 403, null);
  return new Response(null, { status: 204, headers: { ...mobileResponseHeaders(origin), "Access-Control-Allow-Methods": "GET, OPTIONS" } });
}
export async function GET(request: Request) {
  const origin = mobileOrigin(request);
  if (origin === false) return mobileJsonError("invalid_origin", 403, null);
  const after = new URL(request.url).searchParams.get("after");
  if (after && !z.uuid().safeParse(after).success) return mobileJsonError("invalid_cursor", 400, origin);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return mobileJsonError("unavailable", 503, origin);
  // Cookie・Authorizationを引き継がず、必ず匿名RLSで公開料理だけを取得する。
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  let query = supabase.from("recipes").select("id,name,servings_base,cook_minutes,recipe_steps(phase,position,text)")
    .is("household_id", null).is("archived_at", null).contains("meta", { visibility: "community" }).or("meta->>owner_original.eq.true,meta->>household_publication.eq.true")
    .order("id").limit(100);
  if (after) query = query.gt("id", after);
  const { data, error } = await query;
  if (error) return mobileJsonError("unavailable", 503, origin);
  const rows = data ?? [];
  const items = rows.map(row => {
    const steps = [...row.recipe_steps].sort((a, b) => a.position - b.position);
    return { id: `published:${row.id}`, name: row.name, minutes: row.cook_minutes, servings: row.servings_base, custom: false,
      ingredients: steps.filter(step => step.phase === "seasoning").map(step => step.text),
      steps: [...steps.filter(step => step.phase === "morning").map(step => `【下準備】${step.text}`), ...steps.filter(step => step.phase === "evening").map(step => step.text)],
    };
  });
  return Response.json({ items, next: rows.length === 100 ? rows.at(-1)!.id : null }, { headers: mobileResponseHeaders(origin) });
}
