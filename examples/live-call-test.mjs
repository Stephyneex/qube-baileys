import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { CallStatus, checkQubeRuntime, makeQubeSocket, useQubeAuthState } from '../dist/index.js'

const required = name => {
	const value = process.env[name]?.trim()
	if (!value) throw new Error(`Set ${name} in your local environment`)
	return value
}

if (process.env.QUBE_LIVE_TEST_ACK !== 'I_OWN_BOTH_ACCOUNTS') {
	throw new Error('Set QUBE_LIVE_TEST_ACK=I_OWN_BOTH_ACCOUNTS to confirm this single authorized test')
}

const dbPath = required('QUBE_AUTH_DB')
const rawRecipient = required('QUBE_TEST_RECIPIENT')
const mediaInput = required('QUBE_TEST_MEDIA')
const kind = process.env.QUBE_TEST_KIND ?? 'audio'
if (kind !== 'audio' && kind !== 'video') {
	throw new Error('QUBE_TEST_KIND must be audio or video')
}

const digits = rawRecipient.replace(/\D/g, '')
if (!rawRecipient.includes('@') && (digits.length < 8 || digits.length > 15)) {
	throw new Error('QUBE_TEST_RECIPIENT must be a full JID or 8-15 digit phone number')
}
const recipient = rawRecipient.includes('@') ? rawRecipient : `${digits}@s.whatsapp.net`
const media = /^https?:\/\//i.test(mediaInput) ? mediaInput : resolve(mediaInput)

const runtime = await checkQubeRuntime()
if (!runtime.ffmpeg) {
	throw new Error('FFmpeg is unavailable. Install FFmpeg and set FFMPEG_PATH if it is outside PATH.')
}
if (!runtime.nodeDatachannel) {
	console.error('node-datachannel is unavailable. Install it; Android-login sessions may instead require a UDP relay dialer.')
}
if (!runtime.udp) {
	throw new Error('The host cannot bind a UDP socket. Live media relay traffic is not expected to work.')
}

try {
	await access(dbPath)
} catch {
	throw new Error('QUBE_AUTH_DB must point to an existing, paired Qube SQLite session')
}

const authState = await useQubeAuthState(dbPath)
if (!authState.state.creds.me) {
	authState.close()
	throw new Error('This SQLite session is not paired; pair it locally before the live-call test')
}
const qube = makeQubeSocket({
	auth: authState.state,
	calling: { enabled: true }
})

qube.ev.on('creds.update', () => {
	void authState.saveCreds().catch(() => console.error('Could not save local auth state'))
})
qube.ev.on('connection.update', update => {
	if (update.connection === 'open') console.log('WhatsApp socket connected')
	if (update.connection === 'close') console.error('WhatsApp socket closed')
})

let stream
try {
	if (!qube.call) throw new Error('Calling is not enabled')
	await qube.connect()

	stream =
		kind === 'audio'
			? await qube.call.voice(recipient, media)
			: await qube.call.video(recipient, media, {
					width: Number(process.env.QUBE_VIDEO_WIDTH ?? 640),
					height: Number(process.env.QUBE_VIDEO_HEIGHT ?? 360),
					fps: Number(process.env.QUBE_VIDEO_FPS ?? 15)
				})

	console.log(`Call is active; streaming the ${kind} source.`)
	const deadline = Date.now() + 5 * 60_000
	while (!stream.resource.ended && stream.call.status !== CallStatus.Ended) {
		if (stream.resource.error) throw stream.resource.error
		if (Date.now() >= deadline) throw new Error('Live test exceeded the five-minute limit')
		await sleep(250)
	}
	if (stream.resource.error) throw stream.resource.error
	if (!stream.resource.ended) throw new Error('The call ended before the local media source finished')
	await stream.call.hangup()
	console.log('Local source finished; confirm playback on the other phone. This runner cannot verify remote playback.')
} finally {
	try {
		stream?.stop()
	} finally {
		try {
			await qube.call?.destroy()
		} finally {
			try {
				await qube.destroy()
			} finally {
				authState.close()
			}
		}
	}
}
