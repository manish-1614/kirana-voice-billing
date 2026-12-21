package com.example.kiranavoicebilling.core.audio

import android.annotation.SuppressLint
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlin.math.sqrt

/**
 * Warm microphone: one [AudioRecord] at 16 kHz / 16-bit / mono that delivers 20 ms (640 byte) frames
 * to [onFrame] on a dedicated URGENT_AUDIO thread. Start it when the app comes to the foreground and
 * stop it when it leaves (ON_START / ON_STOP); the android 12+ privacy indicator stays visible while warm.
 *
 * The caller must hold RECORD_AUDIO before [start]; without it [start] reports [MicState.PermissionDenied].
 *
 * Android-only code with no unit tests: pre-roll/tail/chunking live in [UtteranceGate] and
 * [PcmRingBuffer], which are tested on the JVM. Real capture is verified on a device (P1.6).
 */
class MicCapture(
    @Volatile var audioSource: Int = MediaRecorder.AudioSource.VOICE_RECOGNITION,
    @Volatile var enableNoiseSuppressor: Boolean = false,
    private val onFrame: (ByteArray) -> Unit,
) {
    sealed interface MicState {
        data object Stopped : MicState
        data object Running : MicState
        data object PermissionDenied : MicState
        data class Error(val message: String) : MicState
    }

    private val _state = MutableStateFlow<MicState>(MicState.Stopped)
    val state: StateFlow<MicState> = _state.asStateFlow()

    private val _silenced = MutableStateFlow(false)

    /**
     * True while another app holds the microphone and the system silences ours (API 29+; always false
     * below). The recorder keeps running and delivers zeros, so the UI must say why nothing is heard.
     */
    val silenced: StateFlow<Boolean> = _silenced.asStateFlow()

    private var recordingCallback: AudioManager.AudioRecordingCallback? = null
    private var noiseSuppressor: NoiseSuppressor? = null

    /** Last frame RMS, 0..1, for the level meter in the debug sheet. */
    @Volatile
    var level: Float = 0f
        private set

    @Volatile
    private var running = false
    @Volatile
    private var preferredDevice: AudioDeviceInfo? = null
    private var thread: Thread? = null
    private var record: AudioRecord? = null

    /** Sets the preferred input microphone (null = system default). Applies immediately if recording. */
    @Synchronized
    fun setPreferredInputDevice(device: AudioDeviceInfo?) {
        preferredDevice = device
        record?.setPreferredDevice(device)
    }

    @Synchronized
    @SuppressLint("MissingPermission") // permission is checked by the caller; SecurityException is handled below
    fun start() {
        if (running) return
        val minBuf = AudioRecord.getMinBufferSize(
            PcmFormat.SAMPLE_RATE_HZ, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
        )
        if (minBuf <= 0) {
            _state.value = MicState.Error("AudioRecord.getMinBufferSize failed ($minBuf)")
            return
        }
        val rec = try {
            AudioRecord(
                audioSource,
                PcmFormat.SAMPLE_RATE_HZ,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuf * 2, 6400),
            )
        } catch (e: SecurityException) {
            _state.value = MicState.PermissionDenied
            return
        } catch (e: IllegalArgumentException) {
            _state.value = MicState.Error(e.message ?: "AudioRecord init failed")
            return
        }
        if (rec.state != AudioRecord.STATE_INITIALIZED) {
            rec.release()
            _state.value = MicState.Error("AudioRecord not initialised (mic busy or blocked)")
            return
        }
        try {
            preferredDevice?.let { rec.setPreferredDevice(it) }
            rec.startRecording()
        } catch (e: IllegalStateException) {
            rec.release()
            _state.value = MicState.Error(e.message ?: "startRecording failed")
            return
        }
        record = rec
        if (enableNoiseSuppressor && NoiseSuppressor.isAvailable()) {
            noiseSuppressor = runCatching {
                NoiseSuppressor.create(rec.audioSessionId)?.apply { enabled = true }
            }.getOrNull()
        }
        watchSilenced(rec)
        running = true
        _state.value = MicState.Running
        thread = Thread({ readLoop(rec) }, "kirana-mic").also { it.start() }
    }

    @Synchronized
    fun stop() {
        running = false
        thread?.join(500)
        thread = null
        record?.let {
            unwatchSilenced(it)
            try { it.stop() } catch (_: IllegalStateException) {}
            it.release()
        }
        noiseSuppressor?.let { runCatching { it.release() } }
        noiseSuppressor = null
        record = null
        _silenced.value = false
        level = 0f
        if (_state.value == MicState.Running) _state.value = MicState.Stopped
    }

    private fun watchSilenced(rec: AudioRecord) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val cb = object : AudioManager.AudioRecordingCallback() {
            override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {
                val mine = configs.firstOrNull { it.clientAudioSessionId == rec.audioSessionId }
                _silenced.value = mine?.isClientSilenced == true
            }
        }
        recordingCallback = cb
        rec.registerAudioRecordingCallback({ Handler(Looper.getMainLooper()).post(it) }, cb)
    }

    private fun unwatchSilenced(rec: AudioRecord) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        recordingCallback?.let { runCatching { rec.unregisterAudioRecordingCallback(it) } }
        recordingCallback = null
    }

    private fun readLoop(rec: AudioRecord) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        while (running) {
            val frame = ByteArray(PcmFormat.FRAME_BYTES)
            var filled = 0
            while (running && filled < frame.size) {
                val n = rec.read(frame, filled, frame.size - filled)
                if (n < 0) {
                    running = false
                    _state.value = MicState.Error("AudioRecord.read failed ($n)")
                    return
                }
                filled += n
            }
            if (filled == frame.size) {
                level = rms(frame)
                onFrame(frame)
            }
        }
    }

    private fun rms(frame: ByteArray): Float {
        var sum = 0.0
        var i = 0
        while (i + 1 < frame.size) {
            val s = ((frame[i + 1].toInt() shl 8) or (frame[i].toInt() and 0xFF)).toShort().toInt()
            sum += s.toDouble() * s
            i += 2
        }
        return (sqrt(sum / (frame.size / 2)) / Short.MAX_VALUE).toFloat().coerceIn(0f, 1f)
    }
}
