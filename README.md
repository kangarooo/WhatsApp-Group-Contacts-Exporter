# WhatsApp Group Contacts Exporter

Browser extension for **Chrome and Firefox** that exports the members of your WhatsApp Web groups to CSV, Google Contacts CSV or vCard.

Names look like `2024 Group name - ★ Person`. The year is the year the group was created, ★ means you have the person saved.

## Install

**Chrome / Edge / Brave:** open `chrome://extensions`, turn on *Developer mode*, *Load unpacked*, choose this folder.

**Firefox (140 or newer):** open `about:debugging#/runtime/this-firefox`, *Load Temporary Add-on*, choose `manifest.json`.
A temporary add-on is removed when Firefox closes. To install it permanently, get it signed as *unlisted* on [addons.mozilla.org](https://addons.mozilla.org/developers/).

## Use

1. Log in to [web.whatsapp.com](https://web.whatsapp.com) and wait for chats to finish loading.
2. Click the extension icon, then **Scan all groups**. No scrolling or opening groups needed.
3. If some groups are listed as having no member list, open their *Group info* once and scan again.
4. Filter, then export.

## Changes and overlaps

- **Since previous scan** shows who joined, left or was removed. The change log keeps every change noticed so far and downloads as CSV. Changes are only seen when you scan, and a group is compared once both scans have its member list.
- **In 2+ of my groups** shows people who appear in several groups, most groups first. Past memberships count too.

## What it can and cannot get

| Status | Meaning |
|---|---|
| current | In the member list now |
| left / removed / past | No longer in the group, as recorded by WhatsApp Web |
| was member | Cached member list of a group you are no longer in |
| seen in history | Wrote or was added in a group, from messages stored in this browser |

- It reads only what WhatsApp Web has stored in this browser. Older history that was never synced is not there, and WhatsApp itself lists past members only for a limited time.
- In groups you were removed from, WhatsApp may have deleted the member list. Then only people found in chat history can be recovered.
- Some people hide their number (WhatsApp `@lid` ids). They are in the CSV without a phone and are skipped in Google / vCard exports.
- Every scan is merged with earlier ones, so someone who leaves later stays in your list as *past*.

## Privacy

Everything stays on your computer. No network requests, no analytics. Message text is never read, only who wrote and when.

The exported files contain other people's phone numbers: keep them private and do not use them for bulk messaging. Automated export is not supported by WhatsApp and its terms restrict it, so use it at your own risk. Not affiliated with WhatsApp or Meta.

## Development

`scan.js` reads WhatsApp Web's internal IndexedDB (`model-storage`). If WhatsApp changes it, use **Diagnostics** in the popup: it copies store and field names without any contact data.

## License

Copyright (c) 2026 Jānis Ķengurs. All rights reserved. Proprietary, see [LICENSE](LICENSE).
Contact: kangarooo@gmail.com
