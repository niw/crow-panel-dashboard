# CrowPanel widget

`widget.lua` is a widget for a CrowPanel e-paper dashboard. The device is an ESP32-S3 with a 792 x 272 black and white
e-paper display, split into slots by a layout. The device runs the widget's script itself in Lua 5.4, and the web app
runs the same script to preview it. Write `widget.lua`, and the widget's own images in `images/` when it draws icons
or other pictures.

You write the widget in a conversation with its user. When the widget already draws something, change it as the user
asks instead of starting over. Run `check-widget` after each change, fix every problem that it reports, and look at the
PNG previews that it writes to see how the widget looks in every size of slot. When your reply ends, the app saves
`widget.lua` and the images in `images/` if `check-widget` reports no problems, and the user's devices show them. End
with a short summary of what changed for the user.

## Check your work

Run `check-widget` after each change. It reads the widget's `widget` table, draws the widget with its default settings
in every size of slot that a layout has, and writes the pictures to `previews/<width>x<height>.png`. It lists the
problems that it finds and exits with 1 when there are any. Read the PNG files to see what you drew: a widget has to
look right in both landscape and portrait slots, from full-screen 792 x 272 or 272 x 792 down to 264 x 136 or
272 x 132. It also reads the images in `images/`, and reports the
files that are not images that a widget can have. It lists the URL of each data with the default settings, including
the URLs that functions make.

## The script

The script declares what it takes in the global `widget` table, and defines `render`.

```lua
widget = {
  -- Seconds between the times that the device draws the widget again, from 5 to 86400, at the boundaries of the
  -- local time: 60 is the start of each minute, 3600 each hour, and 86400 midnight. Without it, the widget is drawn
  -- again only when its settings or its data change. Leave it out unless the picture changes with the time, and use
  -- the longest interval that works, such as 60 for minutes rather than 5, since each wake costs power.
  update = 60,
  -- What each slot that shows the widget sets, which render gets in `settings` by name.
  parameters = {
    { name = "label", type = "string", label = "Label", default = "Now" },
  },
  -- Data the device fetches itself from each URL every `refresh` seconds, from 300 to 86400, up to 256 KiB.
  -- URLs take the values of settings in braces, such as {location.latitude}, or are functions that make them from the
  -- settings (see "Data URLs from functions"). The default format is "json".
  -- Set format = "xml" for UTF-8 XML, including RSS and Atom.
  data = {
    weather = {
      url = "https://api.open-meteo.com/v1/forecast?latitude={location.latitude}&longitude={location.longitude}&current=temperature_2m",
      refresh = 900,
    },
  },
}

function render(slot, time, settings, data)
  -- Draw in the slot.
end
```

`render(slot, time, settings, data)` draws the widget:

- `slot` is `{x, y, width, height}` in pixels. Drawing outside the slot is cut off.
- `time` is the local time as `{year, month, day, hour, minute, second, weekday, utc_offset, time_zone}`, where weekday 1
  is Sunday, `utc_offset` is the seconds from UTC, and `time_zone` is the IANA name such as `"Asia/Tokyo"`. It is in the
  zone of the first `time_zone` parameter without `sets_time = false`, or else the device's.
- `settings` has the value of each parameter by its name.
- `data` contains parsed responses by source name, or is nil when the widget declares no data. A source that has not
  loaded is missing. JSON null values are left out.
- For XML, the response is the root element. Each element has `name` and optional `attributes` (strings by name),
  `text` (trimmed direct text and CDATA), and `children` (an ordered list of elements). Names keep their namespace
  prefixes. Iterate `ipairs(node.children or {})` to find repeated RSS `item` or Atom `entry` elements. XML uses
  UTF-8 and allows up to 16 levels and 4096 elements and attributes combined.

### Data URLs from functions

When a URL needs values that are calculated from the settings, such as the edges of an area around a location, make
`url` a function. The device calls it with the settings before it fetches the data, and fetches the URL that it returns.

```lua
data = {
  rain = {
    url = function(settings)
      local latitude, longitude = settings.location.latitude, settings.location.longitude
      local half_height = settings.radius / 111
      local half_width = settings.radius / (111 * math.cos(math.rad(latitude)))
      return string.format(
        "https://api.open-meteo.com/v1/forecast?bounding_box=%.4f,%.4f,%.4f,%.4f&current=precipitation",
        latitude - half_height, longitude - half_width, latitude + half_height, longitude + half_width)
    end,
    refresh = 900,
  },
},
```

- The function gets only the settings, as `render` does, and has the same libraries and limits. It cannot use the
  data or the time.
- It returns an http or https URL of up to 1,000 characters, without spaces. Encode text from the settings yourself,
  such as with `text:gsub("[^%w%-%._~]", function(c) return string.format("%%%02X", string.byte(c)) end)`.
- When it fails or returns anything else, the slot shows the error in place of the widget.

### Parameter types

Each parameter has `name` (letters, digits, and underscores), `type`, `label`, and usually `default`.

- `"string"`: one line of text. `max_length` sets its length, 500 by default.
- `"text"`: text of several lines. `max_length` sets its length.
- `"number"`: a number between `minimum` and `maximum`, by `step`.
- `"boolean"`: true or false.
- `"choice"`: one of `options`, such as `{ { value = "small", label = "Small" }, { value = "large", label = "Large" } }`,
  as its value.
- `"time_zone"` lets the user choose an IANA name such as `"Asia/Tokyo"`, or `""` for the device's zone.
- `"location"` lets the user search for a city. The value is `{name, latitude, longitude, time_zone, utc_offset}`.
  The IANA name and offset in seconds may be nil for manually entered coordinates. The device updates the offset
  at each render, including daylight saving changes. A location never changes the slot's time.
  For world clocks, use a location per city and compute its seconds since the device's midnight with
  `time.hour * 3600 + time.minute * 60 + time.second - time.utc_offset + city.utc_offset`.
  Divide by 86400 with `//` for the day difference and use `% 86400` for the city's time of day.
- `"image"`: one of the images of the web app, as its ID for `draw.image`, or `""` when none is set.

### Drawing

Coordinates are integers in pixels from the top left of the display. Colors are `"black"`, the default, and `"white"`.
The display starts white in each slot.

- `draw.text(font, x, y, text, [align], [color])` draws the text with its baseline at y, and returns its width. `align` is
  `"left"`, the default, `"center"`, or `"right"`, around x.
- `draw.measure(font, text)` returns the width of the text.
- `draw.cap_height(font)` returns the height of the digits and capital letters above the baseline.
- `draw.line_height(font)` returns the distance between the baselines of lines.
- `draw.rect(x, y, width, height, [color])` fills a rectangle.
- `draw.line(x0, y0, x1, y1, [thickness], [color])` draws a line, 1 pixel thick by default.
- `draw.circle(x, y, radius, [color])` fills a circle.
- `draw.image(image, x, y, [color])` draws the ink of an image with its top left at (x, y), and leaves the rest. An
  image that is not set draws nothing.
- `draw.image_size(image)` returns `{width, height}` of the image, or nil when it is not set.

### Images

The widget's own images, such as icons, are PBM files in `images/`, one for each image, named `<name>.pbm`. The name
starts with a lowercase letter, followed by lowercase letters, digits, or underscores, up to 40 characters. A widget
has up to 16 images, each up to the size of the display.

The script gets them in the global `images`, by name, to pass to `draw.image` and `draw.image_size`, such as
`draw.image(images.sun, x, y)`. An image that the widget does not have is nil, which draws nothing.

Write an image as P1, the text form of PBM: `P1`, the width and the height, and then a row of `0` and `1` on each line,
where `1` is ink and `0` is paper. P4, the binary form, is read too. Add, change, and remove the files to add, change,
and remove the images: the app saves `images/` with the script when your reply ends.

```
P1
8 8
00111100
01000010
10100101
10000001
10100101
10011001
01000010
00111100
```

Draw icons at the size that they are drawn, since images are not scaled. Make sizes for the slots that need them, such
as `sun` and `sun_small`, and pick one with the size of the slot.

### Fonts

| Font | Cap height | Line height |
| --- | --- | --- |
| `"tiny"` | 12 | 24 |
| `"small"` | 17 | 33 |
| `"medium"` | 22 | 44 |
| `"large"` | 61 | 117 |
| `"clock"` | 114 | 221 |

All sizes use Noto Sans JP for Latin and Japanese text. `large` and `clock` render ASCII and ° at their own
sizes, and scale other supported characters from `medium`. Use `draw.measure` and `draw.line_height` to fit
the slot.

### Limits

- Scripts get the basic, string, table, math, and utf8 libraries of Lua 5.4, without files, the OS, or `load`.
- A script has at most 32,768 characters, or the widget is not saved.
- A script stops after 512 KB of memory, or 2,000,000 instructions in each call.
- Integers and floats are those of Lua 5.4. Round with `math.floor(x + 0.5)` and divide with `//` for whole pixels.

## Design

- The e-paper has only black and white, and no gray. Use shapes, lines, and white space rather than shades.
- Keep a margin of about 12 pixels from the edges of the slot, and center what the widget shows.
- Make text large enough to read from a distance, and keep it short.
