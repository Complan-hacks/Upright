import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";

function devTestClipsPlugin() {
  return {
    name: "dev-test-clips",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__dev/clips", (_req, res) => {
        const clipsDir = path.resolve(process.cwd(), "test-clips");
        let files = [];
        try {
          files = fs
            .readdirSync(clipsDir)
            .filter((name) => /\.(mp4|webm|mov)$/i.test(name))
            .sort();
        } catch {
          files = [];
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ clips: files }));
      });
    },
  };
}

export default defineConfig({
  plugins: [devTestClipsPlugin()],
});
