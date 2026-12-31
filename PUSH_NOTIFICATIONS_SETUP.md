# Push notification setup

No SQL migration is needed. Subscriptions, category preferences, duplicate tracking and rate limits are stored per player in the server-only `push` field of the existing Multiplayer world save in Supabase.

At ship time:

1. Check existing secret names with `fly secrets list -a realm-wars-server`. If a VAPID key pair is already configured, keeping that pair preserves existing subscriptions. Only replace it deliberately: devices subscribed with another key must enable notifications again.
2. Stage the secrets before deploying. The following command sends the generated keys without printing them:

```sh
node -e 'const fs=require("fs"); const k=JSON.parse(fs.readFileSync("/workspace/rw-backups/vapid-keys.json","utf8")); for(const n of ["VAPID_PUBLIC_KEY","VAPID_PRIVATE_KEY","VAPID_SUBJECT"]) process.stdout.write(n+"="+k[n]+"\n")' | fly secrets import --stage -a realm-wars-server
```

If keeping an existing key pair, set only `VAPID_SUBJECT=mailto:realm.wars.admin@gmail.com` with `fly secrets set --stage`.

3. Deploy the server and publish the client together, or deploy the server first so older settings remain compatible. Pushing to `main` runs both deployment workflows.
4. Verify the server health response has `pushEnabled: true`. In Multiplayer, open Settings > General, enable notifications and send a test notification. On iPhone and iPad, use iOS 16.4 or later and open the game from the Home Screen.

If either key is missing, push notifications are disabled and the game continues to run. If `VAPID_SUBJECT` is omitted, the server keeps using the previous contact address, `https://adimego.github.io/realm-wars/`. The server sends its public key to the client, so the client always subscribes with the key matching the server.

Each player receives at most three alliance-related or counted notifications per minute and eight per ten minutes through the alliance limiter. Existing personal, scouting and building notifications keep their own cooldowns and count toward this allowance. Additional alliance alerts wait for the next available notification and are combined into a summary if there are several. Alerts that were cancelled, disabled or seen while the player was active are not sent later.
