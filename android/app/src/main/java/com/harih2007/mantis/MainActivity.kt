package com.harih2007.mantis

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.widget.FrameLayout
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.webkit.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.Locale

private const val ORIGIN = "https://appassets.androidplatform.net"
private const val HOME = "$ORIGIN/assets/index.html"

class MainActivity : ComponentActivity() {
    private lateinit var browser: WebView
    private lateinit var scanner: NativeCamera
    private var pendingScan: JSONObject? = null
    private var language = "en-IN"
    private var video: PermissionRequest? = null
    private var voice: SpeechRecognizer? = null
    private var pendingVoice = 0
    private var tts: TextToSpeech? = null
    private var speechReady = false
    private var foreground = false
    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        pendingScan?.let { config ->
            if (granted && foreground) scanner.start(config)
            else cameraEvent(config.getInt("id"),JSONObject().put("error","denied"))
        }
        pendingScan = null
        video?.let { request ->
            if (granted && foreground) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            else request.deny()
        }
        video = null
    }
    private val microphonePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val id = pendingVoice
        if (id > 0 && foreground) {
            if (granted) listen(id) else finishVoice(id, "", "Microphone access denied. You can type an object.")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        browser = WebView(this)
        val stage=FrameLayout(this)
        stage.setBackgroundColor(Color.rgb(16,20,18))
        browser.setBackgroundColor(Color.TRANSPARENT)
        stage.addView(browser)
        setContentView(stage)
        scanner=NativeCamera(this,stage,::cameraEvent)
        ViewCompat.setOnApplyWindowInsetsListener(stage) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left,bars.top,bars.right,bars.bottom)
            insets
        }
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        browser.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                request.url.toString().substringBefore('#') != HOME
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val result = loader.shouldInterceptRequest(request.url)
                    ?: return WebResourceResponse("text/plain","UTF-8",404,"Not found",emptyMap(),ByteArrayInputStream(byteArrayOf()))
                // Some Android MIME tables do not recognise JS modules or WASM.
                when(request.url.path?.substringAfterLast('.')) {
                    "js","mjs" -> result.mimeType = "text/javascript"
                    "wasm" -> result.mimeType = "application/wasm"
                    "onnx" -> result.mimeType = "application/octet-stream"
                }
                return result
            }
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                if (!foreground || request.origin.toString().trimEnd('/') != ORIGIN ||
                    !request.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) || video != null) {
                    request.deny()
                } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    video = request
                    cameraPermission.launch(Manifest.permission.CAMERA)
                }
            }
            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (request === video) video = null
            }
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(browser,"MantisNative",setOf(ORIGIN)) { _, msg, _, main, _ ->
                if (!main || !foreground) return@addWebMessageListener
                val data = runCatching { JSONObject(msg.data ?: "") }.getOrNull() ?: return@addWebMessageListener
                when(data.optString("action")) {
                    "camera" -> {
                        if(data.optInt("id") < 1 || data.optInt("category",-1) !in 0..79) return@addWebMessageListener
                        if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED) scanner.start(data)
                        else {
                            pendingScan=data
                            cameraPermission.launch(Manifest.permission.CAMERA)
                        }
                    }
                    "endCamera" -> { pendingScan=null;scanner.stop() }
                    "bounds" -> scanner.resize(data)
                    "photo" -> {
                        val key=data.optInt("id")
                        scanner.photo { src -> browser.evaluateJavascript("window.mantisPhoto?.($key,${JSONObject.quote(src)})",null) }
                    }
                    "pulse" -> pulse(data.optString("dir"))
                    "listen" -> {
                        language=data.optString("lang","en-IN")
                        val id = data.optInt("id")
                        if (id <= 0) return@addWebMessageListener
                        cancelVoice()
                        pendingVoice = id
                        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                            listen(id)
                        else microphonePermission.launch(Manifest.permission.RECORD_AUDIO)
                    }
                    "cancel" -> cancelVoice()
                    "stop" -> tts?.stop()
                    "speak" -> {
                        val text = data.optString("text").take(400)
                        val locale=Locale.forLanguageTag(data.optString("lang","en-IN"))
                        if (speechReady && (tts?.setLanguage(locale) ?: -2) >= 0) {
                            tts?.setSpeechRate(data.optDouble("rate",1.0).toFloat().coerceIn(.7f,1.6f))
                            tts?.speak(text,TextToSpeech.QUEUE_FLUSH,null,"cue")
                        } else browser.evaluateJavascript("window.mantisSpeechUnavailable?.()",null)
                    }
                }
            }
        }
        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                speechReady = true
            }
        }
        onBackPressedDispatcher.addCallback(this,object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                browser.evaluateJavascript("window.mantisBack?.()") { handled ->
                    if (handled != "true") finish()
                }
            }
        })
        browser.loadUrl(HOME)
    }
    private fun cameraEvent(id: Int, result: JSONObject) {
        if (foreground) browser.evaluateJavascript("window.mantisCamera?.($id, $result)",null)
    }
    @Suppress("DEPRECATION")
    private fun pulse(key:String) {
        val pattern = when(key) {
            "left" -> longArrayOf(0,70)
            "right" -> longArrayOf(0,65,70,65)
            "up" -> longArrayOf(0,45,65,45,65,45)
            "down" -> longArrayOf(0,110,65,45)
            "lost" -> longArrayOf(0,190,130,190)
            else -> longArrayOf(0,190)
        }
        val motor=getSystemService(Vibrator::class.java)
        if(motor?.hasVibrator()==true) motor.vibrate(VibrationEffect.createWaveform(pattern,-1))
    }
    private fun cancelVoice() {
        pendingVoice = 0
        val old = voice
        voice = null
        old?.cancel()
        old?.destroy()
    }
    private fun finishVoice(id: Int, text: String, error: String = "") {
        if (pendingVoice != id) return
        cancelVoice()
        if (foreground) browser.evaluateJavascript(
            "window.mantisResult?.($id, ${JSONObject.quote(text)}, ${JSONObject.quote(error)})",null)
    }
    private fun listen(id: Int, local: Boolean = true) {
        val offline = local && Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
        try {
            val recognizer = if (offline && Build.VERSION.SDK_INT >= 31)
                SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
            else SpeechRecognizer.createSpeechRecognizer(this)
            voice = recognizer
            recognizer.setRecognitionListener(object : RecognitionListener {
                override fun onResults(results: Bundle?) {
                    if (voice !== recognizer) return
                    val value = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    finishVoice(id,value,if(value.isBlank()) "No speech heard. Try again or type." else "")
                }
                override fun onError(error: Int) {
                    if (voice !== recognizer) return
                    if (offline && (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                        error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)) {
                        voice = null
                        recognizer.destroy()
                        listen(id,false)
                    } else finishVoice(id,"","Voice input unavailable. Try again or type an object.")
                }
                override fun onReadyForSpeech(params: Bundle?) = Unit
                override fun onBeginningOfSpeech() = Unit
                override fun onRmsChanged(rmsdB: Float) = Unit
                override fun onBufferReceived(buffer: ByteArray?) = Unit
                override fun onEndOfSpeech() = Unit
                override fun onPartialResults(partialResults: Bundle?) = Unit
                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })
            recognizer.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE,language)
            })
        } catch (_: RuntimeException) {
            finishVoice(id,"","Speech service unavailable. Type an object instead.")
        }
    }
    override fun onStart() {
        super.onStart()
        foreground = true
        browser.onResume()
    }
    override fun onStop() {
        foreground = false
        pendingScan = null
        scanner.stop()
        video?.deny()
        video = null
        cancelVoice()
        tts?.stop()
        browser.evaluateJavascript("window.mantisBackground?.()",null)
        browser.onPause()
        super.onStop()
    }
    override fun onDestroy() {
        cancelVoice()
        tts?.shutdown()
        tts = null
        scanner.destroy()
        browser.destroy()
        super.onDestroy()
    }
}
