# Cloud Photo Printing

Pick photos from Google Photos, adjust and lay them out, and print them on your own photo printer. Everything runs on
your Mac: photos go from Google to your computer to your printer, and nowhere else.

The design is described in [docs/SPEC.md](docs/SPEC.md).

## Install the Mac app

Needs a Mac with Apple silicon and a printer that is already set up in macOS.

1. Download the `.dmg` from the Releases page and drag **Cloud Photo Printing** to Applications.
2. Open it. macOS blocks it the first time, because the app is not registered with Apple.
3. Go to **System Settings › Privacy & Security** and click **Open Anyway**.

Click **Pick from Google Photos** to start. Your browser opens for Google sign-in and for picking photos. Google may
warn that the app is unverified.

### Use your own Google registration

Builds that come with a shared Google registration work straight away, but Google limits how many people can use one.
To use your own, open **Google settings** in the app and follow the steps under **Use my own Google registration**.
It is free. While your Google project is in "Testing" mode, Google asks you to sign in again every 7 days.

## Printing

Paper sizes, paper types, trays and quality come from the printer's macOS driver. Set the paper type to match what is
loaded, because it controls how much ink is used. Print one sheet first when you use a new paper. Developed with an
Epson ET-8500; other printers get their standard options.

## Develop

Needs macOS and Node 24 or newer.

| Command | Purpose |
|---|---|
| `npm install` | Install dependencies |
| `npm run dev` | Run in a browser at http://localhost:5178, reloading on changes |
| `npm start` | Build and run in a browser |
| `npm run app` | Build and run the Mac app without packaging it |
| `npm test`, `npm run typecheck` | Checks |
| `npm run package` | Build the `.dmg` and `.zip` in `release/` |

### Include a shared Google registration in a build

1. In Google Cloud, create an OAuth client of type **Desktop app** and download its JSON file.
2. Save it as `build/google-client.json`. Git ignores this file; do not commit it.
3. Run `npm run package`.

Google does not treat a desktop client's secret as confidential, and anyone can extract it from the app. It gives no
access to anyone's photos, but others could use up the project's user limit.

### Data

The Mac app keeps photos, edits and the Google sign-in in `~/Library/Application Support/Cloud Photo Printing/data`.
When run from this folder with `npm start` or `npm run dev`, it uses `data/`, which git ignores.

| Variable | Purpose |
|---|---|
| `PORT` | Port for `npm start` and `npm run dev`. Default `5178`. |
| `PHOTO_DATA_DIR` | Where photos and settings are stored |
| `GOOGLE_SHARED_CLIENT` | Path to a shared registration file |
| `LP_COMMAND` | Print command. Point it at a script to test without paper. |

## Licence

[MIT](LICENSE). The libraries it uses have their own licences; their notices are inside the app, in
`Contents/Resources`.
