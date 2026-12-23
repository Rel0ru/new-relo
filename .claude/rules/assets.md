---
paths:
  - "src/assets/**"
  - "public/**"
  - "scripts/build-icons.mjs"
---

# Client assets and icons

- Files in `src/assets/` are inline client assets held in template literals,
  and their escapes belong to the shipped string. Edit content, never
  framing, and verify the bytes that ship, not the syntax of the file.
- The CSP publishes SHA-256 digests of `HOME_SCRIPT`, `PUSH_CLIENT_SCRIPT`,
  `NEWS_ADMIN_SCRIPT` and `RELOAD_SCRIPT`, and `/sw.js` is `SW_SCRIPT` verbatim.
- A page with a `reload` interval in `src/registry.js` reloads itself while it is
  open: the shared footer adds `RELOAD_SCRIPT`. Everything on a page that says
  nothing is in effect carries `.status-ok`, `.all-clear` or
  `.hub-water.w-normal`, which a page shown without a connection hides (`.is-old`,
  `src/assets/base-css.js`). `test-old-page` pins both.
- `public/` holds the binary icons and the `og:image`, written by
  `node scripts/build-icons.mjs`. Never hand-edit them; `test-icons` checks
  them against the script. They are served by Workers static assets with
  `run_worker_first: true`.
- No icon is an SVG.
