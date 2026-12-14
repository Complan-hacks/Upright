import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import { handleLeaderboardRequest } from "./api/leaderboard.js";

function devLeaderboardPlugin() {
  let memJson = null;
  let memEtag = "dev-0";
  let version = 0;

  return {
    name: "dev-leaderboard-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/api/leaderboard", async (req, res, next) => {
        try {
          const host = req.headers.host || "127.0.0.1";
          const url = new URL(req.originalUrl || req.url, `http://${host}`);
          const chunks = [];
          for await (const chunk of req) {
            chunks.push(chunk);
          }
          const bodyStr = Buffer.concat(chunks).toString("utf8");
          const webReq = new Request(url.toString(), {
            method: req.method,
            headers: req.headers,
            ...(req.method !== "GET" && req.method !== "HEAD" && bodyStr
              ? { body: bodyStr }
              : {}),
          });

          const blobApi = {
            async get() {
              if (!memJson) return null;
              return {
                statusCode: 200,
                stream: new Response(memJson).body,
                blob: { etag: memEtag },
              };
            },
            async put(_pathname, content) {
              memJson = String(content);
              version += 1;
              memEtag = `dev-${version}`;
              return { pathname: _pathname, etag: memEtag };
            },
          };

          const webRes = await handleLeaderboardRequest(webReq, { blobApi });
          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });
          res.end(await webRes.text());
        } catch (err) {
          next(err);
        }
      });
    },
  };
}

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

function collectRelativeFiles(dir, baseDir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRelativeFiles(full, baseDir));
    } else if (entry.isFile() && entry.name !== "sw.js") {
      const rel = path.relative(baseDir, full).replace(/\\/g, "/");
      results.push(`./${rel}`);
    }
  }
  return results;
}

function pwaPrecachePlugin() {
  return {
    name: "pwa-precache-sw",
    apply: "build",
    closeBundle() {
      const distDir = path.resolve(process.cwd(), "dist");
      const swPath = path.join(distDir, "sw.js");
      if (!fs.existsSync(swPath)) {
        return;
      }
      const urls = ["./", ...collectRelativeFiles(distDir, distDir).sort()];
      const hash = crypto
        .createHash("sha256")
        .update(urls.join("|"))
        .update(String(Date.now()))
        .digest("hex")
        .slice(0, 10);
      const cacheName = `upright-${hash}`;

      const swSrc = fs
        .readFileSync(swPath, "utf8")
        .replace("__UPRIGHT_CACHE_VERSION__", cacheName)
        .replace("__UPRIGHT_PRECACHE_URLS__", JSON.stringify(urls, null, 2));
      fs.writeFileSync(swPath, swSrc);
    },
  };
}

export default defineConfig({
  plugins: [devTestClipsPlugin(), devLeaderboardPlugin(), pwaPrecachePlugin()],
});
