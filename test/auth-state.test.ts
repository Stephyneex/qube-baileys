import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { useQubeAuthState } from '../src/index.js'

let tempDir: string | undefined

afterEach(async () => {
	if (tempDir) {
		await rm(tempDir, { recursive: true, force: true })
		tempDir = undefined
	}
})

it('persists auth in one SQLite file and closes it cleanly', async () => {
	tempDir = await mkdtemp(join(tmpdir(), 'qube-auth-'))
	const dbPath = join(tempDir, 'session.sqlite')
	const authState = await useQubeAuthState(dbPath)

	try {
		await authState.saveCreds()
	} finally {
		authState.close()
	}

	expect(await readdir(tempDir)).toEqual(['session.sqlite'])
})
