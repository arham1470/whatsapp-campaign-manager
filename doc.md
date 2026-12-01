# WhatsApp Bulk Manager

Install dependencies:

```powershell
npm install
```

Start the bot and Management UI:

```powershell
npm start
```

Then open the Management UI in your browser at:

```text
http://localhost:3000
```

## Browser Selection

The project automatically uses Google Chrome or Microsoft Edge installed in
their standard Windows locations. To use a browser installed elsewhere, set
`PUPPETEER_EXECUTABLE_PATH` before starting:

```powershell
$env:PUPPETEER_EXECUTABLE_PATH = 'C:\path\to\chrome.exe'
npm start
```

## Linking WhatsApp

On the first run, scan the QR code shown in the Management UI (or in the terminal):

1. Open WhatsApp on your phone.
2. Open **Settings** (iPhone) or the three-dot menu (Android).
3. Choose **Linked devices** > **Link a device**.
4. Scan the QR code.

The login is saved in `.wwebjs_auth`, so subsequent runs normally do not require another QR scan. You can also **Restart** or **Log out** directly from the top bar of the UI.

## Bulk Messaging with Photo Templates

1. **Import numbers**: Upload a `.csv` or `.txt` file, or paste numbers directly (one per line, e.g. `9876543210,John` or CSV headers `phone,name,offer`). Set **Default Country Code** (e.g. `91` or `1`) if your numbers do not include a country code.
2. **Create template**: Write your message using placeholders like `{{name}}` or `{{phone}}` (or any custom CSV column name) and optionally attach a **Photo** (JPG, PNG, WebP, GIF). Check the **Live Message Preview** before sending.
3. **Configure delay**: Set **Min Delay** and **Max Delay** (seconds between messages).
4. **Run & track**: Click **Save Draft** or **Create & Start Sending**. Use **Start / Resume**, **Pause**, **Stop**, and **Export CSV** in the tracking panel to monitor `pending`, `sending`, `sent`, `delivered`, `read`, and `failed` statuses in real time.

Campaign history and tracking data are stored locally in `data/campaigns.json`, and uploaded template photos are saved in `uploads/`.

Stop the server with `Ctrl+C`.
