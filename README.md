# BMW HUBS

![BMW HUBS on the iDrive 7 centre screen](docs/screenshots/aref_carlyrics/hub-car.png)

One screen for the car: Turkish news and a GitHub photo gallery on the left, the song playing in the
middle, and the weather and clock side by side on the right. Three columns, each a vertical stack of
cards, Google Home style, for an iDrive 7 (MGU) head unit.

The app installs through [mgu-store](https://github.com/robertnisipeanu/mgu-store) and is built from
source on the head unit. Version `0.32.0`; package id `aref_carlyrics`, display name **BMW HUBS**.

## The three columns

### News

Turkish politics, technology and sport headlines from **BBC Türkçe**, **Webtekno** and **Anadolu
Ajansı**. With the app language set to English, the card reads **BBC News** technology, science and sport
instead. The card changes every 30 seconds, merges the feeds by category and rotates through them. The four
sub-headlines fill the rest of the left column; the last headlines stay on the card when the car has no
internet.

### Now playing

The song, artist and album come from BMW's own media interfaces. The car's own artwork (`COVER_FILE`) -
CarPlay's JPEG or Android Auto's PNG - is tried first and is cached on disk; when the car has no artwork,
the app asks Apple's iTunes Search API, Deezer's public search and MusicBrainz / Cover Art Archive, in
that order.

The app background is solid black. The cover is blurred behind the whole media card and
sharp in the corner, so the card follows the artwork while the page does not. While the cover lookup runs,
a standard BMW HUBS cover sits in the corner with a small loading ring; when no artwork is found, the
same standard cover stays there. Synced lyrics from [LRCLIB](https://lrclib.net) glide under the title, with
the progress bar and times below. Lyrics are kept per song, so a song played before still shows lyrics
offline.

### Weather, clock, match and radar

Current conditions and the chosen city come from [Open-Meteo](https://open-meteo.com)
(no key, no account). The clock uses the car's own clock; the default is **UTC+3**. The weather and clock
sit side by side. Below them, the next **Galatasaray** match shows the two crests, the score and the
minute/date, exactly like the scoreboard in [bmw-cluster](https://github.com/onurciner/bmw-cluster). The
last weather answer, its city offset and the match are cached, so the clock and score survive a restart.

Under the match strip, a compact radar block shows the nearest fixed speed cameras and whether their
OpenStreetMap answer is live or cached. It appears where the old experimental traffic-light indicator was;
the traffic light is gone. See [Speed cameras](#speed-cameras).

![BMW HUBS](docs/screenshots/aref_carlyrics/hub.png)

The news, song, lyrics, weather, match, radar and GitHub pictures in these screenshots are made up. The screens are
rendered on a PC from the app's own drawing code (`tools/screens.js`), not photos of a car.

## Card stacks

Each column is its own vertical stack. Swipe a card up to reveal the next one, down to go back; the dots
at the bottom show where in the stack you are. The transition is animated.

| Column | Cards |
|---|---|
| Left | News → GitHub image gallery |
| Middle | Now Playing → Photo of the day → Full lyrics |
| Right | Weather, clock, match and radar → Calendar → Forecast |

![The second card in each column](docs/screenshots/aref_carlyrics/hub-page2.png)

![The third card in the middle and right columns](docs/screenshots/aref_carlyrics/hub-page3.png)


Hold a card for half a second and drag it up or down to change the order, or sideways onto another column
to move it there. All three card lists appear while dragging; every column always keeps at least one card.
Releasing saves the layout, also after a restart.

![Moving a card from the middle column to the right column](docs/screenshots/aref_carlyrics/hub-reorder.png)

### GitHub gallery

Swipe the news card up to see pictures from a public GitHub folder. In **Settings > GitHub images**, tap
the row to open BMW's own text entry and type the folder as `owner/repo/tree/branch/folder` (or
`owner/repo` for the repository root). The `github.com/` part is added automatically, so it is not typed.

The app asks GitHub for the folder, keeps up to eight JPG/PNG pictures, crops them to the card and stores
the pixels in its own data folder, then changes the picture every seven seconds. The cache is used offline
and refreshed at most every ten minutes. The address row is a text setting; the card's **Set address**
button opens the same text entry when the gallery is empty.

![GitHub gallery](docs/screenshots/aref_carlyrics/hub-page2.png)

![No GitHub address yet](docs/screenshots/aref_carlyrics/hub-github-empty.png)

### Photo of the day

The middle column's second card shows **Wikimedia Commons' Picture of the Day**: the picture, its caption
and the source. It is fetched once and cached as pixels; without internet the last picture stays. The card
is followed by the full lyrics on the third swipe.

![Photo of the day](docs/screenshots/aref_carlyrics/hub-page2.png)

### Forecast

The weather column's third card has the next hours (every third hour) and a five-day forecast: condition,
high/low and chance of rain. It uses the same Open-Meteo answer as the weather card, so it needs no extra
service.

![Hourly and five-day forecast](docs/screenshots/aref_carlyrics/hub-page3.png)

### Speed cameras

The weather card's lower section lists the nearest fixed speed cameras around the car. Once an hour the app
asks OpenStreetMap's Overpass API for the cameras within 50 km, keeps the nearest few thousand in
`cameras/cameras.json` and warns at the top of the screen when the car is within 1 km of one. If Overpass
is busy or the answer is too large it tries 25 km, then 10 km, and an old answer stays when the car has no
internet. Nothing is fetched or shown without a valid GPS fix. The setting **Settings > Weather & clock >
Speed camera warnings** turns the block and its warning off. Map data © OpenStreetMap contributors.

![The radar block and the warning over the cards](docs/screenshots/aref_carlyrics/hub.png)


![BMW HUBS in English](docs/screenshots/aref_carlyrics/hub-en.png)

![The standard cover and loading ring while the artwork lookup runs](docs/screenshots/aref_carlyrics/hub-loading.png)

## Offline

All seven network-backed pieces of data keep what they last received:

| Data | Cache |
|---|---|
| News | `news.json` - merged RSS items |
| Weather | `weather.json` - last answer, UTC offset and age |
| Lyrics | `lyrics/<song>.json` - LRCLIB answers |
| Covers | `covers/` - downloaded artwork; the car's own `COVER_FILE` is used first |
| GitHub pictures | `github/<hash>/` - pictures cropped to the card, with their names and fetch time |
| Photo of the day | `dayphoto/` - the Commons picture and its caption |
| Speed cameras | `cameras/cameras.json` - the last Overpass answer and its centre/radius |

A failed refresh never clears a cache. The cards mark old data as **CACHED** or **OFFLINE** instead of
hiding it.

![BMW HUBS offline](docs/screenshots/aref_carlyrics/hub-offline.png)

## Install

1. In the Store: **Settings > Add source**.
2. Type the GitHub repository that carries this project, or its URL.
3. Pick **Branch > main**. No release or tag is needed.
4. Open **BMW HUBS** and tap **Install**. The head unit builds the app from source.
5. Restart the head unit if the Store asks.

Every push to `main` is a new revision. Bump `apps/aref_carlyrics/app.json` `version` when a change alters
what the app installs.

### Requirements

- A BMW with an iDrive 7 head unit (MGU), root access and mgu-store installed.
- The Store's Python tool for the on-car build (installed with mgu-store).
- Internet through the Store's uplink (Wi-Fi, a phone hotspot, USB tethering, etc.) for fresh news,
  weather, lyrics, cover searches and GitHub images. The build itself does not need internet.
- The GPU renderer (installed with mgu-store) for the full-screen page; without it the app falls back to
  the standard HMI frame.

## Settings

- **Language / Dil** - **Turkce** (default) or **English**. The whole page and the news source language
  change immediately; the choice is saved on the car. Open Settings from the sliders button in the **Weather** card's top-right corner.
- **Media** - lyrics size, translation and timing offset.
- **Weather & clock** - weather city (Ankara, Istanbul, Izmir, Bursa, Antalya, London, Berlin, New York)
  and clock offset. Default **UTC+3**; `Auto (weather city)` follows the weather answer's UTC offset.
- **Screen** - BMW's top bar is shown by default; this page hides it (and the `<` back tab) if wanted.
- **GitHub images** - tap the row to open BMW's text entry and type the public folder as
  `owner/repo/tree/branch/folder`; `github.com/` is added automatically.
- **More** - show the Probe tab.

![Settings > Language / Dil](docs/screenshots/aref_carlyrics/settings-language.png)

The Settings preview above is a design mockup. The real Settings list is BMW's HMI screen; it opens from
the sliders button in the Weather card's top-right corner.

## Probe

The **Probe** screen shows what the car reports and what the cards have cached:

- every value from the CarPlay, Android Auto, media and GPS interfaces;
- media interfaces in the SOME/IP catalog that name a title, artist, album or now-playing data;
- subscription status, the car position and speed-camera cache state, and the report file.

**Save report** writes `bmw-hubs-probe.txt` in the app's data folder; it is also written every minute.

## Repository layout

```text
apps/aref_carlyrics/     the app
  main.js                the three cards and the Probe page
  car/nowplaying.js      the track from BMW's media interfaces
  stage/lyrics.js        LRCLIB lyrics and disk cache
  art/artwork.js         cover sources and the blurred backdrop
  news/news.js           Turkish RSS feeds and cache
  weather/weather.js     Open-Meteo and cache
  weather/icons.js       weather glyphs
  github/gitslides.js    the GitHub folder, downloads and cache
  photo/dayphoto.js      Wikimedia Commons picture of the day and cache
  cameras/cameras.js     fixed speed cameras from OpenStreetMap and cache
  car/location.js        the car's GPS / navigation position
  github/speller.js      the iDrive's own text entry for the folder
  score/galatasaray.js   Galatasaray fixtures, live score and crests
  time/clock.js          local time and month calendar
  app.json               manifest, screens and settings
kit/                     the MGU App Kit
test/                    plain-Node tests
tests/                   localization test
tools/screens.js         renders the app's screens on a PC
tools/icon.py            draws the 140 x 140 app icon (2 px clear on every side)
tools/mockup.py          composes the 1920 x 720 screen mockup
tools/settings_mockup.py composes the Settings > Language / Dil preview
mgu-repo.json            the Store's repo-tree source
```

The app id is `aref_carlyrics`; the display name is **BMW HUBS**. This repository is a repo-tree source:
`mgu-repo.json` points at `apps/*`, and `kit/tools/build.py` leaves
`dist/<id>@<version>.tgz` for the Store.

## Development

```sh
# app logic and card tests
node test/carlyrics.test.js
node test/hub.test.js
node test/radar.test.js

# Chinese title / widget / settings check
python3 tests/test_chinese_widgets.py

# PC screenshots, then the screen and settings mockups (these need Pillow)
node tools/screens.js carlyrics
python3 tools/mockup.py
python3 tools/settings_mockup.py
```

The car runs **Node 8**: no `?.`, `??`, object spread, `import`, class fields or optional catch binding.
Never commit `dist/`, `oap-sdk/` or `node_modules/`.

## Privacy and safety

The app is **read-only toward the car**: it subscribes to and reads fields, and never calls a method,
writes a value, codes anything or controls the car. It draws only on the centre screen. The radar block reads the car's position and OpenStreetMap's camera data; it never reads a camera picture.

It has no account, no cloud and no analytics. Data stays in the app's data folder on the head unit. The
only network requests are the RSS feeds, Open-Meteo, ESPN's fixtures/scores for Galatasaray, LRCLIB,
iTunes, Deezer, MusicBrainz / Cover Art Archive, GitHub's public contents API, the Wikimedia Commons feed
and OpenStreetMap's Overpass API, and only the song title, artist, album, the fixed weather coordinates,
the car's position for the camera search, the fixed Galatasaray team id and match ids, or the public GitHub
folder you entered are sent. No GitHub token is used or stored.

## Credits

- The MGU App Kit in `kit/` comes from [nickgcode/idrive7-apps](https://github.com/nickgcode/idrive7-apps),
  itself from [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps)
  (MIT).
- The lyrics client and artwork resampling come from G's Music (MIT); the JPEG decoder is jpeg-js
  (BSD-3-Clause) with pdf.js's decoder core (Apache 2.0).
- The news and weather clients and weather icons are adapted from
  [bmw-cluster](https://github.com/onurciner/bmw-cluster) (MIT).
- The app fonts are baked from [Inter](https://github.com/rsms/inter) (SIL Open Font License 1.1).

See `apps/aref_carlyrics/LICENSE` for the bundled third-party notices.

## License

MIT (`LICENSE`). Unofficial; not made, endorsed or supported by BMW.
