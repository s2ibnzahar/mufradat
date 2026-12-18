# Mufradat

One Arabic (Fusha) word a day, with a record of what you have learned and spaced review. A static web app (PWA): no server, no build step. Progress is stored on the device.

## Try it on your computer

```
cd mufradat
python3 -m http.server 8000
```

Open http://localhost:8000. Opening index.html by double-clicking will not work, because the app loads words.json.

## Put it on your iPhone and iPad

1. Upload the folder to any static host with HTTPS (Netlify manual deploy, Cloudflare Pages direct upload, or GitHub Pages).
2. Open the web address in Safari on the iPhone, tap Share, then "Add to Home Screen". Repeat on the iPad.

Each device keeps its own progress. Use Learned > Settings and backup > Export progress to save a copy.

## Daily reminder

The app can send a notification every day at 8:30 AM. It needs a small free Cloudflare Worker, which is in the push-worker folder with setup steps in push-worker/README.md. Once it is set up, open the app from the Home Screen and go to Learned > Daily reminder.

## Backup and Home Screen widget

The app backs up your progress to the Cloudflare Worker automatically, under a private key shown in Learned > Backup and widget key. Keep that key in a password manager: "Restore from backup" on a new phone uses it, and so does the widget.

The widget is a script for the free Scriptable app: widget/mufradat-widget.js. Paste your key at the top, then add a medium Scriptable widget to the Home Screen and choose the script.

## Test mode

Test mode is on by default. It shows every word (all are still drafts) and adds two buttons on the Learned tab: "Skip ahead one day" (to see the revisit passage and reviews without waiting) and "Teach another word now" on the Today tab. Turn it off in Settings and backup once you have reviewed your words, and only words with `"verified": true` will be shown.

## Add or edit words

Words live in words.json, in the order they are taught (`order`). Each word has:

- `arabic` (with full tashkeel), `transliteration`, `root`, `pos`, `forms`, `track` (quranic, islamic or msa), `meaning_en`
- `definition_ar`: Arabic definition from a lexicon, or null
- `examples`: a list with `text`, `translation`, `ref`, and `mark` (the exact form of the word inside the text, which gets highlighted)
- `passages`: an `intro` and a `revisit` passage, each with `ref`, `focus` (the verse number containing the word), `mark`, and `items` (verse number, text, translation)
- `verified`: set to true after you have checked the entry

Quran text must be copied from a real source, never written from memory. The 10 sample words use text from the quran-json package (see the credit at the bottom of the Learned tab).

## Review schedule

Five boxes with these gaps: 2, 5, 10, 21 and 45 days. Again goes back to box 1, hard stays, good moves up one box, easy moves up two. At most 20 reviews a day.
