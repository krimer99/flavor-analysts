# Flavor Analysts

A shared review tracker for two people. Open it on a phone, rate something, and the other person sees it right away.

- The site is the `docs` folder, served by GitHub Pages.
- Reviews live in a Firebase database, not in this repository.
- Each person opens the tracker with their own link. The link carries the access key, so there is no login screen.

To rebuild after a change: `npm install`, then `node build.mjs`. The build needs the `.tracker-key` file and `src/seed.json`, which are kept out of the repository on purpose.
