import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WASocket } from 'baileys'
import type { Call, CallManager } from 'baileys-voip'

const mocks = vi.hoisted(() => ({
	makeWASocket: vi.fn(),
	useSqliteAuthState: vi.fn(),
	createCallManager: vi.fn(),
	createAudioPlayer: vi.fn(),
	createAudioResource: vi.fn(),
	createVideoPlayer: vi.fn(),
	createVideoResource: vi.fn(),
	entersState: vi.fn()
}))

vi.mock('baileys', () => ({
	default: mocks.makeWASocket,
	useSqliteAuthState: mocks.useSqliteAuthState
}))
vi.mock('baileys-voip', () => ({
	CallStatus: { Active: 'active', Ended: 'ended' },
	createCallManager: mocks.createCallManager,
	createAudioPlayer: mocks.createAudioPlayer,
	createAudioResource: mocks.createAudioResource,
	createVideoPlayer: mocks.createVideoPlayer,
	createVideoResource: mocks.createVideoResource,
	entersState: mocks.entersState
}))

import { diagnoseQubeAuth, makeQubeSocket, useQubeAuthState } from '../src/index.js'

describe('makeQubeSocket', () => {
	const connectMock = vi.fn<() => Promise<void>>()
	const socket = { connect: connectMock } as unknown as WASocket
	const placeCall = vi.fn()
	const manager = { place: placeCall } as unknown as CallManager
	const auth = { creds: {}, keys: {} } as never
	const audioPlayer = { play: vi.fn(), stop: vi.fn() }
	const videoPlayer = { play: vi.fn(), stop: vi.fn() }
	const audioResource = {} as never
	const videoResource = {} as never
	const subscribeCall = vi.fn()
	const hangupCall = vi.fn()
	const activeCall = {
		status: 'connecting',
		subscribe: subscribeCall,
		hangup: hangupCall,
		on: vi.fn(),
		off: vi.fn()
	} as unknown as Call
	const subscription = { unsubscribe: vi.fn() }

	beforeEach(() => {
		vi.clearAllMocks()
		mocks.makeWASocket.mockReturnValue(socket)
		connectMock.mockResolvedValue(undefined)
		mocks.createCallManager.mockReturnValue(manager)
		mocks.createAudioPlayer.mockReturnValue(audioPlayer)
		mocks.createAudioResource.mockReturnValue(audioResource)
		mocks.createVideoPlayer.mockReturnValue(videoPlayer)
		mocks.createVideoResource.mockReturnValue(videoResource)
		mocks.entersState.mockResolvedValue(activeCall)
		placeCall.mockResolvedValue(activeCall)
		subscribeCall.mockReturnValue(subscription)
	})

	it('preserves ordinary Baileys socket behavior when calling is disabled', () => {
		const result = makeQubeSocket({ auth })

		expect(result).toBe(socket)
		expect(result.call).toBeUndefined()
		expect(mocks.createCallManager).not.toHaveBeenCalled()
		expect(mocks.makeWASocket).toHaveBeenCalledWith({ auth, autoConnect: false })
	})

	it('attaches the calling manager only when explicitly enabled', () => {
		const dialRelay = vi.fn()
		const result = makeQubeSocket({ auth, calling: { enabled: true, dialRelay } })

		expect(result).toBe(socket)
		expect(result.call).toBe(manager)
		expect(mocks.createCallManager).toHaveBeenCalledWith(socket, { dialRelay })
		expect(mocks.makeWASocket).toHaveBeenCalledWith({ auth, autoConnect: false })
	})

	it('allows Baileys auto-connect to be explicitly retained', () => {
		makeQubeSocket({ auth, autoConnect: true })

		expect(mocks.makeWASocket).toHaveBeenCalledWith({ auth, autoConnect: true })
	})

	it('shares an in-flight connect attempt instead of opening duplicate sockets', async () => {
		let resolveConnect: (() => void) | undefined
		const pending = new Promise<void>(resolve => {
			resolveConnect = resolve
		})
		connectMock.mockReturnValue(pending)
		const result = makeQubeSocket({ auth })

		const first = result.connect()
		const second = result.connect()

		expect(first).toBe(second)
		expect(connectMock).toHaveBeenCalledOnce()
		resolveConnect?.()
		await Promise.all([first, second])
	})

	it('streams an audio file after the outgoing call becomes active', async () => {
		const result = makeQubeSocket({ auth, calling: { enabled: true } })
		const stream = await result.call!.voice('123@s.whatsapp.net', './welcome.mp3', {
			connectTimeoutMs: 12_000
		})

		expect(placeCall).toHaveBeenCalledWith('123@s.whatsapp.net', { video: false })
		expect(mocks.entersState).toHaveBeenCalledWith(activeCall, 'active', 12_000)
		expect(mocks.createAudioResource).toHaveBeenCalledWith('./welcome.mp3')
		expect(subscribeCall).toHaveBeenCalledWith(audioPlayer)
		expect(audioPlayer.play).toHaveBeenCalledWith(audioResource)
		expect(stream).toMatchObject({ call: activeCall, player: audioPlayer, resource: audioResource })
		expect(stream.stop).toBeTypeOf('function')
	})

	it('streams a video file using the requested size and frame rate', async () => {
		const result = makeQubeSocket({ auth, calling: { enabled: true } })
		const stream = await result.call!.video('123@s.whatsapp.net', './clip.mp4', {
			width: 640,
			height: 360,
			fps: 20
		})

		expect(placeCall).toHaveBeenCalledWith('123@s.whatsapp.net', { video: true, fps: 20 })
		expect(mocks.createVideoResource).toHaveBeenCalledWith('./clip.mp4', {
			width: 640,
			height: 360,
			fps: 20
		})
		expect(subscribeCall).toHaveBeenCalledWith(videoPlayer)
		expect(videoPlayer.play).toHaveBeenCalledWith(videoResource)
		expect(stream).toMatchObject({ call: activeCall, player: videoPlayer, resource: videoResource })
		expect(stream.stop).toBeTypeOf('function')
	})

	it('can stream media into an already accepted call', async () => {
		const result = makeQubeSocket({ auth, calling: { enabled: true } })
		const stream = await result.call!.streamAudio(activeCall, './welcome.mp3')

		expect(mocks.entersState).toHaveBeenCalledWith(activeCall, 'active', 45_000)
		expect(mocks.createAudioResource).toHaveBeenCalledWith('./welcome.mp3')
		expect(subscribeCall).toHaveBeenCalledWith(audioPlayer)
		expect(stream.call).toBe(activeCall)
	})

	it('stops the player and unsubscribes when the stream is stopped', async () => {
		const result = makeQubeSocket({ auth, calling: { enabled: true } })
		const stream = await result.call!.streamAudio(activeCall, './welcome.mp3')

		stream.stop()

		expect(audioPlayer.stop).toHaveBeenCalledOnce()
		expect(subscription.unsubscribe).toHaveBeenCalledOnce()
		expect(activeCall.off).toHaveBeenCalledWith('stateChange', expect.any(Function))
	})

	it('uses SQLite auth state and rejects an empty database path', async () => {
		const authState = { state: auth, saveCreds: vi.fn(), close: vi.fn() }
		mocks.useSqliteAuthState.mockResolvedValue(authState)

		await expect(useQubeAuthState('./session.sqlite')).resolves.toBe(authState)
		expect(mocks.useSqliteAuthState).toHaveBeenCalledWith({ dbPath: './session.sqlite' })
		expect(() => useQubeAuthState('  ')).toThrow('dbPath must be a non-empty SQLite file path')
	})

	it('reports auth status without exposing credentials', () => {
		expect(diagnoseQubeAuth('./session.sqlite', true)).toEqual({
			paired: true,
			databasePath: './session.sqlite'
		})
		expect(() => diagnoseQubeAuth('', false)).toThrow('dbPath must be a non-empty SQLite file path')
	})

	it('hangs up a call if it cannot become active before streaming', async () => {
		const timeout = new Error('call timed out')
		mocks.entersState.mockRejectedValueOnce(timeout)
		const result = makeQubeSocket({ auth, calling: { enabled: true } })

		await expect(result.call!.voice('123@s.whatsapp.net', './welcome.mp3')).rejects.toBe(timeout)
		expect(hangupCall).toHaveBeenCalledOnce()
		expect(mocks.createAudioResource).not.toHaveBeenCalled()
	})
})
