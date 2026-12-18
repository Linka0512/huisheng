package com.linka.huisheng

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Bundle
import android.view.View
import android.widget.*
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.SimpleDateFormat
import java.util.*
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var recording = false
    private var current: File? = null
    private var pendingExport: String? = null
    private lateinit var status: TextView
    private lateinit var transcript: TextView
    private lateinit var record: Button
    private lateinit var retry: Button
    private lateinit var share: Button
    private lateinit var history: Button
    private lateinit var saveAudio: Button
    private val accent = Color.rgb(128, 223, 190)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(22, 26, 27))
            val pad = (20 * resources.displayMetrics.density).toInt()
            setOnApplyWindowInsetsListener { v, insets ->
                v.setPadding(pad + insets.systemWindowInsetLeft, pad + insets.systemWindowInsetTop,
                    pad + insets.systemWindowInsetRight, pad + insets.systemWindowInsetBottom)
                insets
            }
        }
        setContentView(page)
        fun label(value: String, size: Float) = TextView(this).apply {
            text = value
            textSize = size
            setTextColor(Color.WHITE)
            setLineSpacing(3f, 1.2f)
        }
        fun button(name: String, action: () -> Unit) = Button(this).apply {
            text = name
            setOnClickListener { action() }
        }
        page.addView(label("会声   /   离线转写", 23f))
        status = label("", 15f).apply { setTextColor(accent) }
        page.addView(status)
        record = button("开始录音") {
            when {
                recording -> stopRecording()
                checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED -> startRecording()
                else -> requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1)
            }
        }
        page.addView(record)
        history = button("历史录音") { chooseRecording() }
        retry = button("重新转写") { current?.let { file ->
            busy()
            worker.execute { transcribe(file) }
        } }
        share = button("分享文字") {
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, transcript.text.toString())
            }, "分享文字稿"))
        }
        saveAudio = button("导出音频") {
            pendingExport = current?.name
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                type = "audio/wav"
                addCategory(Intent.CATEGORY_OPENABLE)
                putExtra(Intent.EXTRA_TITLE, current?.nameWithoutExtension + ".wav")
            }, 2)
        }
        page.addView(LinearLayout(this).apply {
            addView(history, LinearLayout.LayoutParams(0, -2, 1f))
            addView(retry, LinearLayout.LayoutParams(0, -2, 1f))
        })
        transcript = label("", 18f).apply { setTextIsSelectable(true) }
        page.addView(ScrollView(this).apply { addView(transcript) }, LinearLayout.LayoutParams(-1, 0, 1f))
        page.addView(LinearLayout(this).apply {
            addView(saveAudio, LinearLayout.LayoutParams(0, -2, 1f))
            addView(share, LinearLayout.LayoutParams(0, -2, 1f))
        })
        page.addView(label("录音时请保持前台，离开将停止录音。\nFunAudioLLM / FunASR · SenseVoiceSmall · sherpa-onnx", 12f))
        pendingExport = savedInstanceState?.getString("export")
        val files = recordings()
        showRecord(files.find { it.name == savedInstanceState?.getString("selected") } ?: files.firstOrNull())
    }

    override fun onSaveInstanceState(state: Bundle) {
        state.putString("export", pendingExport)
        state.putString("selected", current?.name)
        super.onSaveInstanceState(state)
    }

    private fun recordings() = filesDir.listFiles().orEmpty()
        .filter { it.extension == "pcm" && it.length() > 0 }.sortedByDescending { it.name }

    private fun chooseRecording() {
        val files = recordings()
        AlertDialog.Builder(this).setTitle("本机录音")
            .setItems(files.map { it.nameWithoutExtension }.toTypedArray()) { _, i -> showRecord(files[i]) }
            .show()
    }

    private fun File.notes() = File(filesDir, "$nameWithoutExtension.txt")

    private fun showRecord(file: File?, message: String? = null) {
        current = file
        record.keepScreenOn = false
        record.text = "开始录音"
        record.isEnabled = true
        retry.isEnabled = file != null
        saveAudio.isEnabled = file != null
        history.isEnabled = recordings().isNotEmpty()
        status.text = message ?: file?.nameWithoutExtension ?: "准备就绪 · 无需联网"
        transcript.text = file?.notes()?.takeIf { it.exists() }?.readText().orEmpty()
        share.isEnabled = transcript.text.isNotBlank()
        transcript.hint = if (file == null) "录音结束后，文字稿会显示在这里。" else "暂无文字，可点击重新转写。"
    }

    private fun busy() {
        listOf(record, retry, history, share, saveAudio).forEach { it.isEnabled = false }
        transcript.text = ""
        transcript.hint = ""
        record.keepScreenOn = true
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code != 1) return
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) startRecording()
        else status.text = "请在应用设置中允许会声使用麦克风"
    }

    private fun ui(block: () -> Unit) = runOnUiThread {
        if (!isDestroyed && !isFinishing) block()
    }

    private fun startRecording() {
        busy()
        recording = true
        record.text = "停止并转写"
        record.isEnabled = true
        status.text = "正在打开麦克风…"
        val file = File(filesDir, SimpleDateFormat("yyyy-MM-dd HH-mm-ss-SSS", Locale.ROOT).format(Date()) + ".pcm")
        worker.execute {
            try {
                val channel = AudioFormat.CHANNEL_IN_MONO
                val format = AudioFormat.ENCODING_PCM_16BIT
                val size = AudioRecord.getMinBufferSize(RATE, channel, format)
                check(size > 0)
                val mic = AudioRecord(MediaRecorder.AudioSource.MIC, RATE, channel, format, maxOf(8192, size * 2))
                try {
                    mic.startRecording()
                    check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                    val buffer = ByteArray(4096)
                    file.outputStream().buffered().use { out ->
                        var total = 0L
                        while (recording) {
                            val count = mic.read(buffer, 0, buffer.size)
                            check(count > 0)
                            out.write(buffer, 0, count)
                            total += count
                            val sec = total / (2 * RATE)
                            ui { if (recording) status.text = "正在录音  %02d:%02d".format(sec / 60, sec % 60) }
                        }
                    }
                } finally {
                    mic.release()
                }
                check(file.length() >= RATE)
            } catch (_: Exception) {
                recording = false
                ui { showRecord(file.takeIf { it.length() > 0 } ?: current,
                    "录音过短或中断，请检查麦克风和剩余空间") }
                return@execute
            }
            transcribe(file)
        }
    }

    private fun stopRecording() {
        recording = false
        record.isEnabled = false
        status.text = "正在保存录音…"
    }

    private fun transcribe(file: File) {
        ui { status.text = "正在加载本地语音模型…" }
        try {
            val engine = Transcriber(assets)
            val text = try {
                engine.run(file) { percent, line ->
                    ui {
                        status.text = "离线转写  $percent%"
                        if (line.isNotEmpty()) transcript.append(line + "\n")
                    }
                }
            } finally {
                engine.release()
            }
            if (text.isNotBlank()) file.notes().writeText(text)
            ui { showRecord(file, if (text.isBlank()) "未识别到语音，已保留录音" else "转写完成 · 已保存在本机") }
        } catch (_: Exception) {
            ui { showRecord(file, "转写失败，录音已保留，可重新转写") }
        }
    }

    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        super.onActivityResult(code, result, data)
        if (code != 2) return
        val selected = pendingExport
        pendingExport = null
        if (result != RESULT_OK) return
        val uri = data?.data ?: return
        val file = recordings().find { it.name == selected } ?: run {
            status.text = "找不到待导出的录音，请重新选择"
            return
        }
        worker.execute {
            try {
                require(file.length() <= 0xffffffffL - 36)
                val size = file.length().toInt()
                val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
                    .put("RIFF".toByteArray()).putInt(size + 36).put("WAVEfmt ".toByteArray())
                    .putInt(16).putShort(1).putShort(1).putInt(RATE).putInt(RATE * 2)
                    .putShort(2).putShort(16).put("data".toByteArray()).putInt(size).array()
                checkNotNull(contentResolver.openOutputStream(uri)).use { out ->
                    out.write(header)
                    file.inputStream().use { it.copyTo(out) }
                }
                ui { Toast.makeText(this, "已导出 WAV 录音", Toast.LENGTH_SHORT).show() }
            } catch (_: Exception) {
                ui { Toast.makeText(this, "导出失败，原录音仍在本机", Toast.LENGTH_LONG).show() }
            }
        }
    }

    override fun onStop() {
        if (recording) stopRecording()
        super.onStop()
    }

    override fun onDestroy() {
        recording = false
        worker.shutdownNow()
        super.onDestroy()
    }
}
