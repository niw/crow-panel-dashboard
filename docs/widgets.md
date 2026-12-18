# Widgets

A widget is a small Lua script, which the device runs to draw a slot, and the web app runs the same way to preview it.
A widget starts from a template, and can be written by hand in the web app's script editor, or by its
[agent](agent.md).

## The script

A widget's script declares what it takes in a global `widget` table, and defines `render`:

```lua
widget = {
  update = 60,  -- Draw it again at the start of every minute.
  parameters = {
    { name = "label", type = "string", label = "Label", default = "Now" },
  },
}

function render(slot, time, settings, data)
  draw.text("clock", slot.x, slot.y + 80, string.format("%02d:%02d", time.hour, time.minute))
end
```

- `slot` is `{x, y, width, height}`, and `time` is the local time.
- `settings` has the values of the parameters, which can be a string, text, number, boolean, choice, time zone,
  location, or image.
- `data` contains the parsed responses by their names in `widget.data`. URLs take the settings' values, such as
  `{location.latitude}`, or are functions that the device calls with the settings to make them, for URLs with
  calculated values such as the edges of an area around a location.
- The `draw` table has `text`, `measure`, `cap_height`, `line_height`, `rect`, `line`, `circle`, `image`, and
  `image_size`. The fonts are `tiny`, `small`, `medium`, `large`, and `clock` ([Fonts](fonts.md)).
- `images` has the IDs of the widget's own images by their names, such as `images.sun` for `draw.image`.

`web/shared/widget-definition.ts` describes the `widget` table, `web/shared/widget-templates/` has the templates, as
the files that a widget's Export saves, and `agent/server/workspace/AGENTS.md` describes the whole API.

## Choosing a time zone

With `type = "time_zone"`, search by city or IANA time zone in Parameters. Choosing Osaka saves `"Asia/Tokyo"`.
The city search uses Open-Meteo. The list of time zones also works offline.

The first time zone parameter sets the slot's local time by default. To take a zone as a setting without
changing `time`, declare it with `sets_time = false`.

## Showing the time at a location

A `location` parameter keeps the selected city's name, latitude, longitude and IANA `time_zone`. During
`render`, `utc_offset` is the city's current offset in seconds, including daylight saving. Locations leave
the slot's time alone. For coordinates without a known zone, both time fields are nil. Choose a time zone
in Parameters after changing the coordinates manually.

```lua
widget = {
  update = 60,
  parameters = {
    { name = "city", type = "location", label = "City" },
  },
}

function render(slot, time, settings)
  local city = settings.city
  local text = city.name
  if city.utc_offset then
    local seconds = time.hour * 3600 + time.minute * 60 + time.second - time.utc_offset + city.utc_offset
    text = string.format("%s %02d:%02d", city.name, seconds // 3600 % 24, seconds // 60 % 60)
    local days = seconds // 86400
    if days ~= 0 then text = text .. string.format(" (%+d)", days) end
  end
  draw.text("small", slot.x + 8, slot.y + 30, text)
end
```

The server sends 400 days of offset changes for each location with a zone. A cached screen can follow these
changes offline. Data URLs use the offset at screen generation, as do devices without location schedule support.

## How the device runs it

The device runs each widget's `render`, and draws it again at the boundaries of the local time that the widget asks
for, such as every minute for a clock. It fetches the data of each widget itself, each source at its own interval, and
keeps it with the screen and the images in flash, so a widget keeps drawing while the server or Wi-Fi is down.

## Data URLs from functions

The server puts the settings in a URL with braces before it sends the screen. A `url` function runs on the device
instead: the device loads the widget's script, calls the function with the settings, and fetches what it returns, both
when it fetches the data and when it gives the data to `render`. The preview and `check-widget` call the function the
same way. When the function fails or returns anything but an http or https URL, the slot shows the error.

```lua
widget = {
  parameters = {
    { name = "location", type = "location", label = "Location" },
    { name = "radius", type = "number", label = "Radius (km)", minimum = 10, maximum = 250, default = 50 },
  },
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
}
```

## RSS and Atom

Set `format = "xml"` on a data source to read UTF-8 XML. The default format is JSON.

```lua
widget = {
  data = {
    feed = { url = "https://example.org/feed.xml", format = "xml", refresh = 900 },
  },
}

local function first_child(node, name)
  for _, child in ipairs(node and node.children or {}) do
    if child.name == name then return child end
  end
end

function render(slot, time, settings, data)
  local item = first_child(first_child(data.feed, "channel"), "item")
  local title = first_child(item, "title")
  draw.text("medium", slot.x + 10, slot.y + 30, title and title.text or "Loading feed")
end
```

`data.feed` is the root element (`rss` for RSS 2.0 or `feed` for Atom). Each element has `name`, and when present,
`attributes` by name, `text` with its trimmed direct text and CDATA, and `children` in document order. Names keep their
namespace prefixes. An unloaded feed is missing from `data`.

## The data proxy

The browser preview tries the data URL directly, then falls back to the server when the browser reports a network error
such as a CORS rejection. The development servers allow any HTTP or HTTPS origin, from both localhost and the LAN, as
does `WIDGET_DATA_PROXY_ALLOW_ANY_ORIGIN=true` for `npm start`. Otherwise, set `WIDGET_DATA_PROXY_ORIGINS` to a
comma-separated list of trusted HTTPS origins, such as `https://feeds.example.org,https://api.example.org`. An empty or
unset list disables the proxy. Redirects follow the same rules. The device and the widget agent fetch data directly.
