# MiniMax Images

Adds MiniMax's H3 Image models to Pi's `generate_images` tool, through the MiniMax login Pi already has.

- **Models:** `MiniMax-H3-Image` and `MiniMax-H3-Image-Highspeed`, text to image and edits with 1 to 16 reference images.
- **Login:** none of its own. Each request asks the nearest MiniMax provider that reaches the session for its key, as the
  session's agents, so whoever may not use that login can't use it here either. The plugin stores no key.
- **Sizes:** `size` is `1K`, `2K`, `4K` (MiniMax's default) or `WIDTHxHEIGHT`; `aspectRatio` is `16:9`, `3:4` and alike.
- **No retries:** MiniMax finishes and charges for a request even when the client goes away.

## Limits

- A MiniMax provider with a configuration of its own (an address, headers, models) doesn't share its key: the call says so.
- MiniMax's China provider (`minimax-cn`) and the older `image-01` model are not covered.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```
