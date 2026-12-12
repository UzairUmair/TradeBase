package app.tradebase.googlecredential

import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

class InvoicePagesModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)

  private fun cached(uri: String): File {
    val source = Uri.parse(uri)
    require(source.scheme == "file")
    val file = File(requireNotNull(source.path)).canonicalFile
    require(file.path.startsWith(context.cacheDir.canonicalPath + File.separator) && file.isFile)
    return file
  }

  override fun definition() = ModuleDefinition {
    Name("TradeBaseInvoicePages")

    AsyncFunction("render") Coroutine { pdf: String, filename: String, expectedPages: Int ->
      withContext(Dispatchers.IO) {
        require(filename.matches(Regex("[A-Za-z0-9_-]{1,80}")))
        val root = File(context.cacheDir, "invoice-exports")
        root.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 172800000L }
          ?.forEach { it.deleteRecursively() }
        val job = File(root, UUID.randomUUID().toString())
        check(job.mkdirs())
        try {
          ParcelFileDescriptor.open(cached(pdf), ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
            PdfRenderer(descriptor).use { renderer ->
              check(renderer.pageCount == expectedPages) { "The PDF page count does not match the invoice preview." }
              (0 until renderer.pageCount).map { index ->
                renderer.openPage(index).use { page ->
                  val width = 1600
                  val height = (width.toLong() * page.height / page.width).toInt()
                  check(height in 1300..2600)
                  val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                  try {
                    bitmap.eraseColor(Color.WHITE)
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
                    val output = File(job, "$filename-page-${index + 1}.png")
                    output.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
                    Uri.fromFile(output).toString()
                  } finally {
                    bitmap.recycle()
                  }
                }
              }
            }
          }
        } catch (error: Throwable) {
          job.deleteRecursively()
          throw error
        }
      }
    }

    AsyncFunction("share") Coroutine { files: List<String> ->
      withContext(Dispatchers.Main) {
        check(files.isNotEmpty())
        val activity = requireNotNull(appContext.currentActivity)
        val uris = ArrayList(files.map { FileProvider.getUriForFile(context, context.packageName + ".SharingFileProvider", cached(it)) })
        val send = Intent(if (uris.size == 1) Intent.ACTION_SEND else Intent.ACTION_SEND_MULTIPLE)
        send.type = "image/png"
        if (uris.size == 1) send.putExtra(Intent.EXTRA_STREAM, uris.first())
        else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
        send.clipData = ClipData.newUri(context.contentResolver, "Invoice pages", uris.first()).apply {
          uris.drop(1).forEach { addItem(ClipData.Item(it)) }
        }
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        activity.startActivity(Intent.createChooser(send, "Share invoice images"))
      }
    }

    AsyncFunction("save") Coroutine { files: List<String> ->
      withContext(Dispatchers.IO) {
        check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
        val resolver = context.contentResolver
        val created = mutableListOf<Uri>()
        try {
          files.map { cached(it) }.forEach { file ->
            val entry = ContentValues().apply {
              put(MediaStore.Images.Media.DISPLAY_NAME, file.name)
              put(MediaStore.Images.Media.MIME_TYPE, "image/png")
              put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/TradeBase")
              put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = requireNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, entry))
            created.add(uri)
            requireNotNull(resolver.openOutputStream(uri)).use { output -> file.inputStream().use { it.copyTo(output) } }
          }
          val ready = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
          created.forEach { check(resolver.update(it, ready, null, null) == 1) }
          created.size
        } catch (error: Throwable) {
          created.forEach { runCatching { resolver.delete(it, null, null) } }
          throw error
        }
      }
    }
  }
}
