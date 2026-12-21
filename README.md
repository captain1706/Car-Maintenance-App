# Car Tracker

Maintenance schedule, service log, receipts and costs for a 2022 VW Jetta and a 2022 Toyota RAV4 Hybrid.

The app is a PWA served by a self-hosted [PocketBase](https://pocketbase.io) in one Docker container on the homelab. Both of us sign in and see the same data on every device. Each device keeps an offline copy, and changes sync when the device is back online.

| Desktop | Phone (OLED dark) |
|---|---|
| ![Desktop home](docs/screenshots/desktop-home-light.png) | ![Phone timeline](docs/screenshots/mobile-timeline-dark.png) |

## How it fits together

```
phone / laptop ──HTTPS──> Cloudflare (Access: 2 emails) ──Tunnel──> cloudflared container
                                                                        │ http://<LAN IP>:8095
                                                                        ▼
                                              car-tracker container (PocketBase 0.40.6)
                                                ├─ /          the PWA        (pb_public/)
                                                ├─ /api/      REST API
                                                ├─ /_/        admin dashboard
                                                └─ /pb/pb_data → /DATA/AppData/car-tracker/pb_data (host)
```

| Path | What it is |
|---|---|
| `Dockerfile` | Multi-stage build. Downloads the pinned PocketBase release from GitHub, checks it against the release checksums, and copies in the migrations and the app. Runs as uid 1000. |
| `docker-compose.yml` | `build: .`, port `8095`, data volume at `/DATA/AppData/car-tracker/pb_data`. |
| `update.sh` | `git pull` + `docker compose up -d --build` + status. |
| `pb_migrations/` | Schema. Applied automatically every time the container starts. |
| `pb_public/` | The PWA (plain ES modules, no build step). |
| `pb_public/js/config.js` | Collection names (`car_` prefix), API base URL and storage keys, all in one place. |

### Collections

All collections start with `car_`:

| Collection | Contents |
|---|---|
| `car_users` | The two logins. Sign-up is disabled. |
| `car_cars` | One record per car: odometer, odometer date, notes. The schedules, colors and labels ship with the app in `js/cars.js`. |
| `car_log_entries` | Service entries: date, item, mileage, service cost, DIY or shop, notes. |
| `car_parts` | Parts and supplies bought for an entry. |
| `car_tools` | Shared tools and equipment (floor jack, torque wrench...). Bought once, for all cars or chosen cars. Log entries list the tools they used without adding cost. In Costs, "Both cars" counts a tool once; a single car shows its share (price ÷ number of cars it's for). |
| `car_receipts` | Receipt photos and PDFs. These are protected files that need a short-lived token, so a copied link stops working within minutes. |

Only `car_users` accounts can read or write the car data. Superusers (the dashboard) can see everything.

### Offline and sync

- Everything is cached in IndexedDB on each device, and the app shell is cached by the service worker, so the app opens and works with no connection.
- Edits are saved on the device first and queued. The device pushes the queue whenever it's online, then pulls everything back. Syncs happen when the app opens, when it comes back online, when you switch back to it, and every 30 seconds while it's open. The circle-arrows button in the header syncs right away. Its dot is green when synced, yellow when offline or waiting, and red when there's a problem.
- If two devices change the same thing while offline, the **last write wins, per entry**. An entry is saved together with its parts and receipts, so the later edit of an entry wins as a whole. The two edits are never mixed. The odometer and notes for a car work the same way.
- Receipt thumbnails are downloaded in the background so the timeline works offline. A full-size receipt is downloaded the first time you open it and kept after that.

---

## One-time homelab setup

All commands run in the ZimaOS terminal. If you're logged in as a normal user (not root), put `sudo` in front of commands that change ownership or use `docker`, and in front of `./update.sh`. Replace `192.168.1.50` with the homelab's LAN IP.

### 1. Create a read-only GitHub token

The homelab only needs to **read** this one private repository.

1. On GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Token name:** `homelab car-tracker (read-only)`.
3. **Resource owner:** your account. **Expiration:** pick a date, at most a year out, and put a reminder in your calendar.
4. **Repository access:** *Only select repositories* → `Car-Maintenance-App`.
5. **Permissions → Repository permissions → Contents: Read-only.** GitHub adds *Metadata: Read-only* automatically. Leave everything else at *No access*.
6. Click **Generate token** and copy it. You only see it once. Don't save it anywhere else.

### 2. Clone the repo and store the token in git's credential store

ZimaOS can replace the system files when it updates, but `/DATA` is kept. So both the checkout and the credentials file go under `/DATA/AppData/car-tracker`.

```bash
mkdir -p /DATA/AppData/car-tracker
```

```bash
cd /DATA/AppData/car-tracker && touch .git-credentials && chmod 600 .git-credentials
```

```bash
git clone -c credential.helper="store --file=/DATA/AppData/car-tracker/.git-credentials" https://github.com/captain1706/Car-Maintenance-App.git repo
```

When git asks, enter your GitHub username, then paste the token as the password. Git saves it to `/DATA/AppData/car-tracker/.git-credentials` (readable only by root). The `-c` setting is stored in `repo/.git/config`, so later `git pull`s and `./update.sh` use the token without asking again. The token is never part of the repo.

**If ZimaOS has no `git` command**, run git in a container for the clone. `update.sh` does this by itself when git is missing.

```bash
alias git='docker run --rm -it -v /DATA/AppData/car-tracker:/DATA/AppData/car-tracker -w "$PWD" alpine/git:v2.52.0'
```

Then run the same `git clone` command as above.

**When the token expires**, generate a new one the same way, then delete the stored one:

```bash
rm /DATA/AppData/car-tracker/.git-credentials && touch /DATA/AppData/car-tracker/.git-credentials && chmod 600 /DATA/AppData/car-tracker/.git-credentials
```

Then run the pull once by hand. It asks for the username and token again and saves them.

```bash
cd /DATA/AppData/car-tracker/repo && git pull
```

### 3. First start

Create the data folder **outside** the checkout. PocketBase runs as uid 1000 in the container, so that user has to own the folder:

```bash
mkdir -p /DATA/AppData/car-tracker/pb_data && sudo chown 1000:1000 /DATA/AppData/car-tracker/pb_data
```

Build and start:

```bash
cd /DATA/AppData/car-tracker/repo && sudo ./update.sh
```

The first build downloads PocketBase 0.40.6 and takes a minute. It should finish with `car-tracker ... Up ... (healthy)`. To use a port other than 8095, create `/DATA/AppData/car-tracker/repo/.env` with `CAR_TRACKER_PORT=8096` in it (this file is git-ignored).

Now create the dashboard admin (a PocketBase "superuser"). Do this right away: until a superuser exists, the setup link in the container log lets whoever opens it create one.

```bash
cd /DATA/AppData/car-tracker/repo && sudo DOCKER_CONFIG=/DATA/.docker docker compose exec car-tracker /pb/pocketbase superuser upsert admin@example.com 'use-a-long-unique-password'
```

Check it from a computer on your LAN: `http://192.168.1.50:8095` should show the Car Tracker sign-in screen, and `http://192.168.1.50:8095/_/` the PocketBase dashboard.

### 4. Cloudflare Tunnel public hostname

Your existing `cloudflared` container runs on its own Docker network, so point the tunnel at the homelab's **LAN IP**, not at `localhost`.

1. In the Cloudflare **Zero Trust** dashboard, open **Networks → Tunnels**, select your tunnel and click **Configure**.
2. Open the **Public Hostname** tab (newer dashboards call it **Published application routes**) and click **Add a public hostname**.
3. **Subdomain:** `cars`, **Domain:** `patelvault.com`, **Path:** leave it empty.
4. **Service type:** `HTTP`, **URL:** `192.168.1.50:8095` (your LAN IP and port).
5. Save. `https://cars.patelvault.com` now reaches the app. Set up Access (next step) before you share the link.

### 5. Cloudflare Access (only the two of you)

1. In Zero Trust, open **Access → Applications → Add an application → Self-hosted**.
2. **Application name:** `Car Tracker`. **Session duration:** `1 month`, so you aren't asked to sign in again every day.
3. **Public hostname:** subdomain `cars`, domain `patelvault.com`. Leave the path empty so the app, the API and the `/_/` dashboard are all protected.
4. Add a policy: **Policy name** `Family`, **Action** `Allow`, **Include → Emails:** your email and your wife's email (two entries).
5. **Login methods:** One-time PIN works with any email. Turn on Google as well if you both use Google accounts. Save.

When the Access session runs out, the app shows "offline" and keeps working from the copy on the device. Reload the page once, or reopen it from the home screen, to sign in to Access again, and everything syncs. The manifest is loaded with credentials, so "Install app" or "Add to Home Screen" works behind Access.

### 6. Create the two app logins

1. Open `https://cars.patelvault.com/_/` and sign in with the superuser from step 3.
2. Open **Collections → car_users → New record**.
3. Fill in **email**, **password** (and confirm it) and, if you like, **name**. Turn on **verified**. Click **Create**.
4. Repeat for the second person.

Using the same emails as in Cloudflare Access is easiest, but nothing requires it. To change a password later, edit the record in the same place.

### 7. Restore your backup (one time)

1. In the **old** app on your phone, open **Settings → Download backup (.json)**. This is the version 3 file, with receipts included as data URLs.
2. Open `https://cars.patelvault.com`, sign in, and go to **Settings → Import a backup**. Pick **Replace everything** for a full restore (or **Add to what's already there** to add extra history without deleting anything), then choose the file and confirm.
3. Wait for "Imported N entries, N parts and N receipts". In **Replace everything** mode, if something goes wrong you can safely run it again. In **Add** mode, running it twice adds the entries twice.
4. Install the app: **Add to Home Screen** on iPhone, **Install app** on Android or desktop Chrome. On your wife's phone, just sign in. Her data comes down automatically.

The old app stored its data on a different web address, so it stays where it was. Delete it once you've checked that everything came across.

### 8. Back up `pb_data`

Everything (database and receipt files) is in `/DATA/AppData/car-tracker/pb_data`. Two options; use both if you can.

**Automatic (PocketBase built-in):** In the dashboard, open **Settings → Backups**, turn on automatic backups (for example cron `0 3 * * *`, keep 7). The zips are written to `pb_data/backups/`, which is on the same disk, so copy that folder to another machine or NAS share now and then. You can also restore a zip from that page.

**Manual cold copy** (stops the app for a few seconds, so the database files are consistent):

```bash
cd /DATA/AppData/car-tracker/repo && docker compose stop && tar -czf /DATA/AppData/car-tracker/pb_data-$(date +%F).tar.gz -C /DATA/AppData/car-tracker pb_data && docker compose start
```

To restore a cold copy, stop the container, move the current `pb_data` aside, extract the archive in `/DATA/AppData/car-tracker`, check ownership with `chown -R 1000:1000 pb_data`, and start the container again.

The in-app **Download backup (.json)** still works and gives you a portable copy with receipts.

---

## Updating

Updates are deployed by hand. Nothing updates itself.

```bash
cd /DATA/AppData/car-tracker/repo && sudo ./update.sh
```

`update.sh` does the following:

1. Tags the running image as `car-tracker:previous`.
2. Runs `git pull --ff-only`.
3. Runs `docker compose up -d --build`. New migrations in `pb_migrations/` apply automatically when the container starts.
4. Waits for the health check, then prints the container status and the last log lines.

Phones pick up the new app version the next time they open it online.

**Upgrading PocketBase:** read the [PocketBase changelog](https://github.com/pocketbase/pocketbase/blob/master/CHANGELOG.md) first. Change `PB_VERSION` in `docker-compose.yml` and in the `Dockerfile`, commit, back up `pb_data`, then run `./update.sh`.

## Rolling back

**Fast: go back to the image that ran before the last update.**

```bash
cd /DATA/AppData/car-tracker/repo && docker image tag car-tracker:previous car-tracker:local && docker compose up -d --no-build
```

This only goes back one update. The next `./update.sh` builds from the latest code again.

**To a specific commit:**

```bash
cd /DATA/AppData/car-tracker/repo && git log --oneline -15
```

```bash
git checkout <commit> && docker compose up -d --build
```

To return to the latest version afterwards:

```bash
git checkout main && ./update.sh
```

**If the bad update changed the schema** (it added a file in `pb_migrations/`), rolling back the code does **not** undo the database change. Restore the `pb_data` backup you took before updating (see step 8). That's why it's worth backing up before every update that touches `pb_migrations/`.

---

## Security notes

- No secrets in the repo. The GitHub token lives only in `/DATA/AppData/car-tracker/.git-credentials` on the homelab (mode 600). Passwords live only in PocketBase.
- The token is fine-grained, limited to this repository, and has *Contents: read-only*, so the homelab can't push.
- Cloudflare Access sits in front of everything (app, API, dashboard) and allows exactly two emails. PocketBase then requires a `car_users` login. Public sign-up is off for `car_users` and for PocketBase's default `users` collection.
- Receipt files are protected: they can only be downloaded with a short-lived file token.
- The app contains no names, VINs or addresses. Downloaded backup files do contain your records, so `.gitignore` excludes `car-maintenance-backup-*.json`. Don't commit them.
- The container runs as an unprivileged user (uid 1000), and the PocketBase binary is checked against the release's published checksums at build time.

## Merging into another PocketBase app later

- Copy `pb_migrations/1796000000_car_collections.js` into the other app's migrations. Skip the two `*_standalone_*` files: they change instance-wide settings and disable sign-up on the default `users` collection.
- Copy `pb_public/` into a subfolder of the other app's `pb_public` (for example `pb_public/cars/`). All asset paths are relative.
- To use that app's existing users instead of `car_users`, change the collection rules and `collections.users` in `pb_public/js/config.js`. If the API is on a different origin, set `apiBase` there too.

## Local development

Download PocketBase 0.40.6 for your OS and run it from the repo root:

```bash
./pocketbase serve --dir ./pb_data --migrationsDir ./pb_migrations --publicDir ./pb_public
```

Then create a superuser with `./pocketbase superuser upsert ... --dir ./pb_data` and add a `car_users` record in the dashboard at `http://127.0.0.1:8090/_/`. `pb_data/` is git-ignored.
