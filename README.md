# BMW HUBS

![BMW HUBS on the iDrive 7 centre screen](docs/screenshots/aref_carlyrics/hub-car.png)

One screen for the car: Turkish news on the left, the song playing in the middle, and the weather, clock
and calendar on the right. Three cards, Google Home style, for an iDrive 7 (MGU) head unit.

The app installs through [mgu-store](https://github.com/robertnisipeanu/mgu-store) and is built from
source on the head unit. Version `0.14.1`; package id `aref_carlyrics`, display name **BMW HUBS**.

## The three cards

### News

Turkish politics, technology and sport headlines from **BBC Türkçe**, **Webtekno** and **Anadolu
Ajansı**. The card changes every minute, merges the feeds by category and rotates through them. The last
headlines stay on the card when the car has no internet.

### Now playing

The song, artist and album come from BMW's own media interfaces. The car's own artwork (`COVER_FILE`) is
tried first and is cached on disk; when the car has no artwork, the app asks Apple's iTunes Search API,
Deezer's public search and MusicBrainz / Cover Art Archive, in that order.

The cover is blurred behind the whole card and sharp in the corner. Synced lyrics from
[LRCLIB](https://lrclib.net) glide under the title, with the progress bar and times below. Lyrics are
kept per song, so a song played before still shows lyrics offline.

### Weather, clock and calendar

Current conditions, today's high and low and the chosen city come from [Open-Meteo](https://open-meteo.com)
(no key, no account). The clock uses the car's own clock; the default is **UTC+3**, and the month calendar
works without internet. The last weather answer and its city offset are cached, so the clock and calendar
keep their local time after a restart.

![BMW HUBS](docs/screenshots/aref_carlyrics/hub.png)

The news, song, lyrics, weather, clock and calendar in these screenshots are made up. The screens are
rendered on a PC from the app's own drawing code (`tools/screens.js`), not photos of a car.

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

- **Media** - lyrics size, translation and timing offset.
- **Weather & clock** - weather city (Ankara, Istanbul, Izmir, Bursa, Antalya, London, Berlin, New York)
  and clock offset. Default **UTC+3**; `Auto (weather city)` follows the weather answer's UTC offset.
- **Screen** - hide BMW's top bar and back arrow.
- **More** - show the Probe tab.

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
  time/clock.js          local time and month calendar
  app.json               manifest, screens and settings
kit/                     the MGU App Kit
test/                    plain-Node tests
tests/                   localization test
tools/screens.js         renders the app's screens on a PC
tools/mockup.py          composes the 1920 x 720 screen mockup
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

# PC screenshots, then the 1920 x 720 screen mockup (the mockup needs Pillow)
node tools/screens.js carlyrics
python3 tools/mockup.py
```

The car runs **Node 8**: no `?.`, `??`, object spread, `import`, class fields or optional catch binding.
Never commit `dist/`, `oap-sdk/` or `node_modules/`.

## Privacy and safety

The app is **read-only toward the car**: it subscribes to and reads fields, and never calls a method,
writes a value, codes anything or controls the car. It draws only on the centre screen.

It has no account, no cloud and no analytics. Data stays in the app's data folder on the head unit. The
only network requests are the RSS feeds, Open-Meteo, LRCLIB, iTunes, Deezer and MusicBrainz / Cover Art
Archive, and only the song title, artist, album or the fixed weather coordinates are sent.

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
