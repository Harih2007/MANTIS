package com.harih2007.mantis

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.graphics.*
import android.os.SystemClock
import android.util.Base64
import android.view.View
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.camera.core.*
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

// Preview and analysis share the same CameraX crop. Only candidate boxes cross
// into the UI. Photo bytes are created separately on an explicit Save action.
class NativeCamera(private val activity: ComponentActivity, private val stage: FrameLayout,
                   private val deliver: (Int, JSONObject) -> Unit) {
    private val ui = ContextCompat.getMainExecutor(activity)
    private val executor = Executors.newSingleThreadExecutor()
    private var provider: ProcessCameraProvider? = null
    private var preview: PreviewView? = null
    private var analyzer: ImageAnalysis? = null
    private var id = 0
    private var category = 0
    @Volatile private var generation = 0
    private var model: Detector? = null
    private val rebind = Runnable { bind() }

    fun start(data: JSONObject) {
        stop()
        id = data.getInt("id")
        category = data.getInt("category")
        val token = generation
        preview = PreviewView(activity).apply {
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
        stage.addView(preview,0)
        resize(data)
        deliver(id,JSONObject().put("loading",true))
        val future = ProcessCameraProvider.getInstance(activity)
        future.addListener({
            if (token != generation) return@addListener
            try {
                provider = future.get()
                preview?.post(rebind)
            } catch (_: Exception) { error() }
        },ui)
    }
    fun resize(data: JSONObject) {
        val view = preview ?: return
        val w = stage.width - stage.paddingLeft - stage.paddingRight
        val h = stage.height - stage.paddingTop - stage.paddingBottom
        val width = (data.getDouble("width")*w).roundToInt().coerceIn(1,max(w,1))
        val height = (data.getDouble("height")*h).roundToInt().coerceIn(1,max(h,1))
        val changed = width != view.layoutParams.width || height != view.layoutParams.height
        view.layoutParams = FrameLayout.LayoutParams(width,height).apply {
            leftMargin=(data.getDouble("x")*w).roundToInt()
            topMargin=(data.getDouble("y")*h).roundToInt()
        }
        if (changed && provider != null) {
            view.removeCallbacks(rebind)
            view.postDelayed(rebind,140)
        }
    }
    private fun bind() {
        val camera = provider ?: return
        val view = preview ?: return
        val port = view.viewPort ?: run { view.postDelayed(rebind,60); return }
        val token = ++generation
        val target = category
        try {
            analyzer?.clearAnalyzer()
            camera.unbindAll()
            val lens = CameraSelector.DEFAULT_BACK_CAMERA
            if (!camera.hasCamera(lens)) { error();return }
            val display = Preview.Builder().setTargetRotation(view.display.rotation).build()
            display.setSurfaceProvider(view.surfaceProvider)
            val analysis = ImageAnalysis.Builder()
                .setTargetRotation(view.display.rotation)
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
            analyzer = analysis
            analysis.setAnalyzer(executor) { frame ->
                try {
                    if (generation != token) return@setAnalyzer
                    val detector = model ?: Detector(activity).also { model=it }
                    val event = detector.detect(frame,target)
                    ui.execute { if (token==generation) deliver(id,event) }
                } catch (_: Exception) {
                    ui.execute { if (token==generation) error() }
                } finally { frame.close() }
            }
            val group = UseCaseGroup.Builder().setViewPort(port).addUseCase(display).addUseCase(analysis).build()
            camera.bindToLifecycle(activity,lens,group)
        } catch (_: Exception) { error() }
    }
    private fun error() {
        val old=id
        stop()
        deliver(old,JSONObject().put("error","camera"))
    }
    fun photo(result: (String) -> Unit) {
        val bitmap = preview?.bitmap ?: return result("")
        executor.execute {
            val data = runCatching {
                val scale=480f/max(bitmap.width,bitmap.height)
                val small=Bitmap.createScaledBitmap(bitmap,max(1,(bitmap.width*scale).toInt()),max(1,(bitmap.height*scale).toInt()),true)
                val bytes=ByteArrayOutputStream()
                small.compress(Bitmap.CompressFormat.JPEG,80,bytes)
                small.recycle()
                "data:image/jpeg;base64,"+Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP)
            }.getOrDefault("")
            bitmap.recycle()
            ui.execute { if (!activity.isDestroyed) result(data) }
        }
    }
    fun stop() {
        ++generation
        analyzer?.clearAnalyzer()
        analyzer=null
        provider?.unbindAll()
        provider=null
        preview?.let { it.removeCallbacks(rebind); stage.removeView(it) }
        preview=null
    }
    fun destroy(){
        stop()
        executor.execute { model?.close(); model=null }
        executor.shutdown()
    }
}

private class Detector(activity: ComponentActivity) {
    private val env=OrtEnvironment.getEnvironment()
    private val model=OrtSession.SessionOptions().use { options ->
        options.setIntraOpNumThreads(Runtime.getRuntime().availableProcessors().coerceIn(1,3))
        val bytes=activity.assets.open("yolov8n-coco.onnx").use { it.readBytes() }
        env.createSession(bytes,options)
    }
    private val name=model.inputNames.first()
    private val side=640
    private val plane=side*side
    private val bitmap=Bitmap.createBitmap(side,side,Bitmap.Config.ARGB_8888)
    private val canvas=Canvas(bitmap)
    private val paint=Paint(Paint.FILTER_BITMAP_FLAG)
    private val colors=IntArray(plane)
    private val buffer=ByteBuffer.allocateDirect(plane*3*4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    private val input=OnnxTensor.createTensor(env,buffer,longArrayOf(1,3,640,640))

    fun detect(frame: ImageProxy,category: Int): JSONObject {
        val start=SystemClock.elapsedRealtime()
        val rotation=frame.imageInfo.rotationDegrees
        val crop=RectF(frame.cropRect)
        val rotated=RectF()
        val matrix=Matrix()
        matrix.setRotate(rotation.toFloat())
        matrix.mapRect(rotated,crop)
        val scale=side/max(rotated.width(),rotated.height())
        val w=rotated.width()*scale
        val h=rotated.height()*scale
        val x=(side-w)/2
        val y=(side-h)/2
        matrix.postTranslate(-rotated.left,-rotated.top)
        matrix.postScale(scale,scale)
        matrix.postTranslate(x,y)
        val src=frame.toBitmap()
        canvas.drawColor(Color.rgb(114,114,114))
        canvas.save()
        canvas.clipRect(x,y,x+w,y+h)
        canvas.drawBitmap(src,matrix,paint)
        canvas.restore()
        src.recycle()
        bitmap.getPixels(colors,0,side,0,0,side,side)
        for (i in colors.indices) {
            val c=colors[i]
            buffer.put(i,((c shr 16) and 255)/255f)
            buffer.put(plane+i,((c shr 8) and 255)/255f)
            buffer.put(2*plane+i,(c and 255)/255f)
        }
        val boxes=JSONArray()
        model.run(mapOf(name to input)).use { output ->
            val values=(output[0] as OnnxTensor).floatBuffer
            val n=8400
            outer@ for(i in 0 until n){
                val score=values[(category+4)*n+i]
                if(score<.32f)continue
                for(k in 4 until 84)if(values[k*n+i]>score)continue@outer
                val cx=values[i];val cy=values[n+i]
                val hw=values[2*n+i]/2;val hh=values[3*n+i]/2
                val l=((cx-hw-x)/w).coerceIn(0f,1f)
                val t=((cy-hh-y)/h).coerceIn(0f,1f)
                val bw=((cx+hw-x)/w).coerceIn(0f,1f)-l
                val bh=((cy+hh-y)/h).coerceIn(0f,1f)-t
                if(bw*bh>=.001f)boxes.put(JSONObject().put("x",l).put("y",t).put("w",bw).put("h",bh).put("score",score))
            }
        }
        return JSONObject().put("boxes",boxes).put("ms",SystemClock.elapsedRealtime()-start)
    }
    fun close(){input.close();model.close();bitmap.recycle()}
}
