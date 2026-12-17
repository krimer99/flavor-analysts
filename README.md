# Flavor Analysts

A shared review tracker for two people. Open it on a phone, rate something, and the other person sees it right away.

- The site is the `docs` folder, served by GitHub Pages.
- Reviews live in a Firebase database, not in this repository.
- Each person opens the tracker with their own link. The link carries the access key, so there is no login screen.

To rebuild after a change: `npm install`, then `node build.mjs`. The starting reviews are stored only as a locked copy (`src/seed.locked.json`) that opens with the access key.
