# Call capability audit

Audit scope: `zahid-md-botz/awan-baileys` at commit `a626362`, compared with
`WhiskeySockets/Baileys` at commit `668fb0d`. “Verified” below means verified
by an authorized live call or a focused automated call test, not merely present
in source. No authorized live session was available for this audit.

| Capability | Implemented | Verified | Evidence | Limitations |
|---|---|---|---|---|
| Incoming call detection | Yes | No | `src/Socket/messages-recv.ts` handles `CB:call`, parses the call info child, and emits `call`; `src/Types/Events.ts` exposes `WACallEvent[]`. | No call-specific automated test or live-session evidence was found in Awan. |
| Voice/video distinction | Yes | No | On `offer`, Awan checks for a `video` child, sets `isVideo`, and caches call metadata by ID in `src/Socket/messages-recv.ts`. | Classification of a signaling offer does not prove media negotiation succeeds. |
| Outgoing voice call | Yes, in the bundled engine | No | `lib/voip/index.js` exposes `call()`; `lib/voip/call/WaCallManager.js` creates an outgoing audio offer. | The engine is tracked JavaScript under `lib/voip`, not authored TypeScript under `src`; no call tests/live session evidence were found. |
| Outgoing video call | Yes, in the bundled engine | No | `WaCallManager.startCall()` selects video; `lib/voip/media/WaVideoEngine.js` encodes H.264 and sends video access units. | Requires a working media relay, outbound/inbound UDP, and FFmpeg with libx264; no real-device validation in this audit. |
| Accept call | Yes, in the bundled engine | No | `Voip.accept()`, `VoipClient.answer()`, and `WaCallManager.acceptCall()` are implemented. | Not a core Baileys socket method; uses the separate engine. |
| Reject call | Yes | No | Core `rejectCall(callId, callFrom)` builds a `<reject>` stanza in `src/Socket/messages-recv.ts`; VoIP exposes `reject()`. | Source confirms stanza generation only; no live peer response verified. |
| Terminate call | Yes, in the bundled engine | No | `hangup()` delegates to `endCall()`; media-session cleanup is implemented. | No call test/live-session evidence found. |
| Receive audio | Yes, in the bundled engine | No | `WaCallMediaSession` emits inbound audio and the coordinator/client forward `inbound_audio` PCM. | No test demonstrates end-to-end reception or playback. |
| Transmit audio | Yes, in the bundled engine | No | `WaAudioEngine` decodes media through FFmpeg and sends captured PCM through its audio sender. | Requires FFmpeg and a functioning UDP/relay path. |
| Receive video | Yes, in the bundled engine | No | `WaCallMediaSession` emits `call_inbound_video`; the client forwards `inbound_video` access units. | No test demonstrates end-to-end reception/rendering or real-device compatibility. |
| Transmit video | Yes, in the bundled engine | No | `WaVideoEngine` encodes H.264 via FFmpeg/libx264 and submits access units to its video sender. | Requires FFmpeg/libx264 and a functioning UDP/relay path. |

## What the sources establish

Awan implements call signaling and control beyond notifications, and ships an
intended full-duplex media pipeline. Its package exports the helper
`createAwanVoip()` through `src/Utils/index.ts`, while the ordinary Baileys
socket remains the WebSocket/auth/messaging layer. The media engine's files are
present in the package's tracked `lib/voip` tree and its example wires a
`Voip` instance to the existing socket. Awan's `VCALL.md` states that inbound
UDP is required and that the invite can be sent while audio/video still cannot
flow on UDP-blocked hosts.

These are implementation findings, not proof of working calls. Awan's own
repository has no focused call test suite or sanitized call fixtures; no
authorized phone-to-client live session was run here. In particular, media
codec and relay code must not be represented as verified just because classes
and send/receive methods exist.

## Upstream comparison

At the inspected upstream revision, the `baileys` package handles socket
signaling primitives: call events, `rejectCall()`, call links, and
`setCallStanzaHandler()`. Actual calling is a separate `baileys-voip`
package. Upstream describes a Rust/WASM `whatsapp-rust` calling stack for
signaling/state, SRTP, RTP/RTCP, STUN, MLow/Opus, and H.264, using
`node-datachannel` for Node media relay. Its release notes say 1:1 voice/video
was tested against iPhone, Mac, Android, and Web. This audit did not reproduce
those live tests; the claim is attributed to upstream.

The upstream package exposes an incoming offer with `accept()`/`reject()`,
outgoing `place()`, call state and hangup, and audio/video player and receiver
APIs. That is a stronger and better-supported baseline than relying on Awan's
unverified bundled engine. `node-datachannel` is an optional peer dependency
of `baileys-voip`; Node deployments need it for the default relay, and FFmpeg
is needed for media transcoding.

## Licensing and unavailable integrations

Awan declares MIT and preserves upstream notices in `NOTICE`; this project
does not copy Awan's media engine. Upstream Baileys declares MIT. The inspected
`baileys-voip` package declares MIT and is distributed from the same upstream
repository.

The supplied Essenza-MD and M.A.R.V.I.S. repository URLs returned GitHub
“Repository not found” during inspection. Their import/plugin surfaces could
not be audited or integration-tested.

## Qube implementation status

Qube now provides convenience methods around the upstream package's documented
media API. Unit tests verify the wrapper starts the appropriate call, waits
for `Active`, creates the audio/video resource, attaches its player, and
cleans up on timeout or explicit stop. These tests do not test the underlying
relay, WASM media engine, or a WhatsApp device.

| Capability | Qube surface | Verified here | Still unverified |
|---|---|---|---|
| Outgoing audio file call | `qube.call.voice(jid, fileOrStream)` | Wrapper unit test | Whether a real account connects and receives audible media |
| Outgoing video file call | `qube.call.video(jid, fileOrStream, { width, height, fps })` | Wrapper unit test | Whether a real account connects and receives rendered video |
| Media in an accepted call | `streamAudio()` / `streamVideo()` | Wrapper unit test for audio setup | Full incoming-call media flow against a phone |
| File-format handling | Upstream `createAudioResource()` / `createVideoResource()`; FFmpeg-backed where needed | Package import and wrapper wiring | Specific formats, host FFmpeg build, and relay compatibility |
| Incoming detection and controls | Re-exported upstream `CallManager` (`incoming`, accept/reject, hangup) | Not separately integration-tested by Qube | Incoming real-device signaling/lifecycle |
| Receive audio/video | Re-exported upstream `Call.receiver` APIs | Not tested by Qube | Real end-to-end media reception |
| Compact auth storage | `useQubeAuthState(dbPath)` uses Baileys SQLite auth | Test confirmed a single SQLite file after close | Long-lived account operation and host-specific SQLite driver behavior |
| Pairing startup ordering | Qube defaults `autoConnect` to false; install handlers, then call `connect()` | Factory behavior unit-tested | Live QR/phone-number pairing and subsequent reconnection |
| Phone-number pairing code | `npm run session:generate` uses `requestPairingCode()` and stores the resulting linked session in SQLite | Runner syntax-checked only | Live pairing with a WhatsApp device |

No Qube feature above is represented as live-verified. Upstream's own
device-testing statements remain attributed to upstream and are not substituted
for a Qube-authorized test session.

## Hardening status

Qube 0.1.0 adds a connection-in-flight guard, duplicate voice/video request
coalescing per recipient, runtime prerequisite diagnostics, and explicit
media cleanup on call termination. These are unit-testable wrapper behaviors,
not claims about underlying relay or device compatibility.
