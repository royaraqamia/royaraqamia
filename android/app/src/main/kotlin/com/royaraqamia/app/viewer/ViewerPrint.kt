package com.royaraqamia.app.viewer

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors

/**
 * Native print hand-off for images and PDFs (ADR-0297 Phase 5). The adapter
 * writes a bounded PDF into the print framework's descriptor; documents use
 * the WebView print adapter in the isolated host.
 */
object ViewerPrint {
    private const val PAGE_WIDTH = 595
    private const val PAGE_HEIGHT = 842
    private const val MAX_IMAGE_EDGE = 3_000
    private const val MAX_IMAGE_PIXELS = 12_000_000L
    private const val MAX_PDF_COPY_BYTES = 128L * 1024 * 1024
    private const val MAX_PDF_RENDER_WIDTH = 1_400
    private const val MAX_PDF_RENDER_HEIGHT = 2_000

    fun printImage(activity: Activity, file: ViewerFile): Boolean {
        val jobName = file.displayName.ifBlank { "image" }
        return start(
            activity,
            jobName,
            ImagePrintAdapter(activity.applicationContext, Uri.parse(file.uri), jobName),
        )
    }

    fun printPdf(activity: Activity, file: ViewerFile): Boolean {
        val jobName = file.displayName.ifBlank { "document" }
        return start(
            activity,
            jobName,
            PdfPrintAdapter(activity.applicationContext, Uri.parse(file.uri), jobName),
        )
    }

    private fun start(activity: Activity, jobName: String, adapter: PrintDocumentAdapter): Boolean =
        try {
            val manager = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager
                ?: return false
            val attributes =
                PrintAttributes.Builder()
                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                    .build()
            manager.print(jobName, adapter, attributes)
            true
        } catch (_: Exception) {
            false
        }

    private fun fitRect(sourceWidth: Int, sourceHeight: Int, pageWidth: Int, pageHeight: Int): RectF {
        if (sourceWidth <= 0 || sourceHeight <= 0) return RectF(0f, 0f, pageWidth.toFloat(), pageHeight.toFloat())
        val scale =
            minOf(
                pageWidth.toFloat() / sourceWidth.toFloat(),
                pageHeight.toFloat() / sourceHeight.toFloat(),
            )
        val width = sourceWidth * scale
        val height = sourceHeight * scale
        val left = (pageWidth - width) / 2f
        val top = (pageHeight - height) / 2f
        return RectF(left, top, left + width, top + height)
    }

    private fun writePdf(
        pages: List<Pair<Int, Bitmap>>,
        destination: ParcelFileDescriptor,
    ) {
        val document = PdfDocument()
        try {
            for ((pageNumber, bitmap) in pages) {
                val page =
                    document.startPage(
                        PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber)
                            .create()
                    )
                val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
                val target = fitRect(bitmap.width, bitmap.height, PAGE_WIDTH, PAGE_HEIGHT)
                page.canvas.drawColor(Color.WHITE)
                page.canvas.drawBitmap(bitmap, null, target, paint)
                document.finishPage(page)
            }
            FileOutputStream(destination.fileDescriptor).use { output ->
                document.writeTo(output)
                output.flush()
            }
        } finally {
            document.close()
        }
    }

    private class ImagePrintAdapter(
        private val context: Context,
        private val uri: Uri,
        private val jobName: String,
    ) : PrintDocumentAdapter() {
        private val executor = Executors.newSingleThreadExecutor()
        private val main = Handler(Looper.getMainLooper())
        @Volatile private var bitmap: Bitmap? = null
        @Volatile private var failed = false

        override fun onLayout(
            oldAttributes: PrintAttributes?,
            newAttributes: PrintAttributes?,
            cancellationSignal: CancellationSignal?,
            callback: LayoutResultCallback?,
            extras: Bundle?,
        ) {
            executor.execute {
                val current = bitmap ?: decodeBounded()
                if (cancellationSignal?.isCanceled == true) {
                    main.post { callback?.onLayoutCancelled() }
                    return@execute
                }
                if (current == null) {
                    failed = true
                    main.post { callback?.onLayoutFailed("image decode failed") }
                    return@execute
                }
                bitmap = current
                val info =
                    PrintDocumentInfo.Builder(jobName)
                        .setContentType(PrintDocumentInfo.CONTENT_TYPE_PHOTO)
                        .setPageCount(1)
                        .build()
                main.post { callback?.onLayoutFinished(info, true) }
            }
        }

        override fun onWrite(
            pages: Array<out PageRange>?,
            destination: ParcelFileDescriptor?,
            cancellationSignal: CancellationSignal?,
            callback: WriteResultCallback?,
        ) {
            executor.execute {
                val current = bitmap
                if (current == null || destination == null || failed) {
                    main.post { callback?.onWriteFailed("image unavailable") }
                    return@execute
                }
                if (cancellationSignal?.isCanceled == true) {
                    main.post { callback?.onWriteCancelled() }
                    return@execute
                }
                try {
                    writePdf(listOf(1 to current), destination)
                    main.post { callback?.onWriteFinished(arrayOf(PageRange(0, 0))) }
                } catch (_: Exception) {
                    main.post { callback?.onWriteFailed("print write failed") }
                }
            }
        }

        override fun onFinish() {
            executor.execute {
                runCatching { bitmap?.recycle() }
                bitmap = null
            }
            executor.shutdown()
        }

        private fun decodeBounded(): Bitmap? {
            val resolver = context.contentResolver
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            try {
                resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            } catch (_: Exception) {
                return null
            }
            val width = bounds.outWidth
            val height = bounds.outHeight
            if (width <= 0 || height <= 0) return null
            var sample = 1
            while (
                width / sample > MAX_IMAGE_EDGE ||
                    height / sample > MAX_IMAGE_EDGE ||
                    (width / sample).toLong() * (height / sample).toLong() > MAX_IMAGE_PIXELS
            ) {
                sample *= 2
            }
            val options = BitmapFactory.Options().apply { inSampleSize = sample }
            return try {
                resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
            } catch (_: Exception) {
                null
            }
        }
    }

    private class PdfPrintAdapter(
        private val context: Context,
        private val uri: Uri,
        private val jobName: String,
    ) : PrintDocumentAdapter() {
        private val executor = Executors.newSingleThreadExecutor()
        private val main = Handler(Looper.getMainLooper())
        private var renderer: PdfRenderer? = null
        private var descriptor: ParcelFileDescriptor? = null
        private var tempFile: File? = null
        private var pageCount = 0
        private var prepared = false

        override fun onLayout(
            oldAttributes: PrintAttributes?,
            newAttributes: PrintAttributes?,
            cancellationSignal: CancellationSignal?,
            callback: LayoutResultCallback?,
            extras: Bundle?,
        ) {
            executor.execute {
                if (cancellationSignal?.isCanceled == true) {
                    main.post { callback?.onLayoutCancelled() }
                    return@execute
                }
                if (!prepared) prepared = openRenderer()
                if (!prepared || pageCount <= 0) {
                    main.post { callback?.onLayoutFailed("pdf unavailable") }
                    return@execute
                }
                val info =
                    PrintDocumentInfo.Builder(jobName)
                        .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                        .setPageCount(pageCount)
                        .build()
                main.post { callback?.onLayoutFinished(info, true) }
            }
        }

        override fun onWrite(
            pages: Array<out PageRange>?,
            destination: ParcelFileDescriptor?,
            cancellationSignal: CancellationSignal?,
            callback: WriteResultCallback?,
        ) {
            executor.execute {
                val current = renderer
                if (!prepared || current == null || destination == null) {
                    main.post { callback?.onWriteFailed("pdf unavailable") }
                    return@execute
                }
                try {
                    val selected =
                        (0 until pageCount).filter { index ->
                            pages == null ||
                                pages.isEmpty() ||
                                pages.any { range ->
                                    range == PageRange.ALL_PAGES ||
                                        (index in range.start..range.end)
                                }
                        }
                    val rendered = mutableListOf<Pair<Int, Bitmap>>()
                    try {
                        for ((outIndex, index) in selected.withIndex()) {
                            if (cancellationSignal?.isCanceled == true) {
                                main.post { callback?.onWriteCancelled() }
                                return@execute
                            }
                            val bitmap = renderPage(current, index) ?: continue
                            rendered.add((outIndex + 1) to bitmap)
                        }
                        if (rendered.isEmpty()) {
                            main.post { callback?.onWriteFailed("pdf render failed") }
                            return@execute
                        }
                        writePdf(rendered, destination)
                        main.post {
                            callback?.onWriteFinished(
                                arrayOf(PageRange(0, rendered.size - 1))
                            )
                        }
                    } finally {
                        for ((_, bitmap) in rendered) runCatching { bitmap.recycle() }
                    }
                } catch (_: Exception) {
                    main.post { callback?.onWriteFailed("print write failed") }
                }
            }
        }

        override fun onFinish() {
            executor.execute { closeRenderer() }
            executor.shutdown()
        }

        private fun openRenderer(): Boolean {
            val resolver = context.contentResolver
            descriptor =
                try {
                    resolver.openFileDescriptor(uri, "r")
                } catch (_: Exception) {
                    null
                }
            var rendererNow: PdfRenderer? =
                try {
                    descriptor?.let { PdfRenderer(it) }
                } catch (_: Exception) {
                    null
                }
            if (rendererNow == null) {
                descriptor?.close()
                descriptor = null
                val cache = File(context.cacheDir, "viewer-print")
                if (!cache.exists() && !cache.mkdirs()) return false
                val copy = File(cache, "${ViewerApk.newToken()}.pdf")
                val copied =
                    try {
                        val input = resolver.openInputStream(uri) ?: return false
                        input.use { stream ->
                            val out = FileOutputStream(copy)
                            var total = 0L
                            val buffer = ByteArray(64 * 1024)
                            try {
                                while (true) {
                                    val count = stream.read(buffer)
                                    if (count < 0) break
                                    if (count == 0) continue
                                    if (total > MAX_PDF_COPY_BYTES - count) {
                                        copy.delete()
                                        return false
                                    }
                                    total += count
                                    out.write(buffer, 0, count)
                                }
                                out.flush()
                            } finally {
                                out.close()
                            }
                        }
                        true
                    } catch (_: Exception) {
                        copy.delete()
                        false
                    }
                if (!copied) return false
                tempFile = copy
                descriptor = ParcelFileDescriptor.open(copy, ParcelFileDescriptor.MODE_READ_ONLY)
                rendererNow =
                    try {
                        descriptor?.let { PdfRenderer(it) }
                    } catch (_: Exception) {
                        null
                    }
            }
            if (rendererNow == null) {
                cleanup()
                return false
            }
            renderer = rendererNow
            pageCount = runCatching { rendererNow.pageCount }.getOrDefault(0)
            return pageCount > 0
        }

        private fun renderPage(renderer: PdfRenderer, index: Int): Bitmap? {
            val page = runCatching { renderer.openPage(index) }.getOrNull() ?: return null
            try {
                val width = page.width.coerceAtLeast(1)
                val height = page.height.coerceAtLeast(1)
                var outWidth = MAX_PDF_RENDER_WIDTH
                var outHeight = (outWidth.toLong() * height / width).toInt().coerceAtLeast(1)
                if (outHeight > MAX_PDF_RENDER_HEIGHT) {
                    outHeight = MAX_PDF_RENDER_HEIGHT
                    outWidth = (outHeight.toLong() * width / height).toInt().coerceAtLeast(1)
                }
                val bitmap = Bitmap.createBitmap(outWidth, outHeight, Bitmap.Config.ARGB_8888)
                try {
                    bitmap.eraseColor(Color.WHITE)
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
                    return bitmap
                } catch (_: Exception) {
                    bitmap.recycle()
                    return null
                }
            } finally {
                runCatching { page.close() }
            }
        }

        private fun closeRenderer() {
            runCatching { renderer?.close() }
            renderer = null
            cleanup()
        }

        private fun cleanup() {
            runCatching { descriptor?.close() }
            descriptor = null
            tempFile?.delete()
            tempFile = null
        }
    }
}
