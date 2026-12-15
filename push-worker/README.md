# Mufradat push server

A Cloudflare Worker that sends the daily 8:30 AM reminder (Malaysia time) to every device that turned it on. It is free on Cloudflare's free plan and needs no secrets: it creates its own signing keys the first time it runs and keeps them in KV.

## Set it up (Cloudflare dashboard, about 5 minutes)

1. **Create the storage.** In the Cloudflare dashboard, go to **Storage & databases → Workers KV → Create**. Name it `mufradat-subs`.
2. **Create the Worker.** Go to **Workers & Pages → Create → Start with Hello World**. Name it `mufradat-push` and click **Deploy**.
3. **Paste the code.** Click **Edit code**, delete everything in `worker.js`, paste in the contents of [worker.js](worker.js), then click **Deploy**.
4. **Connect the storage.** On the Worker, open **Bindings → Add binding → KV namespace**. Set the variable name to `SUBS` (exactly) and pick `mufradat-subs`. Save.
5. **Schedule it.** On the Worker, open **Settings → Trigger events → Add → Cron triggers**. Enter `30 0 * * *` and save. Cron runs in UTC, so 00:30 UTC is 8:30 AM in Malaysia.
6. **Check it.** Open the Worker's address (`https://mufradat-push.<your-name>.workers.dev`). It should say "Mufradat push server is running. Devices subscribed: 0".
7. Put that address in `PUSH_SERVER` at the top of `app.js`, with no trailing slash.

## Turn on the reminder on a device

Open Mufradat from its Home Screen icon (iOS 16.4 or later), go to **Learned → Daily reminder → Turn on daily reminder**, and allow notifications. Then use **Send a test notification**. Do this once on each device.

## Change the time

Edit the cron trigger. It is in UTC: subtract 8 hours from Malaysia time. For example, 9:00 PM is `0 13 * * *`.
