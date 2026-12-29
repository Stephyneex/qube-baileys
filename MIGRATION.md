# Migration from awan-baileys

Qube uses Baileys' standard socket and message APIs, and opts in to calling
through the separately maintained upstream `baileys-voip` package. It does not
carry Awan's bundled `lib/voip` engine or claim that Awan's custom media stack
has been verified.

| Awan usage | Qube equivalent |
|---|---|
| `makeWASocket(config)` from `@zahidtechx/awan-baileys` | `makeQubeSocket(config)` from `qube-baileys`; without `calling.enabled`, this remains an ordinary Baileys socket |
| `useMultiFileAuthState('./auth')` | `useQubeAuthState('./session.sqlite')`; one SQLite database replaces the JSON auth-key directory |
| `new Voip(conn, opts)` or `createAwanVoip(conn, opts)` | Set `calling: { enabled: true }`; use the attached `qube.call` manager |
| `voip.call(number, audioFile)` | `await qube.call.voice(jid, audioFile)` |
| `voip.call(number, videoFile, resolution)` | `await qube.call.video(jid, videoFile, { width, height, fps })` |
| `voip.accept(callId, mediaFile)` | Handle `qube.call`'s `incoming` event, call `offer.accept({ video })`, then `streamAudio()` or `streamVideo()` |
| `voip.reject(callId)` | `offer.reject()` |
| `voip.hangup(callId)` | `call.hangup()` |
| `call.on('connected'/'ended')` | `call.on('stateChange', ...)` and await `entersState(call, CallStatus.Active, timeoutMs)` |
| `checkAwanVoipHost()` | No equivalent promise; install the required relay adapter and check the deployment's FFmpeg and network setup directly |

`makeQubeSocket()` defaults to `autoConnect: false`. Register connection and
credential handlers before calling `connect()`; pass `autoConnect: true` to
retain eager startup. Register `creds.update` to `authState.saveCreds`, then
destroy the call manager and socket before calling `authState.close()`.
`node-datachannel` and FFmpeg are runtime deployment requirements for the
corresponding media paths; installing Qube alone does not guarantee a
reachable WhatsApp media relay.

The supplied Essenza-MD and M.A.R.V.I.S. repositories were inaccessible during
the initial audit, so no project-specific import mapping is asserted here.
