# WhatsApp Web sidecar

Local Express service used by the Vay Tutor API to send scholarship marksheets.

## Packaged install

`desktop/scripts/stage-full.js` runs `npm ci` here and copies the service (with `node_modules`) into `desktop/host/resources/whatsapp-service`. Electron Builder ships that folder as an extra resource. The host supervisor starts it on every institute startup (login task / app launch / `--supervisor`) and stops it with the host.

## Local development

```bash
npm ci
WHATSAPP_SERVICE_PORT=8765 WHATSAPP_DATA_DIR=../../../../backend/data npm start
```

The API talks to `http://127.0.0.1:8765` (`WHATSAPP_SERVICE_URL`). Auth session files live under `{DATA_DIR}/whatsapp-auth`.
