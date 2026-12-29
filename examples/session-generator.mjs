import { mkdir } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { dirname, resolve } from 'node:path'
import { stdin, stdout } from 'node:process'
import { makeQubeSocket, useQubeAuthState } from '../dist/index.js'

if (!stdin.isTTY || !stdout.isTTY) {
	throw new Error('Run the session generator in a private interactive terminal')
}

const dbPath = resolve(process.env.QUBE_AUTH_DB ?? './qube-session.sqlite')
await mkdir(dirname(dbPath), { recursive: true })
const authState = await useQubeAuthState(dbPath)
const prompt = createInterface({ input: stdin, output: stdout })

let socket
let readyResolve
let readyReject
let settled = false
let requested = false
let timeout
let phoneNumber = ''
let saveQueue = Promise.resolve()
let saveFailed = false

const clearPairingDisplay = () => {
	stdout.write('\u001b[2J\u001b[3J\u001b[H')
}

const ready = new Promise((resolveReady, rejectReady) => {
	readyResolve = resolveReady
	readyReject = rejectReady
})

const finish = error => {
	if (settled) return
	settled = true
	clearTimeout(timeout)
	if (socket) socket.ev.off('connection.update', onConnectionUpdate)
	clearPairingDisplay()
	if (error) readyReject(error)
	else readyResolve()
}

const onConnectionUpdate = update => {
	if (update.connection === 'open') {
		finish()
		return
	}

	if (!update.qr || requested) return
	requested = true
	void socket.requestPairingCode(phoneNumber).then(
		code => {
			if (settled) return
			clearPairingDisplay()
			stdout.write('On your phone, open Linked devices, choose Link a device, then Link with phone number.\n')
			stdout.write('Enter this one-time pairing code in WhatsApp. Do not share it:\n\n')
			stdout.write(`  ${code}\n\n`)
			stdout.write('Waiting for WhatsApp to finish linking...\n')
		},
		() => finish(new Error('WhatsApp did not provide a pairing code; check the local connection and try again'))
	)
}

const onInterrupt = () => finish(new Error('Pairing interrupted'))

try {
	if (authState.state.creds.me) {
		throw new Error('This SQLite session is already paired; choose a new QUBE_AUTH_DB for another account')
	}

	const phoneInput = await prompt.question('Account phone number, international digits only: ')
	phoneNumber = phoneInput.replace(/\D/g, '')
	if (phoneNumber.length < 8 || phoneNumber.length > 15) {
		throw new Error('Enter an international phone number with 8 to 15 digits')
	}

	socket = makeQubeSocket({ auth: authState.state })
	socket.ev.on('creds.update', () => {
		saveQueue = saveQueue.then(() => authState.saveCreds()).catch(() => {
			saveFailed = true
			finish(new Error('Could not persist the local session; do not use this database'))
		})
	})
	socket.ev.on('connection.update', onConnectionUpdate)
	process.once('SIGINT', onInterrupt)
	process.once('SIGTERM', onInterrupt)
	timeout = setTimeout(() => finish(new Error('Pairing timed out; run the generator again')), 120_000)
	void socket.connect().catch(() => finish(new Error('WhatsApp connection failed; check the network and retry')))

	await ready
	await saveQueue
	if (saveFailed) throw new Error('Could not persist the local session')
	stdout.write('Pairing complete. The linked session is saved in the SQLite database.\n')
} finally {
	prompt.close()
	process.off('SIGINT', onInterrupt)
	process.off('SIGTERM', onInterrupt)
	try {
		if (socket) await socket.destroy()
	} finally {
		try {
			await saveQueue
			if (saveFailed) throw new Error('Could not persist the local session')
		} finally {
			authState.close()
		}
	}
}
