# Cloud Photo Printing: specification

Status: v0.2 · 27 December 2026

## 1. Goal

Get photos from Google Photos onto paper from a local Epson printer, in one place:

1. **Select** photos stored in Google Photos.
2. **Edit** them and arrange them on a sheet.
3. **Print** them at the right size, on the right paper.

It is a single-user app that runs on the user's own Mac, as a Mac app or in a browser during development. A mobile version may follow; it is out of scope now, but should not require a rewrite.

## 2. Constraints that shape the design

| Fact | Consequence |
|---|---|
| Since 31 March 2025 Google no longer lets third-party apps list a user's whole library. | We cannot build our own library browser. Selection happens in Google's **Photos Picker** (which has search and albums); the app receives only what was picked. |
| The Picker cannot be shown in an iframe. | It opens in a popup that closes itself when the user is done. |
| Picked download links last 60 minutes and need a token. | Photos are copied to local disk straight after picking. |
| Google removes location data from downloads. | No location features. |
| A browser cannot silently choose the printer, paper type, quality or borderless mode. | A small local server prints through macOS (CUPS) with the Epson driver. |
| Borderless printing slightly enlarges the image, so the edges are lost. | The preview marks the area at risk. |

Target printer: **Epson ET-8500** through its Epson driver. Paper sizes, paper types, trays and quality levels are read from the installed driver, not hard-coded. Other printers get the generic options.

## 3. Functional requirements

### 3.1 Select
- **S1** Pick up to 2,000 photos at a time in the Google Photos Picker. The first use asks for Google sign-in.
- **S2** Show import progress. Videos are skipped and counted. Picking the same photo twice does not duplicate it.
- **S3** Add files from the Mac by button or drag and drop (JPEG, PNG, WebP, TIFF, HEIC).
- **S4** Imported photos form a tray that can be reordered and removed from. Removing deletes only the app's copy.
- **S5** The tray and all edits survive a restart.

- **S6** Google sign-in works without setup when the build includes a shared registration. A user can switch to their own registration and back; switching signs them out.

### 3.2 Edit (per photo, non-destructive)
- **E1** Rotate in 90° steps.
- **E2** Crop by zooming and dragging inside the frame; fill the frame or fit the whole photo.
- **E3** Brightness, contrast, saturation (0 = black and white), warmth. Reset.
- **E4** Caption, used by the instant-photo layout.
- **E5** Number of copies.
- **E6** Warn when a photo will print below 150 dpi.

### 3.3 Layout (whole job)
- **L1** Paper size, from the chosen printer.
- **L2** Layouts: full page, white border, instant photo, 2, 4, 6 or 9 per page.
- **L3** Orientation: automatic (least cropping, per sheet), portrait, landscape.
- **L4** Adjustable margin and gap. Photos flow onto as many sheets as needed.
- **L5** The preview and the print use the same geometry and colour code.

### 3.4 Print
- **P1** Choose printer, paper type, tray, quality and borderless. Default quality is the driver's own recommendation for the paper type.
- **P2** Open the exact PDF that will be printed.
- **P3** Print, follow the job's status, and cancel it.
- **P4** Nothing is sent to the printer without a click on Print.

## 4. Architecture

```
Browser (React)  ──HTTP, localhost only──  Local server (Node, Express)
  tray, preview, controls                    ├─ Google OAuth + Picker API
                                             ├─ photo store      data/photos/
        shared/ (pure TypeScript)            ├─ renderer         sharp → PDF
        sheet geometry, colour matrix,       └─ printing         lp / lpstat (CUPS)
        project schema
```

- **`shared/`** holds geometry in millimetres and the colour matrix. The browser applies them with CSS and SVG, the server with pixels.
- **Rendering**: each sheet becomes one 360 dpi sRGB image on a PDF page of the exact paper size, so nothing is rescaled by the print dialog.
- **Mac app**: Electron runs the same server inside the app and shows the same interface in a window. Google pages open in the user's browser, because Google refuses sign-in inside app windows.
- **Port**: the app uses 5178, or any free port if that is taken. Google accepts any local port for "Desktop app" registrations; "Web application" ones need 5178.
- **HEIC** is converted with macOS's built-in `sips`.
- **State**: one JSON project file. No database.

### API

| Method and path | Purpose |
|---|---|
| `GET /api/project`, `PUT /api/project` | Load, save the project |
| `POST /api/photos?name=` | Add a file (raw body) |
| `DELETE /api/photos/:id` | Remove a photo |
| `GET /api/photos/:id/:size` | `thumb` or `preview` image |
| `GET /api/google/pick` | Popup entry: sign in if needed, then open the Picker |
| `GET /api/google/callback` | OAuth return address |
| `PUT /api/google/client`, `DELETE /api/google/client` | Use the user's own registration, or go back to the shared one |
| `GET /api/google/status`, `POST /api/google/cancel`, `POST /api/google/disconnect` | Import state, stop, sign out |
| `GET /api/printers` | Printers and their options |
| `POST /api/render` | Project → PDF |
| `POST /api/print`, `GET /api/jobs/:id`, `DELETE /api/jobs/:id` | Print, follow, cancel |

## 5. Privacy and security

- The server listens on `127.0.0.1` only, and rejects foreign `Host` and `Origin` headers so other websites cannot reach it.
- In the Mac app, API calls also need a random key that only the app window has. The two addresses the browser opens for Google sign-in are the exception.
- The shared Google registration is added at build time and is not in the repository.
- Google access is read-only and limited to photos the user picks.
- Credentials, tokens and photos stay in the app's data folder on this Mac. In the repository, git ignores `data/`. Token files are readable by the user only.
- Printer commands run without a shell, and options are checked against the driver's list.

## 6. Out of scope for now

Printing from a phone, online print services, several saved projects, mixing layouts in one job, free-form collage, red-eye removal and retouching, custom ICC profiles, wide-gamut output, writing back to Google Photos.

## 7. Distribution

| Step | Removes |
|---|---|
| Free release on GitHub | Nothing: macOS blocks the first launch, and Google allows at most 100 users for an unverified project |
| Apple Developer membership, signing and notarization | The macOS warning |
| Google verification | The Google warning and the 100-user limit |

Builds are for Apple silicon only.

## 8. Next steps

1. Fixed photo sizes on larger paper with cut marks (for example two 10 × 15 cm on A4).
2. A different layout per sheet; saved presets ("10 × 15 glossy").
3. **Mobile**: allow access from a phone on the home network with a pairing code. The Mac stays the print server; the interface is already separate from it.
