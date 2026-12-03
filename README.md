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
| calendar.js | Google Calendar links and Apple .ics files, in New York time |
| supabase/schema.sql | Creates the posts, admins and messages tables and the security rules |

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

## Run it on your computer

ES modules don't load from a double clicked file, so serve the folder:

```
python3 -m http.server 8000
```

Then open http://localhost:8000. Until config.js is filled in, the site shows the sample issue and the admin desk lets you test the email reader without saving.
