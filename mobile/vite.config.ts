import { defineConfig, loadEnv } from "vite";
import { assertMobileBuildEnv } from "./buildEnv";

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  if (command === "build") assertMobileBuildEnv(env);
  return {
    resolve: { dedupe: ["react", "react-dom"] },
    server: {
      port: 5173,
      proxy: { "/api": "http://localhost:3000" },
    },
  };
});
