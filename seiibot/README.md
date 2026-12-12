# SeiiBot

WhatsApp bot (Baileys v7, Node 20, TypeScript), same base as the Hackademy bot (`~/bot_wapp`).
Runs in **CT 102 `seiibot`** on **pve1** (`10.10.0.12`, vnet `lan10`), as service `seiibot`, in `/opt/seiibot`.

Only active in the **hackathon şeii** group (`GROUP_JID=120363431914687088@g.us`); it ignores every other chat. Anyone in the group can use it.

Commands so far: `/ping` (replies pong), `/whoami` (replies in the group with your JID/LID).

In private chats it is the **ticket assistant** for organizers and volunteers: see [docs/assistant.md](docs/assistant.md).

## Deploy
```sh
./deploy/deploy.sh          # build + copy to CT 102 + npm ci + restart
```

## Linking (once, or after a `loggedOut`)
Pairing codes are rejected by WhatsApp with Baileys 7.2.1 ("incorrect code" / "couldn't link"), so use the QR:
```sh
ssh home-pve1 'pct exec 102 -- sh -c "systemctl stop seiibot; rm -rf /opt/seiibot/auth/* /opt/seiibot/data/heartbeat; systemctl reset-failed seiibot; systemctl start seiibot"'
./deploy/show-qr.sh     # opens the QR as an image that updates itself; stops when the bot connects
```
On the bot's phone (+40 759 389 042): WhatsApp → Settings → Linked devices → Link a device → scan.

The group IDs are listed in the log at every connect (`"msg":"grupuri"`) if `GROUP_JID` ever needs to change.
Debugging the connection: `BAILEYS_LOG_LEVEL=debug` in `.env` (set it back to `warn` afterwards, because it floods the journal).

## Local dev
```sh
cp .env.example .env && npm i && npm run dev   # its own auth/; don't use the same number as production at the same time
```
