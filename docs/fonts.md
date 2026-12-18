# Fonts

The firmware and web preview share 1-bit bitmaps generated from Noto Sans JP for Latin and Japanese text.
`tiny`, `small`, and `medium` are rendered at 16, 22, and 30 px. `large` and `clock` render ASCII and ° at 80
and 152 px. They draw other supported characters at three and five times the size of `medium`, respectively.
The character set includes printable Latin-1, half-width kana, the available JIS X 0208 glyphs, and 髙 and 𠮷.
The source font does not include the JIS X 0208 symbol ≒ (U+2252).

`web/shared/fonts/font-noto-sans-jp.json` comes from the [Noto Sans JP variable TTF](https://github.com/google/fonts/blob/06bfe0d62a98375cb09c942fa18e68bd32cff057/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf),
distributed under the [SIL Open Font License](../web/shared/fonts/OFL.txt). The source TTF has SHA-256
`c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f`.

With [uv](https://docs.astral.sh/uv/), which installs Pillow and fontTools for it:

```sh
tools/generate_font.py 'NotoSansJP[wght].ttf' > web/shared/fonts/font-noto-sans-jp.json
```

The ESP-IDF build runs the same script with ESP-IDF's Python, which needs only the standard library, to pack the
bitmaps into separately compressed blocks. The firmware reads glyph advances directly and decompresses blocks as
needed for drawing.
