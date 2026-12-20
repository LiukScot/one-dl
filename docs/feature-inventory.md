# Feature inventory

Every feature one-dl must have. The list is the union of the features of
Seal, YTDLnis, Palladium, cobalt, Parabolic, Open Video Downloader,
4K Video Downloader+ and Stacher, with the sources in
[docs/research/downloader-apps.md](research/downloader-apps.md).
A feature added to the product must be added here in the same change, and
its status updated when it ships. Every feature that is not done also has a step
in the [roadmap](roadmap.md), which names it.

Status: `planned` (nothing built), `partial`, `done`. `phase 2` marks a
feature of the iOS app ([roadmap](roadmap.md)).

## Input

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Share sheet | YTDLnis, Palladium | Share a link from Safari or another app and the download starts. | phase 2 |
| Clipboard detection | — | Opening the app with a supported link on the clipboard offers to download it. | phase 2 |
| Shortcuts actions | YTDLnis (Tasker), Palladium | A Shortcuts action takes a URL and starts a download. It cannot set yt-dlp options. | phase 2 |
| Add through the API | — | `POST` a link to the server and it joins the queue. It cannot set yt-dlp options. | done |
| Paste a link | all | Paste a link in the web page and download it. | done |
| Batch from a list | YTDLnis | Paste up to 500 links, one per line, and queue them all with the same choices. Enter sends them and Shift+Enter starts a line; on a touch screen Enter starts a line and the button sends. A line that is not a link is named and nothing is added. Importing a file of links is not built. | partial |
| Playlists and channels | Seal, YTDLnis, Palladium, OVD, 4K+, Stacher | Paste the link of a playlist or channel and pick its videos from a list of at most 500. A video opened from a playlist downloads alone, and the panel offers the others ([how](ytdlp-runtime.md#playlists-and-many-links)). | done |
| Subscriptions | YTDLnis, 4K+ | Follow a channel or playlist and get new uploads downloaded. | planned |

## Torrents

How they work: [torrents.md](torrents.md).

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Magnet links | — | Paste a magnet link and the torrent downloads. | done |
| `.torrent` files | — | Drop a `.torrent` file on the page and it downloads. | done |
| Pick files | — | Choose which files of a torrent to download, or all of them. | done |
| VPN status | — | The downloads page shows whether torrents leave through a VPN, on or off, and what they do in that state. | done |
| Warning without a VPN | — | Adding a torrent with the VPN off says that peers see the server's public address, and starts only after the user confirms. Settings can turn the question off. | done |
| VPN only | — | With `ONE_DL_VPN_INTERFACE` set, torrents connect only through that interface: if the VPN drops they stop, and go on when it is back. | done |
| Seeding status | — | A finished torrent that still uploads shows "seeding", its upload speed, its ratio (uploaded ÷ size) and the total uploaded. The total survives a pause and a restart. | done |
| Seeding details | — | A torrent shows how long it has seeded, how many peers are connected and why seeding stopped. | done |
| Upload speed | — | The speed box shows download and upload. | done |
| Seeding limit | Transmission | Seeding stops at a ratio or after a time, whichever comes first. Defaults: ratio 2.0, 7 days. Both can be changed or turned off in Settings. | done |
| Seeding limit per torrent | — | Stop one torrent now, let it seed without limits, or give it its own ratio. | done |
| Speed limits | Transmission | Limit total torrent download and upload speed in Settings, without a restart. Default: no limit. | done |
| Port check | — | Settings shows whether peers can reach the torrent port from outside. | done |
| Delete while seeding | — | Deleting the files of a torrent that is seeding warns that seeding stops. | done |

## Format and quality

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Quality choice | all | Pick best, 1080p, 720p or 480p as the most; the default is the best available. | done |
| Container choice | YTDLnis, Palladium, cobalt, Parabolic, OVD, 4K+ | Pick the original, MP4 that plays on an iPhone (the default) or MKV. | done |
| Last choices | — | The add panel starts from the choices of the last link, on every device ([how](ytdlp-runtime.md#choices-for-a-link)). | done |
| Codec choice | cobalt, OVD | Pick H.264, VP9 or AV1. | planned |
| Audio language / dub track | cobalt, 4K+ | Pick the audio track language. | planned |
| Presets | 4K+ (Smart Mode) | Save a format choice and reuse it with one tap. | planned |
| Per-site rules | Palladium | Set default options for one site. | planned |
| Custom yt-dlp arguments | YTDLnis, Palladium, OVD | Add arguments in Settings. Never accepted from external input. | planned |

## Audio

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Audio only | all | Download only the audio. | done |
| Audio format | cobalt, Parabolic, OVD, 4K+ | Pick the original, M4A (the default) or MP3. | done |
| Bitrate | cobalt | Pick the bitrate. | planned |
| Synced lyrics (`.lrc`) | YTDLnis | Fetch and save lyrics with the track. | planned |
| Video without audio | cobalt | Save the video track only. | planned |

## Metadata

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Embed metadata | Seal, YTDLnis, cobalt, Parabolic, OVD | Title, artist and date are in the saved file ([how](ytdlp-runtime.md#what-goes-in-the-file)). | done |
| Metadata editor | YTDLnis | Edit the metadata before saving. | planned |
| Thumbnail | Seal, YTDLnis | The thumbnail is the cover of the saved file, except a video kept in its original format. | done |
| Subtitles | Seal, YTDLnis, cobalt, Parabolic, OVD, 4K+ | Pick languages; embed or save them. Today: English and Italian inside the video, when the author wrote them. | partial |
| Chapters | YTDLnis | The file has the chapters of the site. Splitting by chapter is not built. | partial |
| SponsorBlock | Seal, YTDLnis, OVD | Remove sponsor segments or mark them as chapters. | planned |
| DeArrow titles | YTDLnis | Use the community title instead of the clickbait one. | planned |

## Queue

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Queue | YTDLnis, Palladium, OVD, 4K+, Stacher | Several downloads wait and run in order. The page shows one list: running and paused first, then waiting, then ready with the newest first. Failed downloads sit apart, above it. Removing a download asks first, whatever its state. | done |
| Parallel downloads | YTDLnis, Parabolic, OVD | Set in Settings how many links run at once, from 1 to 5, without a restart. `ONE_DL_PARALLEL` (default 2) counts until then. | done |
| Pause and resume | YTDLnis, OVD | Pause a download and resume it later. | done |
| Retry | YTDLnis | Retry a failed or cancelled download. | done |
| Schedule | YTDLnis | Start a download at a date and time. | planned |
| Search the queue | YTDLnis | With 10 downloads or more, a field finds them by words of the title or the site. | done |
| Background downloads | YTDLnis, Palladium | A download continues after the browser tab is closed. | done |

## Saving

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Download from the browser | — | Download a finished file to the phone or laptop from the page. | done |
| Download folder | — | Finished files go to the server folder set in the container. | done |
| Files deleted by someone else | — | When nothing is left of a finished download's files, for example after a cleanup job, it leaves the list within an hour, and a torrent stops seeding. It stays while one file is left, or while the download folder cannot be read. | done |
| Save to Photos | — | Videos, images and GIFs go to Photos; GIFs stay animated. | phase 2 |
| File name template | YTDLnis, Palladium, cobalt, Parabolic, OVD | Set a template and see a preview of the name. | planned |
| Folders by site or playlist | YTDLnis | Files are sorted into folders automatically. | planned |
| Nextcloud upload | YTDLnis | Send the file to a Nextcloud folder. | planned |

## Accounts

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Cookies per site | Palladium | Downloads from a site use its saved cookies, also through a short link (`youtu.be`). Settings shows how many sites have cookies, finds one by name, and deletes one or all. | done |
| Sign in inside the app | YTDLnis, Palladium (sideload), 4K+ | Sign in to a site in an in-app browser; its cookies are kept. | phase 2 |
| Import `cookies.txt` | Palladium, OVD | Upload a Netscape cookie file in Settings; it replaces the cookies of the sites it names. | done |
| Proxy | 4K+ | Route downloads through a proxy. | planned |
| YouTube PO token | YTDLnis | YouTube formats that need a PO token download. | planned |

## yt-dlp and gallery-dl

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| Versions in Settings | — | Settings shows the yt-dlp and gallery-dl versions in use, when the server last checked for updates and the error if an update failed. A button checks now. | done |
| Automatic updates | Seal, YTDLnis, Palladium, OVD | A new version installs by itself after its checksum passes. | done |
| Stable and nightly channels | Seal, YTDLnis, Palladium | Choose the channel. | planned |
| Pin and roll back | YTDLnis, Palladium | Keep a version, or go back to an earlier one. | planned |
| Terminal | YTDLnis | Run yt-dlp commands by hand. | planned |

## History and library

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| History | Seal, YTDLnis, Palladium, 4K+ | A finished download whose files a cleanup deleted stays in the list of the Downloads page, gray, under those that still have files ([why one list](../adr/0007-one-list-of-downloads.md)). Its button opens the add panel with the link filled in; a tap on the row opens the link or deletes the row. The search covers these too. They come 50 at a time, and one button clears them all. The trash button of a download that still has files deletes its files and its row, and nothing of it stays. Downloads finished before this feature are not remembered. | done |
| Incognito | Seal, YTDLnis | "Do not remember the link" in the add panel: the download leaves the list when its files are deleted. It counts only for that add and is off the next time. | done |
| Logs | YTDLnis | "Details" on a failed download shows what the downloader wrote in the last attempt, with a copy button. Links and cookie values are hidden ([how](ytdlp-runtime.md#architecture)). | done |
| Player and gallery | YTDLnis, Palladium, 4K+ | A tap on the picture of a finished download opens its videos, photos and sound over the page. A swipe, the arrows or the arrow keys move between its files. Going back in the browser closes it and stays on the page, as it does for the add panel. Videos and sound use the browser's own player, so its full screen, picture in picture and AirPlay work where the browser has them. A file the browser cannot open, such as some MKV on an iPhone, says so and offers to save it. | done |

## Interface

| Feature | Seen in | Acceptance check | Status |
| --- | --- | --- | --- |
| GoonCave design system | — | Same tokens and base components as GoonCave; light and dark mode; works at phone and desktop width. The navbar shows icons; on a desktop the active page also shows its name; its fill slides to the page tapped, the page rises in, and the add-link panel slides up from the bottom edge and back, on a wide screen over the + button, and stays above the on-screen keyboard. All motion stops with Reduce Motion. | done |
| Motion | — | Nothing appears, goes or moves with a jump. A download that comes fades in while the others slide down; one that goes fades where it was while those under it slide up; one that changes place slides there. Details, choices, the log and messages open and close in height. Pictures fade in once loaded, the viewer grows in and shrinks away, and the add panel fades from the link to the videos of a playlist or the files of a torrent. Entering takes 280 ms and leaving 200 ms. Typing a search, the first load and "Show more" do not slide rows; Reduce Motion stops every movement. Helpers in `frontend/src/lib/motion.ts`, `Reveal.tsx` and `RowMotion.tsx`. | done |
| Confirmation panel | — | Deleting a download or every cookie, and using a torrent without a VPN, ask in GoonCave's centred panel. The yes button says what it does; Cancel, Escape and a tap outside say no. It replaces the browser's own dialog, which some browsers answer without showing. | done |
| New page after an update | — | After an update of one-dl the next load shows the new page: the browser asks the server each time whether it changed. A page left open reloads by itself when the user comes back to it, unless the add panel is open or a field is in use. | done |
| Homepage widget | — | The Homepage dashboard shows active, queued and failed downloads and the speed ([widget](homepage-widget.md)). | done |
| Liquid Glass design | — | Native iOS 26 look; works with Reduce Transparency and Reduce Motion. | phase 2 |
| Progress notifications | Seal, YTDLnis, OVD | A notification says when a download ends or fails. | phase 2 |
| Live Activity | YTDLnis (live notifications) | Progress shows on the Lock Screen and in the Dynamic Island. | phase 2 |
| iOS widgets | — | A Home Screen widget shows the queue or pastes a link. | phase 2 |
| Translations | YTDLnis, Palladium, Parabolic | The interface is in English and Italian at least. | done |
| Errors that say what to do | — | A failed download says what failed, why, and offers the fix. Done for sign-in, format, private or removed content, a blocked country, too many requests, no network and a full disk. Any other failure shows the program's own error line. | done |
