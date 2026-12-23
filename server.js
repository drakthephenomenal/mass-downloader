require("dotenv").config();

const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const morgan = require("morgan");
const { google } = require("googleapis");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { getFileId, parseList, download, zip } = require("./lib");

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(morgan("tiny"));
app.use(express.json({ limit: "5mb" }));
app.use(session({
  secret: process.env.SESSION_SECRET || "dev-only-change-me",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 12 * 60 * 60 * 1000
  }
}));
app.get("/parse.js", (_req, res) => res.type("js").send(
  [getFileId, parseList].join("\n")));
app.use(express.static(path.join(__dirname, "public")));

function oauthConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}
function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI || `http://localhost:${PORT}/auth/google/callback`
  );
}
function driveFor(req) {
  if (!req.session.tokens) return null;
  const auth = oauthClient();
  auth.setCredentials(req.session.tokens);
  auth.on("tokens", tokens => {
    req.session.tokens = { ...req.session.tokens, ...tokens };
  });
  return google.drive({ version: "v3", auth });
}
app.get("/api/status", (req, res) => {
  res.json({
    configured: oauthConfigured(),
    signedIn: Boolean(req.session.tokens),
    user: req.session.user || null
  });
});

app.get("/auth/google", (req, res) => {
  if (!oauthConfigured()) return res.status(503).send("Google OAuth is not configured. Follow the README setup instructions.");
  const auth = oauthClient();
  const url = auth.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/drive.readonly"
    ]
  });
  res.redirect(url);
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    const auth = oauthClient();
    const { tokens } = await auth.getToken(String(req.query.code || ""));
    auth.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: "v2", auth });
    const { data } = await oauth2.userinfo.get();
    req.session.tokens = tokens;
    req.session.user = { name: data.name, email: data.email, picture: data.picture };
    res.redirect("/");
  } catch (e) {
    console.error(e);
    res.status(500).send("Google sign-in failed. Check OAuth settings and redirect URI, then try again.");
  }
});

app.post("/auth/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.post("/api/inspect", async (req, res) => {
  const drive = driveFor(req);
  if (!drive) return res.status(401).json({ error: "Sign in with Google first." });
  const links = Array.isArray(req.body.links) ? req.body.links : [];
  if (!links.length || links.length > 1000) return res.status(400).json({ error: "Provide between 1 and 1,000 links." });

  const seen = new Set();
  const results = [];
  for (let i = 0; i < links.length; i++) {
    const id = getFileId(links[i]);
    if (!id) {
      results.push({ index: i, url: links[i], status: "invalid", error: "Not a supported Google Drive file link." });
      continue;
    }
    if (seen.has(id)) {
      results.push({ index: i, id, status: "duplicate", error: "Duplicate file link." });
      continue;
    }
    seen.add(id);
    try {
      const { data } = await drive.files.get({
        fileId: id,
        fields: "id,name,mimeType,size,webViewLink,trashed",
        supportsAllDrives: true
      });
      if (data.trashed) throw new Error("File is in the owner's trash.");
      results.push({
        index: i, id, name: data.name, mimeType: data.mimeType,
        size: Number(data.size || 0), url: data.webViewLink || links[i], status: "ready"
      });
    } catch (e) {
      const msg = e?.response?.data?.error?.message || e.message || "Could not access file.";
      results.push({ index: i, id, url: links[i], status: "error", error: msg });
    }
  }
  res.json({ results, total: links.length, ready: results.filter(x => x.status === "ready").length });
});

app.post("/api/download-zip", async (req, res) => {
  const drive = driveFor(req);
  if (!drive) return res.status(401).json({ error: "Sign in with Google first." });
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length || items.length > 1000) return res.status(400).json({ error: "No files selected or too many files." });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drivedrop-"));
  try {
    const files = [], failed = [];
    for (const item of items) {
      if (res.destroyed) return;
      const id = getFileId(item.id);
      if (!id) continue;
      const title = typeof item.title === "string" ? item.title : null;
      const num = Number.isInteger(item.num) ? item.num : null;
      try { files.push(await download({ id, title, num }, dir, drive)); }
      catch (e) { failed.push(`${title || id}: ${e.message}`); }
    }
    res.attachment("google-drive-downloads.zip");
    await zip(files, res, failed.join("\n"));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.status(500).json({ error: "ZIP creation failed." });
    else res.destroy();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

app.get("/health", (_req, res) => res.json({ ok: true }));
app.listen(PORT, () => console.log(`Bulk Downloader running at http://localhost:${PORT}`));
