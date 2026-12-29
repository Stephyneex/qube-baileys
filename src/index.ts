import makeWASocket, { type UserFacingSocketConfig, type WASocket } from 'baileys'
import { useSqliteAuthState } from 'baileys'
import {
	CallStatus,
	createAudioPlayer,
	createAudioResource,
	createCallManager,
	createVideoPlayer,
	createVideoResource,
	entersState,
	type AudioPlayer,
	type AudioResource,
	type Call,
	type CallManager,
	type CallManagerOptions,
	type VideoPlayer,
	type VideoResource
} from 'baileys-voip'
import type { Readable } from 'node:stream'

export * from 'baileys'
export * from 'baileys-voip'

export type QubeStreamOptions = {
	connectTimeoutMs?: number
}

export type QubeVideoStreamOptions = QubeStreamOptions & {
	width: number
	height: number
	fps?: number
}

export type QubeAudioStream = {
	call: Call
	player: AudioPlayer
	resource: AudioResource
	stop: () => void
}

export type QubeVideoStream = {
	call: Call
	player: VideoPlayer
	resource: VideoResource
	stop: () => void
}

export type QubeCallingOptions = CallManagerOptions & {
	enabled?: boolean
}

export type QubeCallManager = CallManager & {
	voice: (jid: string, input: string | Readable, options?: QubeStreamOptions) => Promise<QubeAudioStream>
	video: (jid: string, input: string | Readable, options: QubeVideoStreamOptions) => Promise<QubeVideoStream>
	streamAudio: (call: Call, input: string | Readable, options?: QubeStreamOptions) => Promise<QubeAudioStream>
	streamVideo: (call: Call, input: string | Readable, options: QubeVideoStreamOptions) => Promise<QubeVideoStream>
}

export type QubeSocketConfig = UserFacingSocketConfig & {
	calling?: QubeCallingOptions
}

export type QubeSocket = WASocket & {
	/** Present only when calling.enabled is true. Destroy it before ending the socket. */
	call?: QubeCallManager
}

const hangupAfterSetupFailure = async (call: Call, error: unknown): Promise<never> => {
	try {
		await call.hangup()
	} catch (cleanupError) {
		throw new AggregateError([error, cleanupError], 'Call setup failed and call cleanup also failed')
	}

	throw error
}

const waitUntilActive = async (call: Call, timeoutMs: number): Promise<void> => {
	if (call.status !== CallStatus.Active) {
		await entersState(call, CallStatus.Active, timeoutMs)
	}
}

const makeAudioStream = (call: Call, input: string | Readable): QubeAudioStream => {
	const player = createAudioPlayer()
	const resource = createAudioResource(input)
	const subscription = call.subscribe(player)
	player.play(resource)
	let stopped = false
	const onCallStateChange = (_before: Call['state'], after: Call['state']) => {
		if (after.status === CallStatus.Ended) {
			stop()
		}
	}
	const stop = () => {
		if (stopped) return
		stopped = true
		player.stop()
		subscription.unsubscribe()
		call.off('stateChange', onCallStateChange)
	}
	call.on('stateChange', onCallStateChange)
	return { call, player, resource, stop }
}

const makeVideoStream = (
	call: Call,
	input: string | Readable,
	options: Omit<QubeVideoStreamOptions, 'connectTimeoutMs'>
): QubeVideoStream => {
	const player = createVideoPlayer()
	const resource = createVideoResource(input, {
		width: options.width,
		height: options.height,
		...(options.fps === undefined ? {} : { fps: options.fps })
	})
	const subscription = call.subscribe(player)
	player.play(resource)
	let stopped = false
	const onCallStateChange = (_before: Call['state'], after: Call['state']) => {
		if (after.status === CallStatus.Ended) {
			stop()
		}
	}
	const stop = () => {
		if (stopped) return
		stopped = true
		player.stop()
		subscription.unsubscribe()
		call.off('stateChange', onCallStateChange)
	}
	call.on('stateChange', onCallStateChange)
	return { call, player, resource, stop }
}

/**
 * Open a single SQLite auth database instead of a folder full of JSON key files.
 * The returned store must be closed during shutdown.
 */
export function useQubeAuthState(dbPath: string) {
	if (!dbPath.trim()) {
		throw new TypeError('dbPath must be a non-empty SQLite file path')
	}

	return useSqliteAuthState({ dbPath })
}

/**
 * Create a Baileys-compatible socket and optionally attach the upstream VoIP manager.
 * The socket waits for `connect()` by default so callers can install pairing and
 * connection listeners before the first WebSocket attempt.
 */
export function makeQubeSocket(options: QubeSocketConfig): QubeSocket {
	const { calling, ...socketConfig } = options
	const socket = makeWASocket({
		...socketConfig,
		autoConnect: socketConfig.autoConnect ?? false
	})

	if (!calling?.enabled) {
		return socket
	}

	const callOptions: CallManagerOptions = calling.dialRelay ? { dialRelay: calling.dialRelay } : {}
	const manager = createCallManager(socket, callOptions)
	const call = Object.assign(manager, {
		streamAudio: async (
			activeCall: Call,
			input: string | Readable,
			streamOptions: QubeStreamOptions = {}
		) => {
			try {
				await waitUntilActive(activeCall, streamOptions.connectTimeoutMs ?? 45_000)
				return makeAudioStream(activeCall, input)
			} catch (error) {
				return hangupAfterSetupFailure(activeCall, error)
			}
		},
		streamVideo: async (
			activeCall: Call,
			input: string | Readable,
			videoOptions: QubeVideoStreamOptions
		) => {
			try {
				await waitUntilActive(activeCall, videoOptions.connectTimeoutMs ?? 45_000)
				return makeVideoStream(activeCall, input, videoOptions)
			} catch (error) {
				return hangupAfterSetupFailure(activeCall, error)
			}
		},
		voice: async (jid: string, input: string | Readable, streamOptions: QubeStreamOptions = {}) => {
			const activeCall = await manager.place(jid, { video: false })
			return call.streamAudio(activeCall, input, streamOptions)
		},
		video: async (
			jid: string,
			input: string | Readable,
			streamOptions: QubeVideoStreamOptions
		) => {
			const activeCall = await manager.place(jid, {
				video: true,
				...(streamOptions.fps === undefined ? {} : { fps: streamOptions.fps })
			})
			return call.streamVideo(activeCall, input, streamOptions)
		}
	})
	return Object.assign(socket, { call })
}

export default makeQubeSocket
