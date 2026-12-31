# Pure black

Pure black in dark mode: the page's backgrounds and its terminals' backgrounds are #000000.

- **The page:** `pure-black.css` paints the dark page's canvas and surface pure black (light mode is untouched), and
  `theme-color.ts` keeps the browser's bar black in dark mode.
- **Terminals:** a terminal on a pure black page takes a theme of its own: pure black background, libghostty's default
  palette, foreground and cursor, and Ghostty's default selection (black on white). Pi Roam's terminals plugin has no
  setting for this, so it is a patch to the plugin's `terminal-palette.ts` in the installed Pi Roam:
  `builtin/terminals-pure-black.patch`, applied by `npm run patch:terminals`. A Pi Roam update replaces the file; run
  the script again (it says when the patch does not apply).

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
```
