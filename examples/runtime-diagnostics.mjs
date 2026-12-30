import { checkQubeRuntime } from '../dist/index.js'

const report = await checkQubeRuntime()
console.log(JSON.stringify({
	ffmpeg: report.ffmpeg,
	ffmpegPath: report.ffmpegPath,
	nodeDatachannel: report.nodeDatachannel,
	udp: report.udp,
	audioFilePlayback: report.audioFilePlayback,
	videoFilePlayback: report.videoFilePlayback,
	limitations: report.limitations
}, null, 2))
