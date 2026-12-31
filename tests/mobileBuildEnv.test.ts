import { describe, expect, it } from "vitest";
import { assertMobileBuildEnv } from "../mobile/buildEnv";

const valid = { VITE_API_BASE_URL: "https://app.example", VITE_SUPABASE_URL: "https://db.example", VITE_SUPABASE_ANON_KEY: "test-public-key" };

describe("配布アプリの必須接続設定", () => {
  it("API・認証先・公開キーが揃えば許可する", () => {
    expect(() => assertMobileBuildEnv(valid)).not.toThrow();
  });
  it.each(["VITE_API_BASE_URL", "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"])("%sが欠けたら停止し、値を表示しない", name => {
    expect(() => assertMobileBuildEnv({ ...valid, [name]: "" })).toThrow(name);
  });
  it.each(["VITE_API_BASE_URL", "VITE_SUPABASE_URL"])("%sのHTTPを配布ビルドで拒否する", name => {
    expect(() => assertMobileBuildEnv({ ...valid, [name]: "http://localhost" })).toThrow(name);
  });
});
