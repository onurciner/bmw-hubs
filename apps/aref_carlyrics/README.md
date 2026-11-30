# BMW HUBS

One screen for the car: the news and a GitHub photo gallery on the left, the song playing in the middle,
and the weather and clock side by side on the right. Three columns, each a vertical stack of cards, Google Home style, built for an
iDrive 7 head unit.

Version 0.32.0 · iDrive 7 · package `aref_carlyrics`

## What it shows

- **News** - Turkish politics, technology and sport headlines from BBC Türkçe, Webtekno and Anadolu
  Ajansı. With the language set to English, the card uses BBC News technology, science and sport. The
  card changes every 30 seconds, shows four sub-headlines under the main story, and keeps the cached
  headlines when the car is offline. Swipe it up for a slideshow of pictures from a public GitHub folder.
- **Now playing** - the song, artist and album from BMW's own media interfaces, with the car's own cover
  (CarPlay's JPEG or Android Auto's PNG) first and the online cover services behind it. The app background is solid black; the
  cover is blurred behind the media card and sharp in the corner, so only that card follows the artwork.
  While the lookup runs, a standard BMW HUBS cover sits there with a loading ring; if no artwork is
  found, the standard cover stays. Synced lyrics from LRCLIB glide line by line under the
  title, with the progress bar and times below.
- **Weather, clock, match and radar** - current conditions and the chosen city from Open-Meteo,
  beside the local time. The clock is the car's own clock; the default is **UTC+3**. Below them, the
  Galatasaray match strip and a compact radar block show the nearest fixed speed cameras.
- **Photo of the day** - Wikimedia Commons' Picture of the Day on the media column's second card.
- **Forecast** - the next hours and five days from Open-Meteo on the weather column's third card.
- **Speed cameras** - fixed cameras within 50 km from OpenStreetMap's Overpass API in the weather
  card's lower section, with a warning at the top of the screen within 1 km.
- **Card order** - hold a card and drag it within its column or onto another column; a column always
  keeps at least one card, and the layout is remembered.

## Offline

News, weather, lyrics, covers, the GitHub pictures, the photo of the day and the speed cameras are all cached in the app's data folder:

- **News** - the last merged RSS items (`news.json`) stay on the card; a failed refresh never clears them.
- **Weather** - the last answer (`weather.json`) stays, with its age and the city's UTC offset.
- **Lyrics** - LRCLIB answers are kept per song (`lyrics/`), so a song played before shows again offline.
- **Covers** - the car's own `COVER_FILE` is used first; downloaded covers are kept on disk (`covers/`).
- **GitHub pictures** - the last folder is kept cropped to the card (`github/<hash>/`), so the slideshow
  still runs when the car has no internet.
- **Photo of the day** - the Commons picture and its caption are kept in `dayphoto/`.
- **Speed cameras** - the last Overpass answer (`cameras/cameras.json`) stays and is used offline.

The cards mark a cached answer as **CACHED** or **OFFLINE** instead of hiding it.

![BMW HUBS offline: cached news and weather, the clock still running](../../docs/screenshots/aref_carlyrics/hub-offline.png)

## Card stacks

Each column is its own vertical stack. Swipe a card up to reveal the next one, down to go back; the dots
at the bottom show the position and the transition is animated.

| Column | Cards |
|---|---|
| Left | News → GitHub image gallery |
| Middle | Now Playing → Photo of the day → Full lyrics |
| Right | Weather, clock, match and radar → Calendar → Forecast |

The second cards:

![The second card in each column](../../docs/screenshots/aref_carlyrics/hub-page2.png)

The third cards:

![The third card in the middle and right columns](../../docs/screenshots/aref_carlyrics/hub-page3.png)


Hold a card for half a second and drag it up or down to change the order, or sideways onto another column
to move it there. All three card lists appear while dragging; every column always keeps at least one card.
Releasing saves the layout for the next start.

![Moving a card from the middle column to the right column](../../docs/screenshots/aref_carlyrics/hub-reorder.png)

## GitHub gallery

The second card of the news column shows pictures from a public GitHub folder. In **Settings > GitHub
images**, tap the row to open BMW's own text entry. Type `owner/repo/tree/branch/folder` (or `owner/repo`
for the repository root); `github.com/` is added automatically and is never typed. The card's **Set
address** button opens the same text entry when no address is set.

![No GitHub address yet](../../docs/screenshots/aref_carlyrics/hub-github-empty.png)

The app lists the folder through GitHub's public contents API, keeps up to eight JPG/PNG pictures, crops
each to the card and stores the pixels in the app's data folder. The slideshow changes every seven seconds
and refreshes the folder at most every ten minutes. Only public repositories without a token are read;
private repositories are not supported.

### Photo of the day

The second card of the media column shows Wikimedia Commons' **Picture of the Day** with its caption and
source. It is cached as pixels, so the last picture stays when the car is offline.

### Forecast

The third card of the weather column shows the next hours and a five-day forecast from the same Open-Meteo
answer as the weather card. The hourly row steps every three hours.

### Speed cameras

The lower section of the weather card lists the nearest fixed speed cameras around the car. The app asks
OpenStreetMap's Overpass API at most once an hour for the cameras within 50 km (25 km or 10 km if the
answer is too large), keeps them in `cameras/cameras.json` and shows a warning over the cards within 1 km.
It needs a valid GPS fix; without one the block says so and nothing is fetched. The answer stays cached
when the car is offline. Map data © OpenStreetMap contributors. **Settings > Weather & clock > Speed
camera warnings** turns it off.

![The radar block and the warning over the cards](../../docs/screenshots/aref_carlyrics/hub.png)

## Screens

Rendered on a PC from the app's own drawing code with made-up data (`tools/screens.js`), not photos of a car.

![BMW HUBS in English](../../docs/screenshots/aref_carlyrics/hub-en.png)

![The standard cover and loading ring while the artwork lookup runs](../../docs/screenshots/aref_carlyrics/hub-loading.png)

### The hub

![BMW HUBS](../../docs/screenshots/aref_carlyrics/hub.png)

The news, song, lyrics, weather, match, radar and GitHub pictures are made up.

### On the centre screen

![BMW HUBS on the iDrive 7 centre screen](../../docs/screenshots/aref_carlyrics/hub-car.png)

A mockup at 1920 x 720: the app page inside the iDrive 7 screen, with the HMI's top strip and back column.

### Probe

![Probe](../../docs/screenshots/aref_carlyrics/probe.png)

Every value the car sends from the CarPlay, Android Auto, media and GPS interfaces, and the card caches.

### Home-screen widget

![Home-screen widget](../../docs/screenshots/aref_carlyrics/widget.png)

Add it to the iDrive home screen like BMW's own widgets. Long news headlines wrap instead of running off the
widget: up to three lines in the big size and two lines in the small size. Every 10 seconds it cycles through the weather
(city, temperature, condition, time), the Galatasaray match (crests/score/minute) and the latest news
headline. The small size shows the same states as two text lines.

![Widget: match](../../docs/screenshots/aref_carlyrics/widget-match.png)

![Widget: news](../../docs/screenshots/aref_carlyrics/widget-news.png)

## Settings

- **Language / Dil** - Turkce (default) or English. The page labels, news sources, weather conditions,
  dates change immediately; the choice is saved. Open Settings from the sliders button in the
  **Weather** card's top-right corner.
- **Media** - lyrics text size, translation, timing.
- **Weather & clock** - weather city (Ankara, Istanbul, Izmir, Bursa, Antalya, London, Berlin, New York),
  clock offset (**UTC+3** by default; automatic from the weather city, UTC, or a fixed offset) and the
  fixed speed-camera warnings.
- **Screen** - BMW's top bar is shown by default; this page hides it (and the `<` back tab) if wanted.
- **GitHub images** - tap the row to open BMW's text entry and type the public folder as
  `owner/repo/tree/branch/folder`; `github.com/` is added automatically.
- **More** - show the Probe tab.

![Settings > Language / Dil](../../docs/screenshots/aref_carlyrics/settings-language.png)

The Settings preview is a design mockup. The real Settings list is BMW's HMI screen; it opens from the sliders button in the Weather card's top-right corner.

## How it reads the car

The track comes from BMW's `MediaPlayer` interface (CarPlay is its instance `CarPlayMedia`, Android Auto `AndroidAutoProjected`):
`currentItemMetadata` for the title, artist and album, `currentItemTime` for the time in the song, and
`playerState` for play and pause. The position comes from the navigation's `currentLocation` when offered,
otherwise from `GPSData`'s `GPSPositionCAN` / `gpsRawData`; it is only read. The app also subscribes to every field of `CarPlayManager`,
`HmiMediaState` and `DynamicMediaPlayer`, for other sources. The **Probe** screen has three pages:

- **Values the car sends:** every field and its latest value.
- **Media interfaces in the catalog:** interfaces in the unit's SOME/IP catalog whose definitions name a
  title, an artist or now-playing data.
- **Subscriptions:** which interfaces answered, plus the news and weather cache state.

**Save report** writes all of it to `bmw-hubs-probe.txt` in the app's data folder; it is also written
every minute. A report from a car playing Apple Music tells the next version exactly which field to use.

## Cover and lyrics sources

1. the car's own `COVER_FILE` (the artwork the phone sent with the track; no internet needed);
2. Apple's iTunes Search API;
3. Deezer's public search;
4. MusicBrainz, then the Cover Art Archive.

Lyrics come from [LRCLIB](https://lrclib.net), a free, open database of synced lyrics. Songs that aren't
in English can show their meaning in English under the current line, and the pronunciation in Latin
letters (Settings -> Media -> Translation). The translations come from the app owner's own server: it
needs a `translate.json` (server address and key) in the app's data folder, which only that server puts
there. **Without it, nothing is sent anywhere and no translation shows.** A lyrics file that already has
`translation` / `romanization` still shows them.

## Safety

Read-only toward the car: it subscribes to and reads fields, and never calls a method or writes a value.
It draws only on the centre screen.

## Install

In the Store: **Settings > Add source**, type the repository that carries this app and pick its **main**
branch. The head unit builds it from source. The app needs internet through the Store's uplink for fresh
news, weather, lyrics and cover searches; without it the caches keep the last answers.

## Credits

The news, weather and match-score clients are adapted from [bmw-cluster](https://github.com/onurciner/bmw-cluster) (MIT).
News sources: BBC Türkçe, Webtekno and Anadolu Ajansı; weather from Open-Meteo.
The lyrics client (`stage/lyrics.js`) and the artwork resampling are from nickgcode's G's Music (MIT).
The JPEG decoder (`vendor/jpeg_decoder.js`) is jpeg-js (BSD-3-Clause) with pdf.js's decoder core
(Apache 2.0), as vendored in G's Music. The fonts in `data/fonts/` are baked from
[Inter](https://github.com/rsms/inter) (SIL Open Font License 1.1, `data/fonts/LICENSE-Inter.txt`) by
`tools/bake_fonts.py`. See `LICENSE`.
