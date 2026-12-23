require("dotenv").config();
const fs = require("fs");
const http = require("http");
const { parseList, download, zip } = require("./lib");

async function signIn() {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret || id === "your-oauth-client-id") return null;
  const { google } = require("googleapis");
  const redirect = process.env.GOOGLE_REDIRECT_URI || "http://localhost:3000/auth/google/callback";
  const auth = new google.auth.OAuth2(id, secret, redirect);
  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const c = new URL(req.url, redirect).searchParams.get("code");
      if (!c) { res.statusCode = 404; return res.end(); }
      res.end("Signed in. You can close this tab.");
      server.close(); resolve(c);
    }).on("error", reject).listen(Number(new URL(redirect).port || 80), () => {
      console.log("Open this link to sign in:\n" + auth.generateAuthUrl({ scope: ["https://www.googleapis.com/auth/drive.readonly"] }));
    });
  });
  auth.setCredentials((await auth.getToken(code)).tokens);
  return google.drive({ version: "v3", auth });
}

(async () => {
  const list = process.argv[2] || "links.txt";
  const { items, skipped } = parseList(fs.readFileSync(list, "utf8"));
  if (!items.length) throw new Error("No Drive links found in " + list);
  console.log(`${items.length} files to download (${skipped.length} untitled link(s) skipped)`);
  const drive = await signIn();
  fs.mkdirSync("downloads", { recursive: true });
  const stateFile = "downloads/.done.json";
  let done = {};
  try { done = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
  const files = [], failed = [];
  for (const [i, item] of items.entries()) {
    const key = `${item.id}|${item.num}|${item.title}`;
    const label = `[${i + 1}/${items.length}] ${item.title || item.id}`;
    try {
      if (!done[key] || !fs.existsSync(done[key])) {
        done[key] = await download(item, "downloads", drive);
        fs.writeFileSync(stateFile, JSON.stringify(done));
      }
      files.push(done[key]);
      console.log("OK   " + label);
    } catch (e) {
      failed.push(`${item.num ?? ""} ${item.title || ""}\n${item.url}\n${e.message}`);
      console.log("FAIL " + label + " - " + e.message);
    }
  }
  if (files.length) await zip(files, fs.createWriteStream("Downloads.zip"), failed.join("\n\n"));
  console.log(`\nDone: ${files.length} downloaded, ${failed.length} failed.` + (files.length ? " Saved Downloads.zip" : ""));
  if (failed.length) { console.log("Run the same command again to retry the failed ones."); process.exitCode = 1; }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
