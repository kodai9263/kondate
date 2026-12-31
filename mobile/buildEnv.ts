// 認証先のない配布アプリが生成されることをビルド時点で防ぐ。
export function assertMobileBuildEnv(env: Record<string, string | undefined>) {
  for (const name of ["VITE_API_BASE_URL", "VITE_SUPABASE_URL"] as const) {
    if (!env[name]?.startsWith("https://")) throw new Error(`端末向けビルドにはHTTPSの${name}が必要です`);
  }
  if (!env.VITE_SUPABASE_ANON_KEY?.trim()) throw new Error("端末向けビルドにはVITE_SUPABASE_ANON_KEYが必要です");
}
