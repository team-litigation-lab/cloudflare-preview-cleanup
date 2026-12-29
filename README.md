# Cloudflare preview cleanup

Once a day, deletes old branch previews across every project in the Cloudflare account. The account can hold only 500 storage slots, and each preview of an app with a Durable Object uses at least one. When they run out, new previews and new apps fail to deploy.

- It deletes a preview when it holds storage and has had no deployment for 14 days. Test data in that preview is deleted with it.
- It never touches live apps, and it keeps any preview whose history it can't read.
- Pushing to a branch again recreates its preview, with empty data.

## Turn it on

It does nothing until this repository has the token.

1. In Cloudflare: **My Profile > API Tokens > Create Token > Create Custom Token**, with the account permission **Workers Scripts: Edit**, for this account only.
2. In this repository: **Settings > Secrets and variables > Actions > New repository secret**, named `CLOUDFLARE_API_TOKEN`.
3. To see what it would delete, open **Actions > Preview cleanup > Run workflow** and leave the box ticked. The daily run, at 09:23 UTC, deletes for real.

If a run fails, GitHub emails you. The 14 days are set in `cleanup.js`. Tests: `npm test`.
