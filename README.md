# BMW HUBS

![BMW HUBS on the iDrive 7 centre screen](docs/screenshots/aref_carlyrics/hub-car.png)

One screen for the car: Turkish news on the left, the song playing in the middle, and the weather and
clock side by side on the right. Three columns, each a vertical stack of cards, Google Home style, for an
iDrive 7 (MGU) head unit.

The app installs through [mgu-store](https://github.com/robertnisipeanu/mgu-store) and is built from
source on the head unit. Version `0.20.0`; package id `aref_carlyrics`, display name **BMW HUBS**.

## The three columns

### News

Turkish politics, technology and sport headlines from **BBC Türkçe**, **Webtekno** and **Anadolu
Ajansı**. With the app language set to English, the card reads **BBC News** technology, science and sport
instead. The card changes every 30 seconds, merges the feeds by category and rotates through them. The four
sub-headlines fill the rest of the left column; the last headlines stay on the card when the car has no
internet.

### Now playing

The song, artist and album come from BMW's own media interfaces. The car's own artwork (`COVER_FILE`) is
tried first and is cached on disk; when the car has no artwork, the app asks Apple's iTunes Search API,
Deezer's public search and MusicBrainz / Cover Art Archive, in that order.

The app background stays a fixed dark gradient. The cover is blurred behind the whole media card and
sharp in the corner, so the card follows the artwork while the page does not. While the cover lookup runs,
a standard BMW HUBS cover sits in the corner with a small loading ring; when no artwork is found, the
same standard cover stays there. Synced lyrics from [LRCLIB](https://lrclib.net) glide under the title, with
the progress bar and times below. Lyrics are kept per song, so a song played before still shows lyrics
offline.

### Weather, clock, match and traffic light

Current conditions and the chosen city come from [Open-Meteo](https://open-meteo.com)
(no key, no account). The clock uses the car's own clock; the default is **UTC+3**. The weather and clock
sit side by side. Below them, the next **Galatasaray** match shows the two crests, the score and the
minute/date, exactly like the scoreboard in [bmw-cluster](https://github.com/onurciner/bmw-cluster). The
last weather answer, its city offset and the match are cached, so the clock and score survive a restart.

Under the match strip, a small three-lamp head shows the traffic light the front camera is following. It is
**experimental** and read-only: the app subscribes to BMW's `TrafficLightRecognitionFrontCameraLegacy`
service (`0xD536`) and reads its notifications, never the camera picture. On the car where the codes were
matched, `0` is red and `2` is green; yellow has not been matched, so an unmapped code is shown as a number
with every lamp dark. The service sends only while the camera follows a light, and the colour is dropped
after 1.5 seconds without a message. It is not a driver aid: do not use it to decide whether to enter a
junction.

![BMW HUBS](docs/screenshots/aref_carlyrics/hub.png)

The news, song, lyrics, weather, match and traffic light in these screenshots are made up. The screens are
rendered on a PC from the app's own drawing code (`tools/screens.js`), not photos of a car.

## Card stacks

Each column is its own vertical stack. Swipe a card up to reveal the next one, down to go back; the two
dots at the bottom show where in the stack you are. The transition is animated.

| Column | First card | Second card |
|---|---|---|
| Left | News | All cached headlines |
| Middle | Now Playing | Full lyrics |
| Right | Weather, clock, match and traffic light | Calendar |

![The second card in each column](docs/screenshots/aref_carlyrics/hub-page2.png)

![BMW HUBS in English](docs/screenshots/aref_carlyrics/hub-en.png)

![The standard cover and loading ring while the artwork lookup runs](docs/screenshots/aref_carlyrics/hub-loading.png)

## Offline

All four network-backed pieces of data keep what they last received:

| Data | Cache |
|---|---|
| News | `news.json` - merged RSS items |
| Weather | `weather.json` - last answer, UTC offset and age |
| Lyrics | `lyrics/<song>.json` - LRCLIB answers |
| Covers | `covers/` - downloaded artwork; the car's own `COVER_FILE` is used first |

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
  weather, lyrics and cover searches. The build itself does not need internet.
- The GPU renderer (installed with mgu-store) for the full-screen page; without it the app falls back to
  the standard HMI frame.

## Settings

- **Language / Dil** - **Turkce** (default) or **English**. The whole page and the news source language
  change immediately; the choice is saved on the car. Open Settings with the sliders button in the
  **Now Playing** card's header.
- **Media** - lyrics size, translation and timing offset.
- **Weather & clock** - weather city (Ankara, Istanbul, Izmir, Bursa, Antalya, London, Berlin, New York)
  and clock offset. Default **UTC+3**; `Auto (weather city)` follows the weather answer's UTC offset.
- **Screen** - hide BMW's top bar and back arrow.
- **More** - show the Probe tab.

![Settings > Language / Dil](docs/screenshots/aref_carlyrics/settings-language.png)

The Settings preview above is a design mockup. The real Settings list is BMW's HMI screen; the app opens
it with the sliders button in the Now Playing card.

## Probe

The **Probe** screen shows what the car reports and what the cards have cached:

- every value from the CarPlay and media interfaces;
- media interfaces in the SOME/IP catalog that name a title, artist, album or now-playing data;
- subscription status, the news and weather cache state, and the report file.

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
  traffic/trafficlight.js  the experimental front-camera traffic light
  score/galatasaray.js   Galatasaray fixtures, live score and crests
  time/clock.js          local time and month calendar
  app.json               manifest, screens and settings
kit/                     the MGU App Kit
test/                    plain-Node tests
tests/                   localization test
tools/screens.js         renders the app's screens on a PC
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
writes a value, codes anything or controls the car. It draws only on the centre screen. The traffic-light indicator reads the car's recognition notifications; it never reads a camera picture.

It has no account, no cloud and no analytics. Data stays in the app's data folder on the head unit. The
only network requests are the RSS feeds, Open-Meteo, ESPN's fixtures/scores for Galatasaray, LRCLIB,
iTunes, Deezer and MusicBrainz / Cover Art Archive, and only the song title, artist, album, the fixed
weather coordinates, or the fixed Galatasaray team id and match ids are sent.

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
