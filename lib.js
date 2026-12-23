const fs = require("fs");
const path = require("path");
const { pipeline } = require("stream/promises");
const { Readable } = require("stream");

const EXPORTS = {
  "application/vnd.google-apps.document": ["application/pdf", ".pdf"],
  "application/vnd.google-apps.spreadsheet": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"],
  "application/vnd.google-apps.presentation": ["application/pdf", ".pdf"],
  "application/vnd.google-apps.drawing": ["image/png", ".png"]
};

function getFileId(raw) {
  const s = String(raw || "").trim();
  if (/^[\w-]{15,}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (!["drive.google.com", "docs.google.com"].includes(u.hostname)) return null;
    const m = u.pathname.match(/\/(?:file|document|spreadsheets|presentation|drawings)\/d\/([\w-]+)/);
    return u.searchParams.get("id") || (m ? m[1] : null);
  } catch { return null; }
}

// Pairs "12. Title" with the link on the next line. If the list has numbered
// titles, links without one are skipped; otherwise every link is taken.
function parseList(text) {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const all = [];
  lines.forEach((line, i) => {
    if (!getFileId(line)) return;
    const m = (lines[i - 1] || "").match(/^(\d+)[.)]\s+(.+)$/);
    all.push({ url: line, id: getFileId(line), num: m ? Number(m[1]) : null, title: m ? m[2] : null });
  });
  const titled = all.filter(x => x.title);
  return { items: titled.length ? titled : all, skipped: titled.length ? all.filter(x => !x.title) : [] };
}

// Filenames are limited by bytes, and a Bengali letter takes 3.
function safeName(name, max = 200) {
  let s = String(name || "file").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/\s+/g, " ").trim();
  while (Buffer.byteLength(s) > max) s = Array.from(s).slice(0, -1).join("");
  return s.replace(/[. ]+$/, "") || "file";
}
function baseName(item) {
  if (!item.title) return null;
  return (item.num != null ? String(item.num).padStart(3, "0") + " - " : "") + safeName(item.title, 190);
}

async function openStream(id, drive) {
  if (drive) {
    const { data: meta } = await drive.files.get({ fileId: id, fields: "name,mimeType,trashed", supportsAllDrives: true });
    if (meta.trashed) throw new Error("File is in the trash");
    const fmt = EXPORTS[meta.mimeType];
    const res = fmt
      ? await drive.files.export({ fileId: id, mimeType: fmt[0] }, { responseType: "stream" })
      : await drive.files.get({ fileId: id, alt: "media", supportsAllDrives: true }, { responseType: "stream" });
    return { stream: res.data, name: fmt ? meta.name + fmt[1] : meta.name };
  }
  // No sign-in: works for files shared as "Anyone with the link".
  const res = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
    { signal: AbortSignal.timeout(15 * 60 * 1000) });
  const cd = res.headers.get("content-disposition") || "";
  if (!res.ok || !/attachment/i.test(cd)) {
    await res.body?.cancel();
    throw new Error(`Not downloadable without sign-in, or Google is limiting requests (HTTP ${res.status})`);
  }
  const m = cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="([^"]*)"/i);
  let name = m ? m[1] : "file";
  try { name = decodeURIComponent(name); } catch {}
  return { stream: Readable.fromWeb(res.body), name };
}

// Downloads one file completely (with retries) before returning its path.
async function download(item, dir, drive, tries = 3) {
  for (let t = 1; ; t++) {
    const part = path.join(dir, item.id + ".part");
    try {
      const { stream, name } = await openStream(item.id, drive);
      await pipeline(stream, fs.createWriteStream(part));
      let ext = path.extname(name).slice(0, 10);
      if (!ext) {
        const head = Buffer.alloc(4), fd = fs.openSync(part, "r");
        fs.readSync(fd, head, 0, 4, 0); fs.closeSync(fd);
        if (head.toString() === "%PDF") ext = ".pdf";
      }
      const base = baseName(item) || safeName(path.basename(name, path.extname(name)), 180) + " [" + item.id.slice(0, 6) + "]";
      const file = path.join(dir, base + ext);
      fs.renameSync(part, file);
      return file;
    } catch (e) {
      fs.rmSync(part, { force: true });
      if (t >= tries) throw e;
      await new Promise(r => setTimeout(r, 3000 * t));
    }
  }
}

function zip(files, out, notes) {
  const archiver = require("archiver");
  const archive = archiver("zip", { store: true });
  const done = pipeline(archive, out);
  for (const f of files) archive.file(f, { name: path.basename(f) });
  if (notes) archive.append(notes, { name: "DOWNLOAD-REPORT.txt" });
  archive.finalize();
  return done;
}

module.exports = { getFileId, parseList, safeName, download, zip };
