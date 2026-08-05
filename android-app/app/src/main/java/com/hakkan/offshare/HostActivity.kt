package com.hakkan.offshare

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.zxing.BarcodeFormat
import com.journeyapps.barcodescanner.BarcodeEncoder

/** Starts the embedded server and shows the QR + address other devices scan. */
class HostActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_host)

        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
        }

        // Start (or keep) the foreground host server.
        ContextCompat.startForegroundService(this, Intent(this, HostService::class.java))

        val ip = Net.lanIp()
        val port = HostService.PORT
        val url = "http://$ip:$port"

        findViewById<TextView>(R.id.hostUrl).apply {
            text = "$ip:$port"
            setOnClickListener {
                val cm = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
                cm.setPrimaryClip(android.content.ClipData.newPlainText("OffShare", url))
                android.widget.Toast.makeText(this@HostActivity, "Address copied", android.widget.Toast.LENGTH_SHORT).show()
            }
        }

        try {
            val bmp = BarcodeEncoder().encodeBitmap(url, BarcodeFormat.QR_CODE, 600, 600)
            findViewById<ImageView>(R.id.hostQr).setImageBitmap(bmp)
        } catch (_: Exception) {}

        findViewById<Button>(R.id.openBtn).setOnClickListener {
            startActivity(Intent(this, WebActivity::class.java)
                .putExtra("url", "http://127.0.0.1:$port"))
        }
        findViewById<com.google.android.material.button.MaterialButton>(R.id.stopBtn).setOnClickListener {
            stopService(Intent(this, HostService::class.java))
            finish()
        }
    }
}
