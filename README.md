# Qube-Baileys

Qube-Baileys keeps the Baileys socket API and adds an opt-in calling manager
from the upstream `baileys-voip` package. The calling subsystem is separate
from the ordinary messaging socket; calls are not enabled unless requested.

## Install

```sh
npm install qube-baileys node-datachannel
```

Node calling uses `node-datachannel` for the default media relay. FFmpeg is
needed for transcoding media files; video output also needs FFmpeg with
`libx264`. Raw PCM can be used without FFmpeg. Use a host/network that permits
the relay traffic required by WhatsApp; a successful signaling offer alone
does not establish that media is flowing.

On Node versions without built-in `node:sqlite`, install `better-sqlite3` as
the SQLite driver before using `useQubeAuthState()`.

## Compact auth storage and pairing

```ts
import makeQubeSocket, { useQubeAuthState } from 'qube-baileys'

const authState = await useQubeAuthState('./session.sqlite')
const qube = makeQubeSocket({
	auth: authState.state,
	calling: { enabled: true }
})

qube.ev.on('creds.update', authState.saveCreds)
qube.ev.on('connection.update', update => {
	if (update.connection === 'open') console.log('connected')
})

await qube.connect()
```

`useQubeAuthState()` stores credentials and Signal keys in one SQLite database
instead of creating a growing directory of JSON key files. Close it on
shutdown. SQLite can create temporary `-wal` and
`-shm` sidecars while open; a clean `close()` flushes and closes the database.

Qube defaults to `autoConnect: false`, so event handlers are attached before
pairing or the first connection attempt. Call `connect()` after registering
listeners. Baileys' reconnect policy remains active; set `autoConnect: true`
only if you specifically need the older eager-connect behavior. The socket
otherwise retains Baileys auth restoration, messaging, media messages, and
ordinary events.

To move an existing multi-file session, use Baileys' exported
`migrateAuthState()` helper. It leaves the source untouched; verify its result
and test the SQLite session before archiving the old directory:

```ts
import { migrateAuthState, useMultiFileAuthState, useQubeAuthState } from 'qube-baileys'

const oldAuth = await useMultiFileAuthState('./auth')
const newAuth = await useQubeAuthState('./session.sqlite')
const migration = await migrateAuthState({ from: oldAuth.state, to: newAuth.state })
await newAuth.saveCreds()
if (!migration.verified || migration.warnings.length > 0) {
	throw new Error('Auth migration needs review')
}
```

## Stream audio or video files into calls

```ts
const calls = qube.call
if (!calls) throw new Error('calling must be enabled')

const audio = await calls.voice('1234567890@s.whatsapp.net', './welcome.mp3')
console.log(audio.call.status, audio.resource.error)
audio.stop()
await audio.call.hangup()

const video = await calls.video('1234567890@s.whatsapp.net', './clip.mp4', {
	width: 640,
	height: 360,
	fps: 15
})
video.stop()
await video.call.hangup()
```

The helpers wait for the outgoing call to become active before starting media.
`voice()` accepts file paths, URLs, or readable streams that FFmpeg can decode.
`video()` does the same and encodes H.264 Constrained Baseline; set the output
dimensions and optional frame rate. Each result includes the upstream `Call`,
player, resource, and `stop()` cleanup. A call ending also stops its player.
`stop()` stops media but does not hang up the call.

For incoming calls, accept first and stream into that active call:

```ts
calls.on('incoming', async offer => {
	try {
		const call = await offer.accept({ video: offer.isVideo })
		if (offer.isVideo) {
			await calls.streamVideo(call, './answer.mp4', { width: 640, height: 360 })
		} else {
			await calls.streamAudio(call, './answer.mp3')
		}
	} catch (error) {
		console.error('Call setup failed', error)
	}
})
```

`IncomingCall.reject()` declines an offer. `CallManager.active` and
`CallManager.ringing` are keyed by call ID. The upstream `Call` state exposes
status and end reason. Destroy the manager, then the socket, then close the auth
database during shutdown.

Media transport and codecs come from upstream `baileys-voip`, not a Qube-owned
codec or transport. Incoming audio/video reception and lower-level player and
receiver APIs are available through the re-exported upstream package. Media
handling should be used only with appropriate authorization and consent;
recording is not enabled by this package.

## Test one call with your second number

To create the calling account's session, run `npm run session:generate` in a
private interactive terminal. It prompts for the phone number of the account
you want to link, requests a pairing code, and displays it briefly in that
terminal. On that account's phone, open **Linked devices → Link a device →
Link with phone number instead** and enter the code. The code is not written
to a file or application log, and the generator clears the terminal when
pairing completes. Use a separate `QUBE_AUTH_DB` path for each account.

The local runner uses an **already paired** SQLite session for the calling
account and places exactly one call to the recipient you specify. Answer it on
your other phone. It does not print QR codes, pairing codes, auth state, or the
recipient number. It stops after the media ends, a five-minute limit, or a
remote hangup.

```sh
QUBE_LIVE_TEST_ACK=I_OWN_BOTH_ACCOUNTS \
QUBE_AUTH_DB=./session.sqlite \
QUBE_TEST_RECIPIENT=YOUR_OTHER_NUMBER \
QUBE_TEST_MEDIA=./sample.mp3 \
npm run test:live
```

For video, set `QUBE_TEST_KIND=video` and pass a video file; optional canvas
settings are `QUBE_VIDEO_WIDTH`, `QUBE_VIDEO_HEIGHT`, and `QUBE_VIDEO_FPS`.
This is a live authorized test, not part of CI. Keep the SQLite session file
private and do not send it in chat. The script requires `node-datachannel` and
the corresponding FFmpeg codecs. It cannot pair a new account; create or
migrate the local paired SQLite session first.

## Verified capability status

The source audit is in [docs/call-capability-audit.md](docs/call-capability-audit.md).
Qube delegates calls to upstream `baileys-voip` 0.1.3; its documented
capabilities and upstream-reported device tests are not a live verification of
this Qube wrapper. No authorized Qube live call was performed in this session.

## Runtime diagnostics

Run a local, non-network prerequisite check before pairing or live testing:

```sh
npm run diagnostics
```

This reports FFmpeg availability, `node-datachannel` availability, UDP socket
binding, and media-file playback readiness. It does not print credentials,
pairing codes, phone numbers, or session contents.
