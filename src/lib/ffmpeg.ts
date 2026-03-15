import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL, fetchFile } from '@ffmpeg/util';

let ffmpeg: FFmpeg | null = null;
let isLoading = false;
let isLoaded = false;

/**
 * Inicjalizuje instancję FFmpeg.wasm z obsługą wielowątkowości (MT).
 */
export async function loadFFmpeg(
	onProgress?: (event: { progress: number; time: number }) => void
): Promise<FFmpeg> {
	console.log('[FFmpeg] Starting load, isLoading:', isLoading, 'isLoaded:', isLoaded);
	if (ffmpeg && isLoaded) return ffmpeg;
	if (isLoading) {
		console.log('[FFmpeg] Still loading, waiting...');
		while (isLoading) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		if (ffmpeg && isLoaded) return ffmpeg;
	}

	isLoading = true;

	try {
		console.log('[FFmpeg] Creating FFmpeg instance...');
		const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';

		ffmpeg = new FFmpeg();

		// Optional: hook up progress
		if (onProgress) {
			ffmpeg.on('progress', onProgress);
		}

		// Optional: hook up logging for debug
		ffmpeg.on('log', ({ message }) => {
			console.log('[FFmpeg Worker]', message);
		});

		console.log('[FFmpeg] Fetching Object URLs for core dependencies...');
		const coreURL = await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript');
		console.log('[FFmpeg] Fetched core.js');
		const wasmURL = await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm');
		console.log('[FFmpeg] Fetched core.wasm');

		console.log('[FFmpeg] Awaiting ffmpeg.load()...');
		await ffmpeg.load({
			coreURL,
			wasmURL
		});
		console.log('[FFmpeg] Load complete!');

		isLoaded = true;
		return ffmpeg;
	} catch (e) {
		console.error('Błąd podczas ładowania FFmpeg', e);
		throw e;
	} finally {
		isLoading = false;
	}
}

export type SwapAudioOptions = {
	videoFile: File;
	audioFile: File;
	audioStartTime: number; // w sekundach
	keepOriginalAudio: boolean;
	onProgress?: (progress: number) => void;
};

/**
 * Główna funkcja wymieniająca/miksująca audio używając -c:v copy
 */
export async function swapAudio({
	videoFile,
	audioFile,
	audioStartTime,
	keepOriginalAudio,
	onProgress
}: SwapAudioOptions): Promise<Blob> {
	console.log('[FFmpeg] Starting swapAudio...');
	const ff = await loadFFmpeg();
	console.log('[FFmpeg] Engine loaded successfully.');

	const videoName = 'input_video' + getExtension(videoFile.name);
	const audioName = 'input_audio' + getExtension(audioFile.name);
	const outputName = 'output.mp4'; // output format

	if (onProgress) ff.on('progress', ({ progress }) => onProgress(progress));

	console.log(`[FFmpeg] Writing video file (${videoFile.size} bytes) to MEMFS...`);
	await ff.writeFile(videoName, await fetchFile(videoFile));
	console.log(`[FFmpeg] Writing audio file (${audioFile.size} bytes) to MEMFS...`);
	await ff.writeFile(audioName, await fetchFile(audioFile));
	console.log('[FFmpeg] Files successfully written to MEMFS.');

	// 2. Budowa komendy
	// Założenia:
	// - Wideo ma być tylko skopiowane: -c:v copy
	// - Audio z zewnętrznego pliku musi być przycięte/przesunięte do odpowiedniego startu (-ss <czas>)
	// - Zewnętrzne audio musi uciąć się równo z końcem wideo: -shortest (wymaga odpowiedniego mapowania lub filtra, najprościej -shortest działa gdy łączymy 2 streamy)

	const args: string[] = [];

	if (keepOriginalAudio) {
		// Miksujemy oryginał i nowy dźwięk
		args.push(
			'-i',
			videoName,
			'-ss',
			audioStartTime.toFixed(3),
			'-i',
			audioName,
			'-filter_complex',
			'[0:a][1:a]amix=inputs=2:duration=first[a]',
			'-map',
			'0:v',
			'-map',
			'[a]',
			'-c:v',
			'copy',
			'-shortest',
			outputName
		);
	} else {
		// Zastępujemy dźwięk w całości (oryginał wyciszony)
		args.push(
			'-i',
			videoName,
			'-ss',
			audioStartTime.toFixed(3),
			'-i',
			audioName,
			'-map',
			'0:v:0', // weź pierwszą ścieżkę wideo z 1szego pliku
			'-map',
			'1:a:0', // weź pierwszą ścieżkę audio z 2giego pliku
			'-c:v',
			'copy',
			'-shortest', // utnij audio, gdy wideo się skończy
			outputName
		);
	}

	console.log('[FFmpeg] Running command with args:', args.join(' '));

	try {
		const execResult = await ff.exec(args);
		console.log(`[FFmpeg] Execution finished with code: ${execResult}`);

		if (execResult !== 0) {
			throw new Error(`FFmpeg error code: ${execResult}`);
		}
	} catch (err) {
		console.error('[FFmpeg] Panic during exec:', err);
		throw err;
	}

	console.log('[FFmpeg] Reading output file from MEMFS...');
	// 3. Pobranie wyniku
	const outputData = await ff.readFile(outputName);
	console.log(`[FFmpeg] Output file read successfully, length: ${outputData.length}`);

	return new Blob([outputData as unknown as BlobPart], { type: 'video/mp4' });
}

export function getExtension(filename: string) {
	const parts = filename.split('.');
	return parts.length > 1 ? '.' + parts.pop() : '';
}
