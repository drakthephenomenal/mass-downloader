# One command

    npm run all

Downloads every titled link in links.txt into Downloads.zip. No sign-in needed for files shared as 'Anyone with the link'. For private files, set up .env (below) first. Run again to resume.

# DriveDrop — Google Drive Bulk Downloader

A small web app that accepts Google Drive file links (public and private), checks access using the signed-in Google account, downloads accessible files, and streams them into one ZIP archive.

## Requirements

- Node.js 20 or newer
- A Google account
- A Google Cloud project with the **Google Drive API** enabled
- OAuth 2.0 Web application credentials

## 1. Configure Google OAuth

1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Create/select a project and enable **Google Drive API**.
3. Configure the OAuth consent screen. Add your Google account as a test user while the app is in Testing.
4. Create an OAuth client ID with application type **Web application**.
5. Add this Authorized redirect URI for local testing:

   `http://localhost:3000/auth/google/callback`

6. Copy the Client ID and Client Secret.

Google may require app verification or additional consent-screen configuration before a public production launch. The app requests read-only Drive access (`drive.readonly`); it never requests permission to edit or delete files.

## 2. Run locally

```bash
npm install
cp .env.example .env
```

Edit `.env` and set:

```env
PORT=3000
SESSION_SECRET=use-a-long-random-secret
GOOGLE_CLIENT_ID=your-client-id
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REDIRECT_URI=http://localhost:3000/auth/google/callback
```

Then start:

```bash
npm start
```

Open `http://localhost:3000` and sign in with Google.

## 3. Use it

- Paste one Drive file link per line, or upload a `.txt` / `.csv` file.
- Click **Check links**.
- Review accessible files and errors.
- Click **Download ready files as ZIP**.

Supported link forms include:
- `https://drive.google.com/file/d/FILE_ID/view`
- `https://drive.google.com/open?id=FILE_ID`
- `https://docs.google.com/document/d/FILE_ID/edit`
- `https://docs.google.com/spreadsheets/d/FILE_ID/edit`
- `https://docs.google.com/presentation/d/FILE_ID/edit`

## Access and file types

- **Public files:** downloadable if Google Drive API can read the file.
- **Private files:** downloadable only if the Google account used to sign in has access.
- Shared drives: supported where the signed-in account has permission.
- Google Docs export as PDF, Sheets as XLSX, Slides as PDF, and Drawings as PNG.
- Ordinary files are downloaded in their original format.
- Folder links are not recursively downloaded; provide individual file links.

## Production deployment notes

This is a starter app, not a hosted service. Before deploying publicly:
- Use HTTPS and set `NODE_ENV=production`.
- Use a persistent, secure session store instead of Express's in-memory default.
- Store OAuth secrets in the hosting provider's secret manager; never commit `.env`.
- Add rate limiting, per-user quotas, maximum total download size, and background jobs for very large batches.
- Consider Google OAuth verification if you will serve users outside your own test account.
- Review Google API and OAuth policies and your applicable privacy obligations.

## Troubleshooting

- **403 / insufficient permissions:** sign in with an account that can open the file; check Drive API is enabled.
- **404 / file not found:** verify the link and that the file has not been deleted.
- **OAuth redirect_uri_mismatch:** the redirect URI in Google Cloud must exactly match `GOOGLE_REDIRECT_URI`.
- **App not configured:** copy `.env.example` to `.env` and fill in your OAuth credentials.
