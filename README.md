# SpiderBytes+

Every SpiderBytes post, sorted into Today, This week, and Deadlines, with a liquid glass look over University of Richmond blue and red.

On the first visit the site asks which category to see first. The latest issue then shows as swipe cards: right saves, left skips, tap for details, and undo steps back. Saved posts and swipe progress stay in that browser only, so no accounts are needed. Saved events and deadlines can go to Google Calendar (a link) or Apple Calendar (an .ics file, which Outlook also opens), one at a time or all at once at the end of the Saved list.

The contact form at the bottom asks for an email and a message. It never shows who runs the site. Messages land in the Supabase messages table and show up in the Messages tab of the admin desk.

The site is plain HTML, CSS and JavaScript with no build step. Posts live in a free Supabase database. Only emails on the admins list can publish.

## Files

| File | What it does |
| --- | --- |
| index.html, app.js | The public site |
| admin.html, admin.js | The admin desk at /admin |
| styles.css | The liquid glass theme (Richmond blue #000066 and red #990000) |
| parser.js | Reads a pasted SpiderBytes email into posts |
| shared.js | Dates, categories and the Supabase connection |
| config.js | Your Supabase URL and anon key go here |
| sample.js | The September 21 issue, used until Supabase is connected |
| assistant.js | The Ask chat helper. Add words to TOPICS or answers to HELP to teach it |
| tests/assistant.test.mjs | 101 checks for the assistant. Run with node tests/assistant.test.mjs |
| calendar.js | Google Calendar links and Apple .ics files, in New York time |
| supabase/schema.sql | Creates the posts, admins and messages tables and the security rules |
| automation/inbox_to_posts.py | The inbox bot: posts every SpiderBytes email you forward to it (see section 4) |
| automation/spiderbytes_parser.py | The same email reader as parser.js, in Python |
| automation/.env.example | The bot's settings, to copy into automation/.env |
| automation/tests/ | 33 checks for the bot. Run with python3 -m unittest discover automation/tests |
| .github/workflows/inbox-to-posts.yml | Runs the bot on GitHub every 20 minutes, midnight to 11 AM |

## 1. Set up Supabase (about 15 minutes, once)

1. Go to supabase.com, sign up (signing in with GitHub is easiest), and click New project. Name it spiderbytes-plus, make a strong database password and save it somewhere, pick the East US region, and wait about two minutes while it sets up.
2. In the left sidebar open SQL Editor, click New query, paste all of supabase/schema.sql, change you@example.com on the last line to your email, and click Run. "Success. No rows returned" means it worked. You can see the new tables under Table Editor.
3. Open Authentication, then Users, then Add user, then Create new user. Use the same email and a strong password, and tick Auto Confirm User. This is your admin login.
4. In the Authentication settings, find "Allow new users to sign up" and turn it off, so nobody else can make an account.
5. Click Connect at the top of the project (or Project Settings, then API Keys). Copy the Project URL and the Publishable key (it starts with sb_publishable_) into config.js.

Only the publishable key goes in config.js. It is safe on a public website because the rules in schema.sql decide what it can do. Never put the secret key (sb_secret_) in any file on the site.

On the free plan Supabase pauses a project after about a week with almost no activity, and emails you first. Daily posting and normal visits keep it awake. If it ever pauses, open the dashboard and click Resume project; nothing is lost.

## 2. Put it online with Vercel

1. Make a GitHub repository and upload every file in this folder.
2. On vercel.com, choose Add New, then Project, and import the repository.
3. Framework preset: Other. Leave the build command empty. Click Deploy.

Every push to GitHub redeploys the site in under a minute. You can also add your own domain under Settings, then Domains.

Other free hosts that work the same way, since this is a static site:

* Netlify: drag the folder onto app.netlify.com/drop. Easiest with no GitHub.
* Cloudflare Pages: very fast, free, connects to GitHub.
* GitHub Pages: free, but /admin must be opened as /admin.html.

## Your daily routine

Posting does not touch GitHub or Vercel. Posts live in Supabase, so they show up on the site the moment you publish.

1. Open yoursite/admin (bookmark it, or add it to your phone's home screen).
2. Paste an email: open that day's SpiderBytes email, select all, copy, paste. Check the preview and click Publish. About two minutes.
3. Glance at the Messages tab.

You only push to GitHub when you change how the site looks or works. Vercel rebuilds automatically after each push.

## 3. Post as the admin

Open yoursite/admin and sign in.

* Paste an email: open the SpiderBytes email, select all, copy, paste. Check the preview, untick anything you don't want, pick the issue date, then Publish. Pasting the same email twice is safe because posts are matched by message number.
* Add one post: fill in title, category, when, where and link. Use this for anything not in the email.
* Recent posts: delete a post by tapping Delete twice.
* Messages: read contact form messages. Reply opens your email app with their address filled in. Mark done hides it from the To answer list.

Already ran schema.sql before the contact form existed? Run the whole file again. It is safe to rerun and only adds what is missing.

To add another admin, insert their email into the admins table in Supabase and create a user for them the same way as step 1.3.

You can also add or edit rows directly in Supabase under Table Editor, then posts.

## 4. Post by forwarding the email (optional, about 20 minutes to set up)

Instead of pasting, forward the SpiderBytes email to a bot inbox. A Python script checks that inbox, makes sure the forward really came from you, splits the email into posts with the same rules as the admin page, and publishes them. You get a reply listing what went live.

The script signs in as its own admin account, exactly like you do on the admin page, so it only needs the publishable key. It never needs the secret key.

### 4.1 Make the bot's inbox

1. Make a new personal Gmail account for the bot, for example spiderbytesplus.bot@gmail.com. It has to be a personal account: UR's Google accounts don't allow app passwords.
2. In that account, turn on 2-Step Verification (Google Account, then Security).
3. Open myaccount.google.com/apppasswords, make an app password called SpiderBytes+, and copy the 16 letters. This is IMAP_PASSWORD. Gmail has IMAP on by default.

### 4.2 Make the bot an admin on the site

1. In Supabase, open Authentication, then Users, then Add user, then Create new user. Use an email for the bot (it can be the Gmail above) and a long random password, and tick Auto Confirm User. These are BOT_EMAIL and BOT_PASSWORD.
2. In SQL Editor, run this with the bot's email:

```
insert into public.admins (email) values ('spiderbytesplus.bot@gmail.com') on conflict do nothing;
```

### 4.3 Try it on your computer

1. Copy automation/.env.example to automation/.env and fill it in. ALLOWED_SENDERS is your own richmond.edu address. The .gitignore keeps .env off GitHub.
2. Read the sample issue without publishing anything:

```
python3 automation/inbox_to_posts.py --file automation/tests/fixtures/sample_email.txt --dry-run
```

3. Forward today's SpiderBytes to the bot's Gmail, then run `python3 automation/inbox_to_posts.py --dry-run` to see what it would post, and `python3 automation/inbox_to_posts.py` to post it for real.

Python 3.9 or newer is all it needs. No packages to install.

### 4.4 Run it on its own with GitHub Actions

1. In your GitHub repository, open Settings, then Secrets and variables, then Actions. Add these repository secrets with the same values as your .env: IMAP_USER, IMAP_PASSWORD, ALLOWED_SENDERS, SUPABASE_URL, SUPABASE_KEY, BOT_EMAIL, BOT_PASSWORD. Under the Variables tab, add SITE_URL if you want the reply email to link to the site.
2. Push. The workflow in .github/workflows runs every 20 minutes from midnight to about 11 AM Richmond time. To check right away, open the Actions tab, pick Post forwarded SpiderBytes, and click Run workflow.

After that your whole routine is: open SpiderBytes on your phone, tap Forward, send it to the bot. Within 20 minutes it is live and you get a reply.

If you want zero taps, try a filter in your UR Gmail that forwards mail from SpiderBytes to the bot. UR may block forwarding outside richmond.edu; if so, forward by hand.

### What the bot accepts

* Only mail from ALLOWED_SENDERS. Someone else's forward is filed under SpiderBytes-Skipped and nothing is posted.
* Only mail Gmail confirmed really came from that address (a DMARC or DKIM pass). A fake "From: you" is skipped too.
* Only emails with SpiderBytes "Message ... back to index" lines, and never more than 200 posts at once.
* Links that aren't http or https are dropped, on the bot and on the admin page.

Forwarding the same issue twice is safe: posts are matched by message number, so they update instead of doubling. The issue date comes from the Date or Sent line in the forwarded header. If Supabase is down, the email stays unread and the next run tries again.

Good to know: GitHub can start scheduled runs a few minutes late. In a private repository the schedule uses about 1,100 of the 2,000 free Actions minutes a month. In a public repository it's free, but GitHub pauses schedules after 60 days with no commits; the Actions tab has a button to turn it back on.

## Posts are kept forever

Every post stays in the database, and the site shows all of them. The last three weeks load first so the page opens fast, then older issues load in the background. All posts shows everything newest first, a month at a time, and loads more as you scroll. Search covers every issue. The free Supabase plan holds 500 MB, and a year of SpiderBytes is roughly 10 MB.

## Run it on your computer

ES modules don't load from a double clicked file, so serve the folder:

```
python3 -m http.server 8000
```

Then open http://localhost:8000. Until config.js is filled in, the site shows the sample issue and the admin desk lets you test the email reader without saving.
