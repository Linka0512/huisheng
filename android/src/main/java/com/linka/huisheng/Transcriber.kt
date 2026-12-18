package com.linka.huisheng

import android.content.res.AssetManager
import com.k2fsa.sherpa.onnx.*
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs

const val RATE = 16000

class Transcriber(assets: AssetManager) {
    private val recognizer = OfflineRecognizer(assets, OfflineRecognizerConfig(
        modelConfig = OfflineModelConfig(
            senseVoice = OfflineSenseVoiceModelConfig(
                model = "model.int8.onnx", language = "auto", useInverseTextNormalization = true
            ),
            tokens = "tokens.txt", numThreads = 2
        )
    ))

    fun release() = recognizer.release()

    // Keep memory bounded and choose a quiet 20 ms frame near each segment boundary.
    fun run(file: File, progress: (Int, String) -> Unit): String {
        val text = StringBuilder()
        val bytes = ByteArray(20 * RATE * 2)
        RandomAccessFile(file, "r").use { input ->
            val length = input.length() / 2
            var offset = 0L
            while (offset < length) {
                if (Thread.currentThread().isInterrupted) throw InterruptedException()
                val count = minOf(length - offset, bytes.size / 2L).toInt()
                input.seek(offset * 2)
                input.readFully(bytes, 0, count * 2)
                val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
                val samples = FloatArray(count) { buffer.short / 32768f }
                val end = if (offset + count == length) count else {
                    (15 * RATE until count step 320).minBy { start ->
                        var energy = 0f
                        for (i in start until start + 320) energy += abs(samples[i])
                        energy
                    } + 160
                }
                val stream = recognizer.createStream()
                val line = try {
                    stream.acceptWaveform(samples.copyOf(end), RATE)
                    recognizer.decode(stream)
                    recognizer.getResult(stream).text.trim()
                } finally {
                    stream.release()
                }
                offset += end
                if (line.isNotEmpty()) text.appendLine(line)
                progress((offset * 100 / length).toInt(), line)
            }
        }
        return text.toString()
    }
}
