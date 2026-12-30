# Security

Please report a problem privately, through **Security** → **Report a vulnerability** on this repo, not in an issue.

What the cards can do, so you know what to expect:

- They run in your browser, inside Home Assistant, with the access of whoever is logged in. That's true of every custom card, so only install ones you trust.
- They read states, the entity list, long-term statistics and the Energy dashboard's price. They never call a service or change anything.
- They make no requests of their own to the internet. The 3D model and all the code are in the one file.
- Everything shown on screen is escaped first, and a lint rule and a test keep it that way.

`scripts/scan.sh` checks the code, the packages it's built from and the whole git history, and that `dist/` is exactly what the source builds.
