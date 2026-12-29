# The Tedor website

One process runs everything: the bot, the API and the website. The data lives in
a private Telegram channel.

```
browser or Telegram ──> website (React) ──> FastAPI ──> services ──> SQLite (working copy)
                                              bot ───────────┘              │  saved seconds after a change
                                                                            ▼
                                                            pinned message in your private channel
```

## Pages

| Address | Who | What |
| --- | --- | --- |
| `#screen=home` | everyone | Pick a subject and grade, see tutors |
| `#screen=tutors`, `#screen=profile&ref=TDR-…` | everyone | Verified tutors, with filters |
| `#screen=jobs`, `#screen=job&ref=JOB-…` | everyone | Open jobs; applying needs a tutor profile |
| `#screen=parent` | everyone | Ask for a tutor. Sign-in comes last, answers are kept |
| `#screen=teach`, `#screen=tutor` | tutors | Apply, or edit an existing profile |
| `#screen=me` | signed in | Requests, applications, messages, unfinished forms |
| `#screen=support` | signed in | Write to the team |
| `#screen=admin` | `ADMIN_USER_IDS` | Tutors, documents, requests, jobs, applications, messages, database |

The bot's existing links (`#screen=tutor`, `#screen=parent`, `#screen=job&ref=…`) are unchanged.

## Set it up

1. **Create a private channel** just for the database, for example *Tedor Database*. Add the bot
   as an admin that can **post, edit and pin**. Everyone in this channel can download all your
   data, phone numbers included, so add nobody else.
2. Copy `.env.example` to `.env` and fill in at least:

   | Variable | Value |
   | --- | --- |
   | `BOT_TOKEN`, `BOT_USERNAME` | From BotFather |
   | `ADMIN_USER_IDS` | Your Telegram ID (send `/id` to the bot) |
   | `DATABASE_CHANNEL_ID` | The new channel, like `-1001234567890` |
   | `TUTOR_STORAGE_CHAT_ID`, `STUDENT_REQUEST_CHAT_ID`, `SUPPORT_CHAT_ID`, `JOB_POST_CHAT_ID` | Your existing channels |
   | `MINI_APP_JWT_SECRET` | `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
   | `MINI_APP_URL` | Where the site will be, with `https://`. Turns the Mini App on |

3. Build the site and start everything:

   ```bash
   pip install -r requirements.txt
   (cd mini-app && npm ci && npm run build)
   python run.py            # http://localhost:8000
   ```

**Already have data?** Keep your current `data/tutor_index.db` in place for the first start. It is
uploaded to the empty channel and is safe there from then on.

## The Mini App in Telegram

It is the same site, opened inside Telegram. There it recognises people without signing in, follows
their light or dark theme, uses Telegram's own main button and back button, can fill in their phone
number, and asks before closing a half-finished form.

1. **Put the site online with HTTPS** and set `MINI_APP_URL=https://your-address`. Telegram does not
   open `http://` or `localhost`. To try it from your computer, keep `python run.py`, `npm run dev` and `./tunnel.sh` (both in `mini-app/`) running, and use the
   address it prints.
2. **Restart the bot.** It sets the **Open Tedor** button beside the message box by itself, adds
   *Open the Tedor app* to `/start`, and answers `/app`.
3. **Optional: links from channels and other chats.** In BotFather choose your bot, then
   *Bot Settings > Configure Mini App > Enable Mini App*, and enter the same address. This also adds an
   *Open App* button to the bot's profile. Then set `MINI_APP_DIRECT_LINKS=true` and new job posts get
   *See this job in the app*.

| Link | Opens |
| --- | --- |
| `https://t.me/YourBot?startapp` | Home |
| `https://t.me/YourBot?startapp=tutors` | Tutors (also `jobs`, `teach`, `parent`, `me`, `support`) |
| `https://t.me/YourBot?startapp=job_JOB-000001` | One job |
| `https://t.me/YourBot?startapp=tutor_TDR-000001` | One tutor |

## Deploy

The `Dockerfile` builds the site and runs `python run.py`. Any host that runs one container works.
No disk or database add-on is needed. Three settings matter:

* **Exactly one instance**, always on. Telegram lets only one copy of a bot poll, and two would
  both write the database.
* Send `SIGTERM` and allow about 30 seconds to stop. That is when the last save happens.
* If the host replaces the server by starting the new one *before* stopping the old one, turn that
  off (often called zero-downtime or rolling deploys).

For local work on the pages, run `uvicorn app.api.server:app --reload` and `npm run dev`. Use
`run.py` for anything real: it is the only entry point that saves to the channel.

## The Telegram channel as the database

Bots cannot search or read back a channel's history. The one thing a bot can always fetch is the
channel's **pinned message**, so that is where the database is kept, as one compressed file.

* **On start** it is downloaded, checked, and used.
* **After a change** it is saved again, `DATABASE_CHANNEL_INTERVAL_SECONDS` later, and read back to
  confirm it arrived.
* **One message per day** is updated in place, so older days stay in the channel as backups.

What to expect:

* If the server dies without warning, changes from the last few seconds can be lost. A normal stop
  or redeploy loses nothing.
* The file can grow to 19 MB compressed, because bots cannot download more than 20 MB. The admin
  page shows the size. Past that, point `DATABASE_URL` at PostgreSQL; no other code changes.
* If the channel cannot be read, the server **refuses to start** rather than begin empty.

**Do not unpin or delete the pinned message.** To go back to an earlier day: stop the server, unpin
today's file, pin the older one, delete the local `data/` folder, start again. If a newer pinned
message still exists, unpin that too: Telegram reports the newest pinned message.

## Brand

The logo lives in `mini-app/public/` (`logo.svg`, `icon.svg` and the PNG icons) and in
`mini-app/src/components/Logo.tsx`. Colours are in `mini-app/tailwind.config.ts`, with the light and
dark values in `mini-app/src/index.css`. The logo's blue (`#1498e3`) and orange (`#fa7603`) are too
light for white text, so buttons use a deeper blue (`#0a6cb4`), or navy text on the orange.

## Signing in

* **Inside Telegram** people are recognised automatically.
* **In a browser**, *Continue with Telegram* opens the bot, which asks them to confirm a two-digit
  number. It works for people who have never used Tedor before.
* People already on file can ask for a six-digit code, sent to their Telegram.

Sessions last 24 hours. Changing `MINI_APP_JWT_SECRET` signs everybody out.

## Tests

```bash
python -m pytest
cd mini-app && npm test && npm run typecheck
```
